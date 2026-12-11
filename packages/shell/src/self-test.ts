// The packaged self-test (spec §12.1, §20): `Aide --self-test[=<report.json>]`.
//
// It checks what only a packaged build can get wrong: the core starting as a utility process
// from inside the archive, the native modules (SQLite, Argon2) loading from outside it, and the
// profiles and interface found in the resources. It opens a fresh encrypted database with a
// passphrase (so Argon2 runs), runs the migrations, loads the shipped profiles, imports the
// invented statement in resources/self-test, and reports counts as one line of JSON on standard
// output and, when a path is given, in that file (a Windows GUI program's standard output is not
// always readable). It exits 0 when every check passes.
//
// Everything happens in a new temporary folder, Electron's own profile included, which is removed
// at the end; the user's data folder is never opened. No window, tray or login item is created.
import { randomBytes } from 'node:crypto'
import { closeSync, mkdtempSync, openSync, readdirSync, readFileSync, readSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  AccountListSchema,
  AUTH_SCHEME,
  BankProfileListSchema,
  IMPORT_OPTIONS_HEADER,
  ImportResultSchema,
  ROUTES,
  StatusSchema,
  TransactionPageSchema,
} from '@aide/shared'
import { app } from 'electron'
import { CoreProcess, inheritedEnv } from './core-process.js'
import { removeOwnFolder } from './own-folder.js'
import { paths } from './paths.js'

export const SELF_TEST_FLAG = '--self-test'

const ROOT_PREFIX = 'aide-self-test-'
const STATEMENT = 'statement.csv'
/** The shipped profile the statement is written for: importing it proves the profiles loaded. */
const STATEMENT_PROFILE = 'fr/banque-populaire-caisse-epargne'
const STATEMENT_ROWS = 5
const DB_FILE = 'aide.db'
const SQLITE_PLAINTEXT_HEADER = 'SQLite format 3\0'
const REQUEST_TIMEOUT_MS = 15_000
const OVERALL_TIMEOUT_MS = 120_000

export interface SelfTestRequest {
  /** Where to write the report as well as standard output, or null for standard output only. */
  out: string | null
}

/** `--self-test` or `--self-test=<file>` anywhere on the command line, else null. */
export function selfTestRequest(argv: readonly string[]): SelfTestRequest | null {
  for (const arg of argv) {
    if (arg === SELF_TEST_FLAG) return { out: null }
    if (arg.startsWith(`${SELF_TEST_FLAG}=`)) return { out: arg.slice(SELF_TEST_FLAG.length + 1) || null }
  }
  return null
}

/**
 * Creates the temporary folder and points Electron's own files at it. Must run before the app is
 * ready: Chromium reads these paths and switches during start-up.
 */
export function prepareSelfTest(): string {
  const root = mkdtempSync(join(tmpdir(), ROOT_PREFIX))
  app.setPath('userData', join(root, 'electron'))
  app.setPath('sessionData', join(root, 'electron'))
  app.setPath('crashDumps', join(root, 'crashes'))
  // Nothing draws. A Linux machine with no display also needs --ozone-platform=headless on the
  // command line: Electron picks its display platform before this code runs.
  app.disableHardwareAcceleration()
  return root
}

interface Report {
  ok: boolean
  appVersion: string
  electron: string
  platform: string
  arch: string
  packaged: boolean
  checks: Record<string, boolean>
  core?: { version: string; schemaVersion: number; dataMode: string }
  profiles?: { shipped: number; inFolder: number }
  import?: { status: string; bankProfileId: string | null; newCount: number; knownCount: number; accounts: number }
  accounts?: number
  transactions?: number
  encrypted?: boolean
  removed?: boolean
  error?: string
  ms: number
}

