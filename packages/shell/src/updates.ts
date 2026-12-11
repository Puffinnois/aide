// Wires the updater (updater.ts) to Electron: electron-updater itself, the preload's three update
// methods, the update log, and the conditions under which updates run at all.
import { appendFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { NO_UPDATE, type UpdateStatus } from '@aide/shared'
import { app, ipcMain, type BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { isAppOrigin } from './security.js'
import { startUpdater, type Updater, type UpdaterLike } from './updater.js'

// Also spelled out in preload.cts, which cannot import from here.
const STATUS_CHANNEL = 'aide:update-status'
const CHANGED_CHANNEL = 'aide:update-status-changed'
const INSTALL_CHANNEL = 'aide:install-update'

const LOG_FILE = 'updater.log'
const LOG_MAX_BYTES = 256 * 1024

/**
 * Updates run only in an installed Windows app: never in development (not packaged), never in
 * the packaged self-test (it never reaches this), and not on Linux or macOS until they have a
 * package that can update (§12.1).
 */
export function updatesEnabled(): boolean {
  return app.isPackaged && process.platform === 'win32'
}

/**
 * Appends to `<data folder>/updater.log`, emptied when it passes 256 KiB. Failed checks end here
 * and nowhere else: they are never shown (§12.1). Lines hold versions, URLs and error messages
 * from the update feed, nothing about the user's data.
 */
export function updateLog(dataDir: string): (message: string) => void {
  const file = join(dataDir, LOG_FILE)
  return (message) => {
    const line = `${new Date().toISOString()} ${message}\n`
    try {
      if ((statSync(file, { throwIfNoEntry: false })?.size ?? 0) > LOG_MAX_BYTES) writeFileSync(file, '')
      appendFileSync(file, line)
    } catch {
      // A log that cannot be written must not stop an update.
    }
    if (process.env.AIDE_DEBUG) console.error(`[aide-updater] ${message}`)
  }
}

/** electron-updater's autoUpdater, loaded only when updates are enabled. */
async function loadAutoUpdater(log: (message: string) => void): Promise<UpdaterLike> {
  // A CommonJS package: its exports arrive as the default export.
  const { autoUpdater } = (await import('electron-updater')).default
  autoUpdater.logger = { info: (m: unknown) => log(String(m)), warn: (m: unknown) => log(`warn: ${String(m)}`), error: (m: unknown) => log(`error: ${String(m)}`) }
  // The feed is the one electron-builder wrote into resources/app-update.yml at build time:
  // GitHub for a real build, the local test feed for an update-test build. It is never set here.
  return autoUpdater
}

function fromAppTopFrame(event: IpcMainInvokeEvent): boolean {
  const frame = event.senderFrame
  return frame !== null && frame === event.sender.mainFrame && isAppOrigin(frame.url)
}

interface UpdatesOptions {
  dataDir: string
  window: () => BrowserWindow | null
  /** Stops the core and waits for it; see UpdaterDeps.beforeInstall. */
  stopCore: () => Promise<void>
  /** Each status change, for the tray. */
  onStatus: (status: UpdateStatus) => void
}

/** Starts the updater and answers the preload's update methods from the app's own top frame only. */
export function serveUpdates(options: UpdatesOptions): Updater {
  const log = updateLog(options.dataDir)
  const enabled = updatesEnabled()
  const updater = startUpdater({
    enabled,
    load: () => loadAutoUpdater(log),
    log,
    beforeInstall: options.stopCore,
    // The core is stopped by then, so start again rather than run without it.
    onInstallFailed: () => {
      app.relaunch()
      app.quit()
    },
    onStatus: (status) => {
      options.onStatus(status)
      const window = options.window()
      if (window && !window.isDestroyed() && isAppOrigin(window.webContents.getURL())) {
        window.webContents.send(CHANGED_CHANNEL, status)
      }
    },
  })
  ipcMain.handle(STATUS_CHANNEL, (event) => (fromAppTopFrame(event) ? updater.status() : NO_UPDATE))
  ipcMain.handle(INSTALL_CHANNEL, (event) => (fromAppTopFrame(event) ? updater.installUpdate() : false))
  return updater
}
