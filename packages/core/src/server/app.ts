import { resolve } from 'node:path'
import { serveStatic } from '@hono/node-server/serve-static'
import { createNodeWebSocket } from '@hono/node-ws'
import {
  API_PREFIX,
  AUTH_SCHEME,
  ROUTES,
  SettingsPatchSchema,
  type ApiError,
  type CoreEvent,
  type Status,
} from '@aide/shared'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import type { WSContext } from 'hono/ws'
import type { SettingsStore } from '../settings.js'
import { tokensEqual } from './auth.js'

export interface AppDeps {
  token: string
  settings: SettingsStore
  status: () => Status
  /** The bound port, read per request because it is only known after listen. */
  port: () => number
  devOrigins: readonly string[]
  uiDir?: string
}

export function createApp(deps: AppDeps) {
  const app = new Hono()
  const { upgradeWebSocket, injectWebSocket } = createNodeWebSocket({ app })
  const clients = new Set<WSContext>()

  const broadcast = (event: CoreEvent) => {
    const data = JSON.stringify(event)
    for (const ws of clients) ws.send(data)
  }

  // DNS-rebinding protection: a page on evil.example resolving to 127.0.0.1 still sends its own Host.
  app.use('*', async (c, next) => {
    const port = deps.port()
    const host = c.req.header('host')?.toLowerCase()
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
      return apiError(c, 403, 'BAD_HOST', 'Host not allowed')
    }
    await next()
  })

  app.use(
    `${API_PREFIX}/*`,
    cors({
      origin: (origin) => (deps.devOrigins.includes(origin) ? origin : null),
      allowMethods: ['GET', 'PATCH'],
      allowHeaders: ['Authorization', 'Content-Type'],
    }),
  )

  app.use(`${API_PREFIX}/*`, async (c, next) => {
    const given =
      c.req.path === ROUTES.events ? c.req.query('token') : bearerToken(c.req.header('authorization'))
    if (given === undefined || !tokensEqual(given, deps.token)) {
      return apiError(c, 401, 'UNAUTHORIZED', 'Missing or invalid token')
    }
    await next()
  })

  app.use(`${API_PREFIX}/*`, bodyLimit({ maxSize: 64 * 1024, onError: (c) => apiError(c, 413, 'TOO_LARGE', 'Body too large') }))

  app.get(ROUTES.status, (c) => c.json(deps.status()))

  app.get(ROUTES.settings, (c) => c.json(deps.settings.get()))

  app.patch(ROUTES.settings, async (c) => {
    let body: unknown
    try {
      body = await c.req.json()
    } catch {
      return apiError(c, 400, 'BAD_REQUEST', 'Body must be JSON')
    }
    const patch = SettingsPatchSchema.strict().safeParse(body)
    if (!patch.success) {
      const issues = patch.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
      return apiError(c, 400, 'BAD_REQUEST', issues.join('; '))
    }
    const settings = deps.settings.update(patch.data)
    broadcast({ type: 'settings.changed', settings })
    return c.json(settings)
  })

  app.get(
    ROUTES.events,
    upgradeWebSocket(() => ({
      onOpen: (_event, ws) => {
        clients.add(ws)
        ws.send(JSON.stringify({ type: 'hello', status: deps.status() } satisfies CoreEvent))
      },
      onClose: (_event, ws) => {
        clients.delete(ws)
      },
    })),
  )

  if (deps.uiDir !== undefined) {
    const root = resolve(deps.uiDir)
    app.use('*', serveStatic({ root }))
    const index = serveStatic({ root, path: 'index.html' })
    // Client-side routes fall back to index.html; unknown API paths stay 404.
    app.get('*', (c, next) => (isApiPath(c.req.path) ? next() : index(c, next)))
  }

  app.notFound((c) => apiError(c, 404, 'NOT_FOUND', 'Not found'))
  app.onError((err, c) => {
    console.error(err.stack ?? err.name)
    return apiError(c, 500, 'INTERNAL', 'Internal error')
  })

  const closeClients = () => {
    for (const ws of clients) ws.close(1001, 'Core shutting down')
    clients.clear()
  }

  return { app, injectWebSocket, closeClients }
}

function isApiPath(path: string): boolean {
  return path === API_PREFIX || path.startsWith(`${API_PREFIX}/`)
}

function bearerToken(header: string | undefined): string | undefined {
  const prefix = `${AUTH_SCHEME} `
  return header?.startsWith(prefix) ? header.slice(prefix.length) : undefined
}

function apiError(c: Context, status: ContentfulStatusCode, code: string, message: string) {
  return c.json({ error: { code, message } } satisfies ApiError, status)
}
