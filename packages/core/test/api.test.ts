import { mkdirSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { join } from 'node:path'
import {
  DEFAULT_SETTINGS,
  ErrorSchema,
  EventSchema,
  ROUTES,
  SettingsSchema,
  StatusSchema,
  type CoreEvent,
} from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { MIGRATIONS } from '../src/db/migrations/index.js'
import { authed, randomKey, startTestCore, tempDir } from './helpers.js'

function rawGet(port: number, path: string, host: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, path, headers: { Host: host } }, (res) => {
      res.resume()
      resolve(res.statusCode ?? 0)
    })
    req.on('error', reject)
    req.end()
  })
}

/** Opens a socket and collects parsed events. */
function openEvents(port: number, token: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${ROUTES.events}?token=${encodeURIComponent(token)}`)
  const events: CoreEvent[] = []
  const waiters: (() => void)[] = []
  ws.addEventListener('message', (e) => {
    events.push(EventSchema.parse(JSON.parse(String(e.data))))
    waiters.splice(0).forEach((w) => w())
  })
  const next = async (count: number) => {
    while (events.length < count) await new Promise<void>((r) => waiters.push(r))
    return events[count - 1]
  }
  return { ws, next }
}

describe('HTTP API', () => {
  it('serves status per the contract', async () => {
    const core = await startTestCore()
    const res = await fetch(core.base + ROUTES.status, authed(core.token))
    expect(res.status).toBe(200)
    const status = StatusSchema.parse(await res.json())
    expect(status).toMatchObject({ name: 'aide-core', apiVersion: 'v1', schemaVersion: MIGRATIONS.length, dataMode: 'sample' })
  })

  it('requires the token on every /v1 route', async () => {
    const core = await startTestCore()
    for (const init of [{}, authed('not-the-token'), { headers: { Authorization: core.token } }]) {
      const res = await fetch(core.base + ROUTES.status, init)
      expect(res.status).toBe(401)
      expect(ErrorSchema.parse(await res.json()).error.code).toBe('UNAUTHORIZED')
    }
    const patch = await fetch(core.base + ROUTES.settings, { method: 'PATCH', body: '{}' })
    expect(patch.status).toBe(401)
  })

  it('returns default settings, applies a patch, and keeps it across restarts', async () => {
    const dataDir = tempDir()
    const dbKey = randomKey()
    const core = await startTestCore({ dataDir, dbKey })
    const initial = await fetch(core.base + ROUTES.settings, authed(core.token))
    expect(await initial.json()).toEqual(DEFAULT_SETTINGS)

    const patched = await fetch(
      core.base + ROUTES.settings,
      authed(core.token, { method: 'PATCH', body: JSON.stringify({ theme: 'light', safetyBufferMinor: 0 }) }),
    )
    expect(patched.status).toBe(200)
    const expected = { ...DEFAULT_SETTINGS, theme: 'light', safetyBufferMinor: 0 }
    expect(SettingsSchema.parse(await patched.json())).toEqual(expected)
    await core.close()

    const restarted = await startTestCore({ dataDir, dbKey })
    const after = await fetch(restarted.base + ROUTES.settings, authed(restarted.token))
    expect(await after.json()).toEqual(expected)
  })

  it.each([
    ['an invalid value', JSON.stringify({ theme: 'neon' })],
    ['a wrong type', JSON.stringify({ safetyBufferMinor: -1 })],
    ['an unknown key', JSON.stringify({ colour: 'red' })],
    ['a non-object', JSON.stringify([1])],
    ['malformed JSON', '{theme:'],
  ])('rejects a PATCH with %s', async (_label, body) => {
    const core = await startTestCore()
    const res = await fetch(core.base + ROUTES.settings, authed(core.token, { method: 'PATCH', body }))
    expect(res.status).toBe(400)
    expect(ErrorSchema.parse(await res.json()).error.code).toBe('BAD_REQUEST')
    const settings = await fetch(core.base + ROUTES.settings, authed(core.token))
    expect(await settings.json()).toEqual(DEFAULT_SETTINGS)
  })

  it('rejects a foreign Host header', async () => {
    const core = await startTestCore()
    expect(await rawGet(core.port, ROUTES.status, 'evil.example')).toBe(403)
    expect(await rawGet(core.port, ROUTES.status, `evil.example:${core.port}`)).toBe(403)
    expect(await rawGet(core.port, ROUTES.status, '127.0.0.1:1')).toBe(403)
    expect(await rawGet(core.port, ROUTES.status, `localhost:${core.port}`)).toBe(401)
  })

  it('allows CORS only for configured origins', async () => {
    const devOrigin = 'http://localhost:5173'
    const core = await startTestCore({ devOrigins: [devOrigin] })
    const preflight = (origin: string) =>
      fetch(core.base + ROUTES.settings, {
        method: 'OPTIONS',
        headers: { Origin: origin, 'Access-Control-Request-Method': 'PATCH' },
      })
    expect((await preflight(devOrigin)).headers.get('access-control-allow-origin')).toBe(devOrigin)
    expect((await preflight('http://evil.example')).headers.get('access-control-allow-origin')).toBeNull()
  })
})

describe('WebSocket events', () => {
  it('sends hello on connect and settings.changed to every client after a PATCH', async () => {
    const core = await startTestCore()
    const a = openEvents(core.port, core.token)
    const b = openEvents(core.port, core.token)
    const hello = await a.next(1)
    expect(hello.type).toBe('hello')
    await b.next(1)

    await fetch(core.base + ROUTES.settings, authed(core.token, { method: 'PATCH', body: '{"locale":"fr"}' }))
    for (const client of [a, b]) {
      const event = await client.next(2)
      expect(event).toEqual({ type: 'settings.changed', settings: { ...DEFAULT_SETTINGS, locale: 'fr' } })
      client.ws.close()
    }
  })

  it('refuses a connection without the right token', async () => {
    const core = await startTestCore()
    const ws = new WebSocket(`ws://127.0.0.1:${core.port}${ROUTES.events}?token=wrong`)
    const outcome = await new Promise<string>((resolve) => {
      ws.addEventListener('open', () => resolve('open'))
      ws.addEventListener('error', () => resolve('error'))
    })
    expect(outcome).toBe('error')
  })

  it('closes clients when the core shuts down', async () => {
    const core = await startTestCore()
    const client = openEvents(core.port, core.token)
    await client.next(1)
    const closed = new Promise<void>((r) => client.ws.addEventListener('close', () => r()))
    await core.close()
    await closed
  })
})

describe('static interface', () => {
  it('serves uiDir without a token, falls back to index.html, and keeps /v1 protected', async () => {
    const uiDir = tempDir()
    writeFileSync(join(uiDir, 'index.html'), '<!doctype html><title>Aide</title>')
    mkdirSync(join(uiDir, 'assets'))
    writeFileSync(join(uiDir, 'assets', 'app.js'), 'console.log(1)')
    const core = await startTestCore({ uiDir })

    const root = await fetch(core.base + '/')
    expect(root.status).toBe(200)
    expect(await root.text()).toContain('<title>Aide</title>')

    const asset = await fetch(core.base + '/assets/app.js')
    expect(asset.headers.get('content-type')).toMatch(/javascript/)

    const route = await fetch(core.base + '/money/accounts')
    expect(await route.text()).toContain('<title>Aide</title>')

    expect((await fetch(core.base + ROUTES.status)).status).toBe(401)
    expect((await fetch(core.base + '/v1/unknown', authed(core.token))).status).toBe(404)
  })

  it('serves nothing at / without uiDir', async () => {
    const core = await startTestCore()
    expect((await fetch(core.base + '/')).status).toBe(404)
  })
})
