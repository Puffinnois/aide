// Process entry: run standalone, or as an Electron utility process (process.parentPort).
import { CoreError, startCore, type CoreHandle, type CoreOptions } from './index.js'

type ParentMessage = { type: 'shutdown' }
type ChildMessage =
  | { type: 'ready'; port: number; token: string }
  | { type: 'error'; code: string; message: string }

interface ParentPort {
  postMessage(message: ChildMessage): void
  on(event: 'message', listener: (event: { data: unknown }) => void): void
}

const parentPort = (process as NodeJS.Process & { parentPort?: ParentPort }).parentPort

const SECRET_ENV = ['AIDE_DB_KEY', 'AIDE_PASSPHRASE', 'AIDE_TOKEN'] as const

function optionsFromEnv(env: NodeJS.ProcessEnv): CoreOptions {
  const dataDir = env.AIDE_DATA_DIR
  if (!dataDir) throw new CoreError('BAD_CONFIG', 'AIDE_DATA_DIR is required')
  const port = env.AIDE_PORT ? Number(env.AIDE_PORT) : 0
  const devOrigins = env.AIDE_DEV_ORIGINS?.split(',').map((s) => s.trim()).filter(Boolean)
  return {
    dataDir,
    port,
    ...(env.AIDE_DB_KEY !== undefined && { dbKey: env.AIDE_DB_KEY }),
    ...(env.AIDE_PASSPHRASE !== undefined && { passphrase: env.AIDE_PASSPHRASE }),
    ...(env.AIDE_TOKEN !== undefined && { token: env.AIDE_TOKEN }),
    ...(env.AIDE_UI_DIR !== undefined && { uiDir: env.AIDE_UI_DIR }),
    ...(devOrigins !== undefined && { devOrigins }),
    // The default import folder (else ~/Aide/Import) and the shipped profiles (else the repository's).
    ...(env.AIDE_IMPORT_DIR !== undefined && { importFolder: env.AIDE_IMPORT_DIR }),
    ...(env.AIDE_PROFILES_DIR !== undefined && { profilesDir: env.AIDE_PROFILES_DIR }),
    // The shell passes the real Downloads folder (else ~/Downloads).
    ...(env.AIDE_DOWNLOADS_DIR !== undefined && { downloadsFolder: env.AIDE_DOWNLOADS_DIR }),
    // The daily exchange-rate fetch (spec §7.8), unless switched off for a test run.
    fetch: env.AIDE_RATES === 'off' ? null : (url, init) => fetch(url, init),
    // The Outlook sign-in (spec §8.1): only a mailbox added with it makes a request.
    microsoftFetch: (url, init) => fetch(url, init),
  }
}

let handle: CoreHandle | undefined
let shuttingDown = false

async function shutdown(): Promise<void> {
  if (shuttingDown) return
  shuttingDown = true
  try {
    await handle?.close()
    process.exit(0)
  } catch {
    process.exit(1)
  }
}

function fail(err: unknown): never {
  const code = err instanceof CoreError ? err.code : 'START_FAILED'
  // CoreError messages are written to be safe to show; anything else might echo input, so stay generic.
  const message = err instanceof CoreError ? err.message : 'The core failed to start'
  parentPort?.postMessage({ type: 'error', code, message })
  process.stdout.write(`AIDE_ERROR code=${code}\n`)
  process.stderr.write(`${message}\n`)
  process.exit(1)
}

process.on('SIGTERM', () => void shutdown())
process.on('SIGINT', () => void shutdown())
parentPort?.on('message', (event) => {
  const data = event.data as Partial<ParentMessage> | null
  if (data?.type === 'shutdown') void shutdown()
})

try {
  const options = optionsFromEnv(process.env)
  // Keep secrets out of anything this process might spawn later.
  for (const name of SECRET_ENV) delete process.env[name]
  const started = await startCore(options)
  handle = started
  parentPort?.postMessage({ type: 'ready', port: started.port, token: started.token })
  process.stdout.write(`AIDE_READY port=${started.port}\n`)
} catch (err) {
  fail(err)
}
