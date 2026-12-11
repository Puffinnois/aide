// In-app updates (spec §12.1). electron-updater finds a newer published release of
// Puffinnois/aide on GitHub (the publish block of electron-builder.yml, written into the packaged
// app's resources/app-update.yml at build time), downloads its installer in the background and
// checks it against the sha512 in that release's latest.yml. The interface is told only once the
// update is downloaded and checked; nothing installs until the user chooses "Update and restart",
// never on quit and never on its own. A failed check or download is logged and tried again later,
// and never shown.
//
// This module holds the state machine and the timers, and imports nothing from Electron, so it is
// tested with a fake updater (test/updater.test.ts). updates.ts wires it to Electron.
import { NO_UPDATE, type UpdateStatus } from '@aide/shared'

/** Checks while all is well: at launch, then every four hours. */
export const CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000
/** The first retry after a failure; each further failure in a row doubles it, up to the interval. */
export const FIRST_RETRY_MS = 30 * 60 * 1000

/** What the shell knows. The interface sees only `ready` and `installing` (publicStatus). */
export type UpdaterState =
  | { state: 'idle' }
  | { state: 'checking' }
  | { state: 'downloading'; version: string }
  | { state: 'ready'; version: string }
  | { state: 'installing'; version: string }
  | { state: 'error'; message: string }

interface VersionInfo {
  version: string
}

/** The slice of electron-updater's `autoUpdater` used here; a fake in tests. */
export interface UpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  checkForUpdates(): Promise<unknown>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
  on(event: 'error', listener: (error: Error) => void): unknown
  on(event: 'update-available', listener: (info: VersionInfo) => void): unknown
  on(event: 'update-not-available', listener: (info: VersionInfo) => void): unknown
  on(event: 'update-downloaded', listener: (info: VersionInfo) => void): unknown
}

export interface UpdaterDeps {
  /**
   * False in development, in the packaged self-test and on platforms without an installer yet:
   * then nothing is loaded, nothing is checked and installUpdate refuses.
   */
  enabled: boolean
  /** Loads electron-updater's autoUpdater; called once, and only when enabled. */
  load: () => Promise<UpdaterLike>
  /** Every change of what the interface may show. */
  onStatus: (status: UpdateStatus) => void
  /**
   * Runs before the installer starts and is awaited: the shell stops the core here, so the
   * watcher finishes the file it is importing and the database closes before the installer
   * closes the app.
   */
  beforeInstall: () => Promise<void>
  /** The installer failed to start after beforeInstall ran: the core is stopped, so start again. */
  onInstallFailed: () => void
  log: (message: string) => void
  checkIntervalMs?: number
  firstRetryMs?: number
}

export interface Updater {
  state(): UpdaterState
  status(): UpdateStatus
  /** "Update and restart". False, and nothing happens, unless an update is ready. */
  installUpdate(): Promise<boolean>
  /** Stops the timers (the app is quitting). */
  dispose(): void
}

/** The interface's view of a state: a check, a download or a failure shows nothing. */
export function publicStatus(state: UpdaterState): UpdateStatus {
  if (state.state === 'ready' || state.state === 'installing') return { state: state.state, version: state.version }
  return NO_UPDATE
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function startUpdater(deps: UpdaterDeps): Updater {
  let state: UpdaterState = { state: 'idle' }
  if (!deps.enabled) {
    return { state: () => state, status: () => NO_UPDATE, installUpdate: async () => false, dispose: () => {} }
  }
  const interval = deps.checkIntervalMs ?? CHECK_INTERVAL_MS
  const firstRetry = deps.firstRetryMs ?? FIRST_RETRY_MS
  let updater: UpdaterLike | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let failures = 0
  let disposed = false

  const set = (next: UpdaterState) => {
    const before = JSON.stringify(publicStatus(state))
    state = next
    if (JSON.stringify(publicStatus(next)) !== before) deps.onStatus(publicStatus(next))
  }

  const schedule = (ms: number) => {
    if (disposed) return
    if (timer) clearTimeout(timer)
    timer = setTimeout(check, ms)
    // Never what keeps the process alive.
    timer.unref?.()
  }

  const failed = (error: unknown) => {
    // Called by both the 'error' event and a rejected check: count the attempt once.
    if (state.state === 'error') return
    failures += 1
    const retry = Math.min(firstRetry * 2 ** (failures - 1), interval)
    deps.log(`update check failed (${failures} in a row), next try in ${Math.round(retry / 60_000)} min: ${messageOf(error)}`)
    set({ state: 'error', message: messageOf(error) })
    schedule(retry)
  }

  function check(): void {
    timer = null
    if (!updater || disposed) return
    // Busy, or done until the user restarts.
    if (state.state === 'checking' || state.state === 'downloading' || state.state === 'ready' || state.state === 'installing') return
    set({ state: 'checking' })
    // The next regular check; a failure replaces it with a sooner retry.
    schedule(interval)
    updater.checkForUpdates().then(
      (result) => {
        // null: electron-updater is inactive (no app-update.yml, not packaged). Nothing to wait for.
        if (result === null && state.state === 'checking') set({ state: 'idle' })
        // A failed download is reported through 'error' as well; the promise must not go unhandled.
        const download = result !== null && typeof result === 'object' && 'downloadPromise' in result ? result.downloadPromise : null
        if (download instanceof Promise) download.catch(() => {})
      },
      (error: unknown) => {
        if (state.state === 'checking' || state.state === 'downloading') failed(error)
      },
    )
  }

  const attach = (u: UpdaterLike) => {
    // The download runs in the background so the update is ready when the user asks for it.
    // Installing on quit stays off: it would run the installer without the user choosing it.
    u.autoDownload = true
    u.autoInstallOnAppQuit = false
    u.on('update-available', (info) => {
      failures = 0
      if (state.state === 'checking') set({ state: 'downloading', version: info.version })
    })
    u.on('update-not-available', () => {
      failures = 0
      if (state.state === 'checking') set({ state: 'idle' })
    })
    // electron-updater emits this only after the download's sha512 matched latest.yml.
    u.on('update-downloaded', (info) => {
      failures = 0
      if (state.state === 'installing') return
      set({ state: 'ready', version: info.version })
    })
    u.on('error', (error) => {
      if (state.state === 'installing') {
        // The core is already stopped, so the app cannot carry on as it was.
        deps.log(`the installer did not start: ${messageOf(error)}`)
        deps.onInstallFailed()
        return
      }
      // A downloaded update stays ready: a later failure does not take the button away.
      if (state.state === 'ready') {
        deps.log(`updater error while an update is ready: ${messageOf(error)}`)
        return
      }
      failed(error)
    })
  }

  deps.load().then(
    (u) => {
      if (disposed) return
      updater = u
      attach(u)
      check()
    },
    (error: unknown) => deps.log(`the updater could not be loaded: ${messageOf(error)}`),
  )

  return {
    state: () => state,
    status: () => publicStatus(state),
    async installUpdate() {
      if (state.state !== 'ready' || !updater) return false
      const u = updater
      set({ state: 'installing', version: state.version })
      if (timer) clearTimeout(timer)
      timer = null
      try {
        await deps.beforeInstall()
      } catch (error) {
        deps.log(`stopping before the update failed: ${messageOf(error)}`)
      }
      // Silent, then the app starts again. A failure to start the installer arrives as 'error'.
      u.quitAndInstall(true, true)
      return true
    },
    dispose() {
      disposed = true
      if (timer) clearTimeout(timer)
      timer = null
    },
  }
}
