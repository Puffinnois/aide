import { EventSchema, IMPORT_OPTIONS_HEADER, ROUTES, type CoreEvent, type ImportUploadOptions } from '@aide/shared'
import { expect } from 'vitest'
import type { z } from 'zod'
import type { Clock } from '../../../src/clock.js'
import type { CoreOptions } from '../../../src/index.js'
import { startTestCore, tempDir } from '../../helpers.js'
import { ofx, type OfxRow } from '../import/helpers.js'

export const TODAY = '2026-12-10'

/** Today is fixed; each call to now() is one second later, so runs keep their order. */
export function fixedClock(today = TODAY): Clock & { setToday(date: string): void } {
  let tick = 0
  let day = today
  return {
    today: () => day,
    now: () => new Date(Date.UTC(2026, 11, 10, 9, 0, tick++)).toISOString(),
    setToday: (date) => {
      day = date
    },
  }
}

export type ApiCore = Awaited<ReturnType<typeof apiCore>>

/** A running core with a fixed clock, and typed helpers that check each answer against its schema. */
export async function apiCore(options: Partial<CoreOptions> = {}) {
  const clock = fixedClock()
  const core = await startTestCore({ clock, watch: false, ...options })
  const headers = { Authorization: `Bearer ${core.token}` }

  async function call(method: string, path: string, body?: unknown, extra: Record<string, string> = {}): Promise<Response> {
    const init: RequestInit = { method, headers: { ...headers, ...extra } }
    if (body !== undefined) {
      init.body = JSON.stringify(body)
      init.headers = { ...headers, 'Content-Type': 'application/json', ...extra }
    }
    return fetch(core.base + path, init)
  }

  /** The answer, checked against `schema`, after checking the status. */
  async function json<S extends z.ZodType>(res: Response, status: number, schema: S): Promise<z.infer<S>> {
    const text = await res.text()
    if (res.status !== status) expect.fail(`expected ${status}, got ${res.status}: ${text}`)
    return schema.parse(JSON.parse(text))
  }

  return {
    ...core,
    clock,
    call,
    json,
    get: async <S extends z.ZodType>(path: string, schema: S, status = 200) => json(await call('GET', path), status, schema),
    send: async <S extends z.ZodType>(method: string, path: string, body: unknown, schema: S, status = 200) =>
      json(await call(method, path, body), status, schema),
    upload(bytes: Uint8Array, options?: ImportUploadOptions, extra: Record<string, string> = {}): Promise<Response> {
      const h: Record<string, string> = { ...headers, 'Content-Type': 'application/octet-stream', ...extra }
      if (options !== undefined) h[IMPORT_OPTIONS_HEADER] = encodeURIComponent(JSON.stringify(options))
      return fetch(core.base + ROUTES.imports, { method: 'POST', headers: h, body: bytes })
    },
  }
}

/** Opens the event socket and collects parsed events. */
const timeoutDefault = 15_000

export async function openEvents(port: number, token: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}${ROUTES.events}?token=${encodeURIComponent(token)}`)
  const events: CoreEvent[] = []
  const waiters: (() => void)[] = []
  ws.addEventListener('message', (e) => {
    events.push(EventSchema.parse(JSON.parse(String(e.data))))
    waiters.splice(0).forEach((w) => w())
  })
  await new Promise<void>((resolve) => ws.addEventListener('open', () => resolve()))
  const until = async (predicate: (e: CoreEvent) => boolean, timeoutMs = 15_000) => {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const found = events.find(predicate)
      if (found !== undefined) return found
      if (Date.now() > deadline) expect.fail(`no matching event among ${events.map((e) => e.type).join(', ')}`)
      await new Promise<void>((r) => {
        waiters.push(r)
        setTimeout(r, 50)
      })
    }
  }
  /**
   * Makes sure every event the core sent so far has arrived: one socket delivers in order, so
   * once a settings.changed caused now arrives, everything sent before it has too. The marker
   * is removed from the list. No fixed delay: a slow machine only makes this slower.
   */
  let marker = 0
  const flush = async (core: { call(method: string, path: string, body?: unknown): Promise<Response> }) => {
    const theme = marker++ % 2 === 0 ? 'light' : 'dark'
    const from = events.length
    await (await core.call('PATCH', ROUTES.settings, { theme })).text()
    const deadline = Date.now() + timeoutDefault
    for (;;) {
      const i = events.findIndex((e, n) => n >= from && e.type === 'settings.changed' && e.settings.theme === theme)
      if (i !== -1) {
        events.splice(i, 1)
        return
      }
      if (Date.now() > deadline) expect.fail('the marker event did not arrive')
      await new Promise<void>((r) => {
        waiters.push(r)
        setTimeout(r, 50)
      })
    }
  }
  return { ws, events, until, flush, types: () => events.map((e) => e.type), clear: () => events.splice(0) }
}

/** Six months of an invented current account: salary, rent, a subscription, groceries, and a balance. */
export function sixMonthsOfx(options: { acctId?: string; currency?: string; subscription?: string; months?: number } = {}): Uint8Array {
  const rows: OfxRow[] = []
  const months = options.months ?? 6
  for (let i = 0; i < months; i++) {
    const m = String(6 + i).padStart(2, '0')
    rows.push(
      { date: `2026-${m}-01`, amount: '2150.00', name: 'VIR EMPLOYEUR EXEMPLE', fitid: `S${m}` },
      { date: `2026-${m}-03`, amount: '-750.00', name: 'PRLV LOYER RESIDENCE', fitid: `L${m}` },
      { date: `2026-${m}-08`, amount: i === months - 1 && options.subscription !== undefined ? options.subscription : '-9.99', name: 'PRLV STREAMING FICTIF', fitid: `A${m}` },
      { date: `2026-${m}-12`, amount: '-64.30', name: 'CB SUPERMARCHE FICTIF', fitid: `G${m}` },
      { date: `2026-${m}-20`, amount: '-41.10', name: 'CB SUPERMARCHE FICTIF', fitid: `H${m}` },
    )
  }
  return ofx({
    org: 'Banque Fictive',
    statements: [{ acctId: options.acctId ?? '12345678901', currency: options.currency ?? 'EUR', rows, balance: { amount: '1520.40', date: '2026-11-30' } }],
  })
}

export { tempDir }
