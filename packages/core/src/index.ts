import { mkdirSync } from 'node:fs'
import { Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { createAdaptorServer } from '@hono/node-server'
import { API_VERSION, type Status } from '@aide/shared'
import { systemClock, type Clock } from './clock.js'
import { migrate } from './db/migrate.js'
import { openDatabase, type Db } from './db/open.js'
import { CoreError } from './errors.js'
import { DB_FILE, resolveDbKey, type KeySource } from './keys.js'
import { loadShippedProfiles, repositoryProfilesDir, syncShippedProfiles } from './money/profiles/loader.js'
import { MoneyService } from './money/service.js'
import type { FetchLike } from './money/rates/ecb.js'
import { RatesService } from './money/rates/service.js'
import { BankProfileStore } from './money/stores/bank-profiles.js'
import { WatchController } from './money/watch/controller.js'
import type { WatcherTiming } from './money/watch/watcher.js'
import { createApp, createBroadcaster } from './server/app.js'
import { generateToken } from './server/auth.js'
import { SettingsStore } from './settings.js'
import { CORE_VERSION } from './version.js'

export { type Clock } from './clock.js'
export { CoreError, type CoreErrorCode } from './errors.js'
export { type WatcherTiming } from './money/watch/watcher.js'
export { type FetchLike } from './money/rates/ecb.js'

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
  /** The import folder while the user has not chosen one. Default `~/Aide/Import`, created on first use. */
  importFolder?: string
  /**
   * The user's Downloads folder, offered as the second import folder. Default `~/Downloads`; the
   * shell knows the real one (Electron's app.getPath('downloads')). Null offers none.
   */
  downloadsFolder?: string | null
  /**
   * How to fetch the daily exchange rates (spec §7.8), the core's only network request. Null or
   * absent: never fetch, and combined totals leave other currencies out. The process entry
   * passes the global fetch; tests pass a fake.
   */
  fetch?: FetchLike | null
  /**
   * The shipped bank profiles (profiles/<country>/<bank>.json). Default: the repository's folder,
   * for development; a packaged app passes its resource folder. Null loads none.
   */
  profilesDir?: string | null
  /** false: never watch folders, whatever the settings say. Otherwise the watcher's intervals. */
  watch?: false | WatcherTiming
  /** Where the date and time come from. Tests pass a fixed clock. */
  clock?: Clock
  /** How often to check whether the local date changed (the analysis then runs for every account). Default 60 s. */
  dayCheckMs?: number
  /** One line per event worth knowing; never file contents or secrets. Default: standard error. */
  log?: (line: string) => void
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

  const log = options.log ?? ((line: string) => void process.stderr.write(`[aide-core] ${line}\n`))
  const clock = options.clock ?? systemClock
  const stops: (() => Promise<void> | void)[] = []
  try {
    const schemaVersion = migrate(db)
    loadProfiles(db, options.profilesDir === undefined ? repositoryProfilesDir() : options.profilesDir, clock, log)

    const startedAt = clock.now()
    const events = createBroadcaster()
    const settings = new SettingsStore(db)
    const rates = new RatesService({
      db,
      fetch: options.fetch ?? null,
      clock,
      displayCurrency: () => settings.get().displayCurrency,
      log,
      onChanged: (stored) => events.broadcast({ type: 'rates.changed', source: stored.source, date: stored.date }),
    })
    stops.push(() => rates.stop())
    const money: MoneyService = new MoneyService(db, {
      clock,
      settings: () => settings.get(),
      emit: (event) => events.broadcast(event),
      onAccountsChanged: () => announceDataMode(),
      rates: () => rates.current(),
      onCurrenciesChanged: () => void rates.refreshIfDue(),
      log,
    })
    const status = (): Status => ({
      name: 'aide-core',
      version: CORE_VERSION,
      apiVersion: API_VERSION,
      schemaVersion,
      dataMode: money.stores.accounts.count() > 0 ? 'live' : 'sample',
      agent: false,
      startedAt,
    })
    let dataMode = status().dataMode
    const announceDataMode = () => {
      const next = status()
      if (next.dataMode === dataMode) return
      dataMode = next.dataMode
      events.broadcast({ type: 'status.changed', status: next })
    }
    // Several alerts depend on the date alone (a missed payment, a stale account): run every account now.
    money.analyseAll()

    const watch = new WatchController({
      db,
      money,
      clock,
      dataDir: resolve(options.dataDir),
      defaultFolder: resolve(options.importFolder ?? join(homedir(), 'Aide', 'Import')),
      downloadsFolder: options.downloadsFolder === null ? null : resolve(options.downloadsFolder ?? join(homedir(), 'Downloads')),
      allowed: options.watch !== false,
      ...(options.watch !== undefined && options.watch !== false && { timing: options.watch }),
      emit: (event) => events.broadcast(event),
      log,
    })
    stops.push(() => watch.stop())

    // ...and again whenever the local date changes. Unref'd: it never keeps the process alive.
    // The same tick is when exchange rates are fetched once due (a new day, or an hour after a
    // failure): the check is a small read, and nothing is fetched unless a currency needs it.
    let today = clock.today()
    const dayTimer = setInterval(() => {
      void rates.refreshIfDue()
      const now = clock.today()
      if (now === today) return
      today = now
      money.analyseAll()
      events.broadcast({ type: 'day.changed', today: now })
    }, options.dayCheckMs ?? 60_000)
    dayTimer.unref()
    stops.push(() => clearInterval(dayTimer))

    let port = 0
    const { app, injectWebSocket, closeClients } = createApp(
      {
        token,
        settings,
        status,
        port: () => port,
        devOrigins: options.devOrigins ?? [],
        ...(options.uiDir !== undefined && { uiDir: options.uiDir }),
        money,
        watch,
        log,
      },
      events,
    )
    const server = createAdaptorServer({ fetch: app.fetch })
    injectWebSocket(server)
    port = await listen(server, options.port ?? 0)
    watch.start()
    void rates.refreshIfDue()

    let closing: Promise<void> | undefined
    const close = () =>
      (closing ??= (async () => {
        // The watcher and the timer first: the file being imported finishes, nothing starts after.
        await stopAll(stops, log)
        await new Promise<void>((resolve, reject) => {
          closeClients()
          server.close((err) => {
            db.close()
            if (err) reject(err)
            else resolve()
          })
          if (server instanceof Server) server.closeIdleConnections()
        })
      })())

    return { port, token, close }
  } catch (err) {
    await stopAll(stops, log)
    db.close()
    throw err
  }
}

async function stopAll(stops: (() => Promise<void> | void)[], log: (line: string) => void): Promise<void> {
  for (const stop of stops.splice(0).reverse()) {
    try {
      await stop()
    } catch (e) {
      log(`stop failed: ${e instanceof Error ? e.name : 'error'}`)
    }
  }
}

/** Loads and stores the shipped bank profiles. A missing or broken folder is logged, never fatal. */
function loadProfiles(db: Db, dir: string | null, clock: Clock, log: (line: string) => void): void {
  if (dir === null) return
  const loaded = loadShippedProfiles(dir)
  if (loaded.problems.some((p) => p.file === '.')) {
    log('shipped bank profiles: folder not found, none loaded')
    return
  }
  for (const p of loaded.problems) log(`shipped bank profile ${p.file} skipped: ${p.problem.split('\n')[0]}`)
  const { saved, removed } = syncShippedProfiles(new BankProfileStore(db), loaded.profiles, clock.now())
  if (saved.length + removed.length > 0) log(`shipped bank profiles: ${saved.length} saved, ${removed.length} removed`)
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
