import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { release } from 'node:os'
import { join, resolve } from 'node:path'
import type { AideBridgeInfo } from '@aide/shared'
import { app, dialog, type BrowserWindow } from 'electron'
import { isAutostartEnabled, launchedAtLogin, setAutostart } from './autostart.js'
import { CoreProcess, CoreStartError, inheritedEnv, type CoreEndpoint } from './core-process.js'
import { serveOpenImportFolder } from './import-folder.js'
import { planSecret, rememberPassphraseMode } from './key-store.js'
import { serveOpenMailSignIn } from './mail-sign-in.js'
import { createMainWindow, serveBridge, showWindow } from './main-window.js'
import { paths } from './paths.js'
import { storePort, storedPort } from './port-store.js'
import { installSecurity, setAppOrigin } from './security.js'
import { prepareSelfTest, runSelfTest, selfTestRequest } from './self-test.js'
import { createTray, type AppTray } from './tray.js'
import { promptForPassphrase } from './unlock-window.js'
import type { Updater } from './updater.js'
import { serveUpdates } from './updates.js'

/** The core's error code for a key or passphrase that does not open the database. */
const WRONG_KEY = 'WRONG_KEY'
const LISTEN_FAILED = 'LISTEN_FAILED'
/**
 * How long "Update and restart" waits for the core to stop before killing it: longer than a quit
 * (CoreProcess's default), so a large statement being imported can finish. The interface shows
 * "Closing the importer and the database, then restarting…" meanwhile.
 */
const UPDATE_STOP_TIMEOUT_MS = 30_000

const devServerUrl = process.env.AIDE_DEV_SERVER_URL
const envPassphrase = process.env.AIDE_PASSPHRASE
delete process.env.AIDE_PASSPHRASE

// The packaged self-test (self-test.ts) runs headless in a temporary folder: no window, no tray,
// no login item, and none of the user's data.
const selfTest = selfTestRequest(process.argv)
const selfTestRoot = selfTest ? prepareSelfTest() : null

// WSLg's Wayland compositor does not show Electron windows; its X server does.
const onWsl = process.platform === 'linux' && /microsoft/i.test(release())
if (!selfTest && onWsl && !app.commandLine.hasSwitch('ozone-platform')) app.commandLine.appendSwitch('ozone-platform', 'x11')

if (!selfTest && process.env.AIDE_DATA_DIR) app.setPath('userData', resolve(process.env.AIDE_DATA_DIR))

// Windows files notifications and the taskbar entry under an app user model id, which must be the
// one the installer's shortcuts carry (electron-builder.yml: appId, repeated in the packed
// package.json). Unset when running from source, where there is no shortcut.
if (!selfTest && process.platform === 'win32' && app.isPackaged) {
  const id = packedAppUserModelId()
  if (id) app.setAppUserModelId(id)
}

let mainWindow: BrowserWindow | null = null
let core: CoreProcess | null = null
let endpoint: CoreEndpoint | null = null
let tray: AppTray | null = null
let updater: Updater | null = null
let quitting = false

const debug = process.env.AIDE_DEBUG ? (message: string) => console.error(`[aide-shell] ${message}`) : () => {}

if (selfTest && selfTestRoot) {
  // Not the single-instance lock: the self-test may run beside an open Aide, and touches none of its files.
  app
    .whenReady()
    .then(() => runSelfTest(selfTestRoot, selfTest.out))
    .catch(() => 1)
    .then((code) => app.exit(code))
} else if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (mainWindow) showWindow(mainWindow)
  })
  app.on('activate', () => {
    if (mainWindow) showWindow(mainWindow)
  })
  // During start-up there are moments with no window at all; only the main window closing means quit.
  app.on('window-all-closed', () => {
    debug(`window-all-closed (main window created: ${mainWindow !== null})`)
    if (mainWindow) app.quit()
  })
  app.on('will-quit', () => debug('will-quit'))
  app.on('quit', () => debug('quit'))
  app.on('before-quit', (event) => {
    quitting = true
    updater?.dispose()
    debug(`before-quit (core running: ${core !== null})`)
    if (!core) return
    event.preventDefault()
    void stopCore().finally(() => {
      debug('core stopped, quitting')
      app.quit()
    })
  })
  app.whenReady().then(start).catch(fail)
}

/**
 * Stops the core and waits until it has exited: the watcher finishes the file it is importing,
 * then the database closes. Once it is called the core is no longer this process's, so a quit
 * that follows does not stop it twice.
 */
async function stopCore(timeoutMs?: number): Promise<void> {
  const stopping = core
  core = null
  if (stopping) await stopping.stop(timeoutMs)
}

function packedAppUserModelId(): string | null {
  try {
    const meta = JSON.parse(readFileSync(join(app.getAppPath(), 'package.json'), 'utf8')) as { appUserModelId?: unknown }
    return typeof meta.appUserModelId === 'string' && meta.appUserModelId !== '' ? meta.appUserModelId : null
  } catch {
    return null
  }
}

function fail(error: unknown, title = 'Aide could not start'): void {
  const message = error instanceof Error ? error.message : String(error)
  dialog.showErrorBox(title, message)
  app.quit()
}

function appUrl(port: number): string {
  return devServerUrl ?? `http://127.0.0.1:${port}/`
}