export async function runSelfTest(root: string, out: string | null): Promise<number> {
  const started = Date.now()
  const report: Report = {
    ok: false,
    appVersion: app.getVersion(),
    electron: process.versions.electron,
    platform: process.platform,
    arch: process.arch,
    packaged: app.isPackaged,
    checks: {},
    ms: 0,
  }
  // In an object, so the finally block sees the assignment made inside the async work.
  const state: { core: CoreProcess | null } = { core: null }
  try {
    await withTimeout(
      (async () => {
        const dataDir = join(root, 'data')
        const token = randomBytes(32).toString('hex')
        const env = inheritedEnv()
        Object.assign(env, {
          AIDE_DATA_DIR: dataDir,
          AIDE_TOKEN: token,
          AIDE_PORT: '0',
          // A passphrase rather than a key, so the Argon2 module has to load.
          AIDE_PASSPHRASE: randomBytes(24).toString('base64url'),
          AIDE_PROFILES_DIR: paths.profilesDir(),
          AIDE_UI_DIR: paths.uiDist(),
          AIDE_IMPORT_DIR: join(root, 'import'),
          AIDE_DOWNLOADS_DIR: join(root, 'downloads'),
          AIDE_RATES: 'off',
        })
        const core = new CoreProcess(paths.coreEntry(), env, token)
        state.core = core
        const { port } = await core.start()
        report.checks.coreStarted = true
        const api = client(`http://127.0.0.1:${port}`, token)

        const status = await api.get(ROUTES.status, StatusSchema)
        report.core = { version: status.version, schemaVersion: status.schemaVersion, dataMode: status.dataMode }
        report.checks.migrated = status.schemaVersion > 0

        const shipped = await api.get(`${ROUTES.bankProfiles}?origin=shipped`, BankProfileListSchema)
        const inFolder = countProfileFiles(paths.profilesDir())
        report.profiles = { shipped: shipped.items.length, inFolder }
        report.checks.profilesLoaded = inFolder > 0 && shipped.items.length === inFolder

        const page = await fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
        report.checks.interfaceServed = page.ok && /<html/i.test(await page.text())

        const imported = await api.post(
          ROUTES.imports,
          readFileSync(join(paths.selfTestDir(), STATEMENT)),
          { [IMPORT_OPTIONS_HEADER]: encodeURIComponent(JSON.stringify({ filename: STATEMENT })) },
          ImportResultSchema,
        )
        if (imported.status === 'imported') {
          report.import = {
            status: imported.status,
            bankProfileId: imported.bankProfileId,
            newCount: imported.run.newCount,
            knownCount: imported.run.knownCount,
            accounts: imported.accounts.length,
          }
          report.checks.imported = imported.bankProfileId === STATEMENT_PROFILE && imported.run.newCount === STATEMENT_ROWS
        } else {
          report.import = { status: imported.status, bankProfileId: null, newCount: 0, knownCount: 0, accounts: 0 }
          report.checks.imported = false
        }

        const accounts = await api.get(ROUTES.accounts, AccountListSchema)
        const transactions = await api.get(`${ROUTES.transactions}?limit=1`, TransactionPageSchema)
        report.accounts = accounts.items.length
        report.transactions = transactions.total
        report.checks.counted = accounts.items.length === 1 && transactions.total === STATEMENT_ROWS

        state.core = null
        await core.stop()
        report.encrypted = !startsWithPlaintextHeader(join(dataDir, DB_FILE))
        report.checks.encrypted = report.encrypted
      })(),
      OVERALL_TIMEOUT_MS,
    )
  } catch (error) {
    report.error = error instanceof Error ? error.message : String(error)
  } finally {
    // The database must be closed before its folder can go (Windows keeps open files).
    await state.core?.stop().catch(() => undefined)
  }

  report.removed = await removeOwnFolder(root, ROOT_PREFIX)
  report.checks.removed = report.removed
  report.ok = report.error === undefined && Object.values(report.checks).length > 0 && Object.values(report.checks).every(Boolean)
  report.ms = Date.now() - started

  const line = JSON.stringify(report)
  process.stdout.write(`${line}\n`)
  if (out !== null) {
    try {
      writeFileSync(out, `${line}\n`)
    } catch (error) {
      process.stderr.write(`Could not write the self-test report: ${error instanceof Error ? error.message : String(error)}\n`)
      return 1
    }
  }
  return report.ok ? 0 : 1
}

/** The part of a zod schema used here, so the shell needs no zod import of its own. */
interface Schema<T> {
  safeParse(value: unknown): { success: true; data: T } | { success: false }
}

function client(base: string, token: string) {
  const headers = { authorization: `${AUTH_SCHEME} ${token}` }
  const read = async <T>(res: Response, schema: Schema<T>, path: string): Promise<T> => {
    if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`)
    const parsed = schema.safeParse(await res.json())
    if (!parsed.success) throw new Error(`${path}: unexpected response`)
    return parsed.data
  }
  return {
    get: async <T>(path: string, schema: Schema<T>) =>
      read(await fetch(`${base}${path}`, { headers, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }), schema, path),
    post: async <T>(path: string, body: Uint8Array, extra: Record<string, string>, schema: Schema<T>) =>
      read(
        await fetch(`${base}${path}`, {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/octet-stream', ...extra },
          body,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        }),
        schema,
        path,
      ),
  }
}

/** profiles/<country>/<bank>.json, counted the way the core's loader finds them. */
function countProfileFiles(dir: string): number {
  let count = 0
  for (const country of readdirSync(dir, { withFileTypes: true })) {
    if (!country.isDirectory()) continue
    count += readdirSync(join(dir, country.name)).filter((name) => name.endsWith('.json')).length
  }
  return count
}

function startsWithPlaintextHeader(file: string): boolean {
  const fd = openSync(file, 'r')
  try {
    const head = Buffer.alloc(SQLITE_PLAINTEXT_HEADER.length)
    const read = readSync(fd, head, 0, head.length, 0)
    return read === head.length && head.toString('latin1') === SQLITE_PLAINTEXT_HEADER
  } finally {
    closeSync(fd)
  }
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`The self-test did not finish within ${ms / 1000} s`)), ms)
  })
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer))
}
