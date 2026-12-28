import { resolve } from 'node:path'
import { serveStatic } from '@hono/node-server/serve-static'
import { createNodeWebSocket } from '@hono/node-ws'
import {
  API_PREFIX,
  AUTH_SCHEME,
  IMPORT_OPTIONS_HEADER,
  MAX_JSON_BODY_BYTES,
  MAX_UPLOAD_BYTES,
  ROUTES,
  SettingsPatchSchema,
  SettingsSchema,
  StatusSchema,
  type CoreEvent,
  type Status,
} from '@aide/shared'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { cors } from 'hono/cors'
import type { WSContext } from 'hono/ws'
import type { Mailboxes } from '../mail/mailboxes.js'
import type { MailService } from '../mail/service.js'
import type { MoneyService } from '../money/service.js'
import type { WatchController } from '../money/watch/controller.js'
import type { SettingsStore } from '../settings.js'
import { tokensEqual } from './auth.js'
import { apiError, createReply, readJson } from './http.js'
import { accountRoutes } from './routes/accounts.js'
import { analysisRoutes } from './routes/analysis.js'
import { bankProfileRoutes } from './routes/bank-profiles.js'
import { importRoutes } from './routes/imports.js'
import { mailRoutes } from './routes/mail.js'
import { mailboxRoutes } from './routes/mailboxes.js'
import { merchantRoutes } from './routes/merchants.js'
import { transactionRoutes } from './routes/transactions.js'
import { watchRoutes } from './routes/watch.js'

export interface AppDeps {
  token: string
  settings: SettingsStore
  status: () => Status
  /** The bound port, read per request because it is only known after listen. */
  port: () => number
  devOrigins: readonly string[]
  uiDir?: string
  money: MoneyService
  watch: WatchController
  mail: MailService
  mailboxes: Mailboxes
  log: (line: string) => void
}

export interface Broadcaster {
  broadcast(event: CoreEvent): void
}

/** Sends to every connected client. Created before the app, so the services can emit from the start. */
export function createBroadcaster(): Broadcaster & { clients: Set<WSContext> } {
  const clients = new Set<WSContext>()
  return {
    clients,
    broadcast(event) {
      const data = JSON.stringify(event)
      for (const ws of clients) {
        try {
          ws.send(data)
        } catch {
          // A socket closing as we send: its close handler removes it.
        }
      }
    },
  }
}

export function createApp(deps: AppDeps, events: ReturnType<typeof createBroadcaster> = createBroadcaster()) {
  const app = new Hono()
  const { upgradeWebSocket, injectWebSocket } = createNodeWebSocket({ app })
  const { clients, broadcast } = events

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
      allowMethods: ['GET', 'POST', 'PATCH', 'DELETE'],
      allowHeaders: ['Authorization', 'Content-Type', IMPORT_OPTIONS_HEADER],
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

  // Checked before the body is read: a declared length over the limit is refused at once, and a
  // chunked body is counted as it streams and cut off at the limit. Only the upload and its
  // preview get more.
  const tooLarge = { onError: (c: Parameters<typeof apiError>[0]) => apiError(c, 413, 'TOO_LARGE', 'Body too large') }
  const jsonLimit = bodyLimit({ maxSize: MAX_JSON_BODY_BYTES, ...tooLarge })
  const uploadLimit = bodyLimit({ maxSize: MAX_UPLOAD_BYTES, ...tooLarge })
  const uploads: readonly string[] = [ROUTES.imports, ROUTES.importPreview]
  app.use(`${API_PREFIX}/*`, (c, next) => (c.req.method === 'POST' && uploads.includes(c.req.path) ? uploadLimit : jsonLimit)(c, next))

  const reply = createReply(deps.log)

  app.get(ROUTES.status, (c) => reply(c, StatusSchema, deps.status()))

  app.get(ROUTES.settings, (c) => reply(c, SettingsSchema, deps.settings.get()))

  app.patch(ROUTES.settings, async (c) => {
    const patch = await readJson(c, SettingsPatchSchema.strict())
    if (!patch.ok) return patch.response
    const before = deps.settings.get()
    const settings = deps.settings.update(patch.data)
    broadcast({ type: 'settings.changed', settings })
    // The safety buffer and the display currency feed the low-balance check.
    deps.money.settingsChanged(before, settings)
    return reply(c, SettingsSchema, settings)
  })

  accountRoutes(app, deps.money, reply)
  transactionRoutes(app, deps.money, reply)
  importRoutes(app, deps.money, deps.mail.queries, reply)
  bankProfileRoutes(app, deps.money, reply)
  merchantRoutes(app, deps.money, reply)
  analysisRoutes(app, deps.money, reply)
  watchRoutes(app, deps.watch, reply)
  mailboxRoutes(app, deps.mailboxes, reply)
  mailRoutes(app, deps.mail, reply)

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