function coreEnv(dataDir: string, token: string, secret: Record<string, string>): Record<string, string> {
  const env = inheritedEnv()
  Object.assign(env, secret, {
    AIDE_DATA_DIR: dataDir,
    AIDE_TOKEN: token,
    AIDE_PORT: String(storedPort(dataDir)),
    AIDE_PROFILES_DIR: paths.profilesDir(),
  })
  // The default import folder: ~/<product name>/Import, so ~/Aide/Import for Aide, and a folder of
  // their own for the update-test builds, which must never import (and move) a real install's
  // files. Tests point it at a temporary folder.
  env.AIDE_IMPORT_DIR = process.env.AIDE_IMPORT_DIR || join(app.getPath('home'), app.getName(), 'Import')
  // What "Also watch Downloads" offers. Set deliberately: the filter above drops AIDE_ variables.
  env.AIDE_DOWNLOADS_DIR = process.env.AIDE_DOWNLOADS_DIR ?? app.getPath('downloads')
  if (devServerUrl) env.AIDE_DEV_ORIGINS = new URL(devServerUrl).origin
  else env.AIDE_UI_DIR = paths.uiDist()
  return env
}

function checkBuilt(): void {
  if (!existsSync(paths.coreEntry())) {
    throw new Error(`The core service is not built (${paths.coreEntry()}). Run "npm run build" first.`)
  }
  if (!devServerUrl && !existsSync(join(paths.uiDist(), 'index.html'))) {
    throw new Error(`The interface is not built (${paths.uiDist()}). Run "npm run build" first.`)
  }
}

async function launchCore(env: Record<string, string>, token: string): Promise<CoreEndpoint> {
  let candidate = new CoreProcess(paths.coreEntry(), env, token)
  let ready: CoreEndpoint
  try {
    ready = await candidate.start()
  } catch (error) {
    // The remembered port is taken by something else: let the core pick another.
    if (!(error instanceof CoreStartError) || error.code !== LISTEN_FAILED || env.AIDE_PORT === '0') throw error
    candidate = new CoreProcess(paths.coreEntry(), { ...env, AIDE_PORT: '0' }, token)
    ready = await candidate.start()
  }
  candidate.on('status', (status) => tray?.setStatus(status))
  tray?.setStatus(candidate.status)
  storePort(env.AIDE_DATA_DIR, ready.port)
  core = candidate
  candidate.on('restarted', (next) => {
    endpoint = next
    if (!mainWindow) return
    setAppOrigin(new URL(appUrl(next.port)).origin, !devServerUrl)
    void mainWindow.loadURL(appUrl(next.port))
  })
  candidate.on('failed', (error) => fail(error, 'Aide stopped'))
  return ready
}

async function unlock(dataDir: string, token: string): Promise<CoreEndpoint | null> {
  const plan = planSecret(dataDir, envPassphrase !== undefined)
  if (plan.kind === 'key') return launchCore(coreEnv(dataDir, token, { AIDE_DB_KEY: plan.hexKey }), token)

  const withPassphrase = (passphrase: string) =>
    launchCore(coreEnv(dataDir, token, { AIDE_PASSPHRASE: passphrase }), token)
  const ready =
    envPassphrase !== undefined
      ? await withPassphrase(envPassphrase)
      : await promptForPassphrase(plan.firstRun, async (passphrase) => {
          try {
            return { ok: true, value: await withPassphrase(passphrase) }
          } catch (error) {
            if (error instanceof CoreStartError && error.code === WRONG_KEY) {
              return { ok: false, retry: 'That passphrase does not open your data.' }
            }
            throw error
          }
        })
  if (ready) rememberPassphraseMode(dataDir)
  return ready
}

async function start(): Promise<void> {
  checkBuilt()
  installSecurity()
  const dataDir = app.getPath('userData')
  const token = randomBytes(32).toString('hex')

  serveBridge((): AideBridgeInfo | null =>
    endpoint && {
      apiBase: `http://127.0.0.1:${endpoint.port}`,
      token: endpoint.token,
      platform: process.platform,
      appVersion: app.getVersion(),
    },
  )
  const coreAddress = () => endpoint && { apiBase: `http://127.0.0.1:${endpoint.port}`, token: endpoint.token }
  serveOpenImportFolder(coreAddress)
  serveOpenMailSignIn(coreAddress)

  // At launch, then on a timer; only in an installed Windows app (updates.ts).
  const updates = serveUpdates({
    dataDir,
    window: () => mainWindow,
    stopCore: async () => {
      // The installer closes the app: windows close instead of hiding to the tray.
      quitting = true
      await stopCore(UPDATE_STOP_TIMEOUT_MS)
    },
    onStatus: (status) => tray?.setUpdate(status),
  })
  updater = updates

  const open = () => {
    if (mainWindow) showWindow(mainWindow)
  }
  tray = await createTray({
    open,
    quit: () => app.quit(),
    isAutostartEnabled,
    setAutostart,
    installUpdate: () => void updates.installUpdate(),
    update: updates.status(),
  })

  endpoint = await unlock(dataDir, token)
  if (!endpoint) {
    app.quit()
    return
  }

  const url = appUrl(endpoint.port)
  setAppOrigin(new URL(url).origin, !devServerUrl)
  mainWindow = createMainWindow({
    dataDir,
    url,
    startHidden: tray !== null && launchedAtLogin(),
    hideOnClose: () => !quitting && tray !== null,
  })
}
