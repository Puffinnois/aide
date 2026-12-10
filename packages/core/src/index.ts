import { mkdirSync } from 'node:fs'
import { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { createAdaptorServer } from '@hono/node-server'
import { API_VERSION, type Status } from '@aide/shared'
import { migrate } from './db/migrate.js'
import { openDatabase } from './db/open.js'
import { CoreError } from './errors.js'
import { DB_FILE, resolveDbKey, type KeySource } from './keys.js'
import { createApp } from './server/app.js'
import { generateToken } from './server/auth.js'
import { SettingsStore } from './settings.js'
import { CORE_VERSION } from './version.js'

export { CoreError, type CoreErrorCode } from './errors.js'

export interface CoreOptions {
  dataDir: string
  /** 64 hex characters (256 bits), e.g. from the OS keychain. Exclusive with passphrase. */
  dbKey?: string
  /** Derived with Argon2id; the salt lives in `<dataDir>/kdf.json`. Exclusive with dbKey. */
  passphrase?: string
  /** API token; generated when omitted. */
  token?: string
  /** 0 (default) picks a random free port. */
  port?: number
  /** Built interface to serve at `/`. */
  uiDir?: string
  /** Origins allowed by CORS, e.g. the Vite dev server. */
  devOrigins?: string[]
}

export interface CoreHandle {
  port: number
  token: string
  close(): Promise<void>
}

const HOST = '127.0.0.1'
const MIN_TOKEN_LENGTH = 16

export async function startCore(options: CoreOptions): Promise<CoreHandle> {
  const keySource = validate(options)
  const token = options.token ?? generateToken()

  mkdirSync(options.dataDir, { recursive: true, mode: 0o700 })
  const key = await resolveDbKey(options.dataDir, keySource)
  const db = (() => {
    try {
      return openDatabase(join(options.dataDir, DB_FILE), key)
    } finally {
      key.fill(0)
    }
  })()

  try {
    const schemaVersion = migrate(db)
    const startedAt = new Date().toISOString()
    const status = (): Status => ({
      name: 'aide-core',
      version: CORE_VERSION,
      apiVersion: API_VERSION,
      schemaVersion,
      dataMode: 'sample',
      agent: false,
      startedAt,
    })

    let port = 0
    const { app, injectWebSocket, closeClients } = createApp({
      token,
      settings: new SettingsStore(db),
      status,
      port: () => port,
      devOrigins: options.devOrigins ?? [],
      ...(options.uiDir !== undefined && { uiDir: options.uiDir }),
    })
    const server = createAdaptorServer({ fetch: app.fetch })
    injectWebSocket(server)
    port = await listen(server, options.port ?? 0)

    let closing: Promise<void> | undefined
    const close = () =>
      (closing ??= new Promise<void>((resolve, reject) => {
        closeClients()
        server.close((err) => {
          db.close()
          if (err) reject(err)
          else resolve()
        })
        if (server instanceof Server) server.closeIdleConnections()
      }))

    return { port, token, close }
  } catch (err) {
    db.close()
    throw err
  }
}

function validate(options: CoreOptions): KeySource {
  if (!options.dataDir) throw new CoreError('BAD_CONFIG', 'dataDir is required')
  if (options.token !== undefined && options.token.length < MIN_TOKEN_LENGTH) {
    throw new CoreError('BAD_CONFIG', `token must be at least ${MIN_TOKEN_LENGTH} characters`)
  }
  const port = options.port ?? 0
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new CoreError('BAD_CONFIG', 'port must be an integer between 0 and 65535')
  }
  const { dbKey, passphrase } = options
  if (dbKey !== undefined && passphrase === undefined) return { dbKey }
  if (passphrase !== undefined && dbKey === undefined) return { passphrase }
  throw new CoreError('BAD_CONFIG', 'Exactly one of dbKey or passphrase is required')
}

function listen(server: ReturnType<typeof createAdaptorServer>, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: Error) => {
      reject(new CoreError('LISTEN_FAILED', `Could not listen on ${HOST}:${port}: ${err.message}`, { cause: err }))
    }
    server.once('error', onError)
    server.listen(port, HOST, () => {
      server.off('error', onError)
      resolve((server.address() as AddressInfo).port)
    })
  })
}
