import { BrowserWindow, ipcMain, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron'
import { paths } from './paths.js'

export const MIN_PASSPHRASE_LENGTH = 8

/** `retry` keeps the window open with a message; anything thrown closes it and rejects. */
export type UnlockAttempt<T> = { ok: true; value: T } | { ok: false; retry: string }

/**
 * Shows the passphrase window until `attempt` accepts a passphrase.
 * Resolves with `null` if the user closes the window.
 */
export function promptForPassphrase<T>(
  firstRun: boolean,
  attempt: (passphrase: string) => Promise<UnlockAttempt<T>>,
): Promise<T | null> {
  const window = new BrowserWindow({
    width: 420,
    height: firstRun ? 400 : 300,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    title: 'Unlock Aide',
    icon: paths.appIcon,
    backgroundColor: '#0a0a0b',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: paths.unlockPreload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  })

  return new Promise<T | null>((resolve, reject) => {
    let done = false
    const fromThisWindow = (event: IpcMainEvent | IpcMainInvokeEvent) => event.sender === window.webContents

    const onMode = (event: IpcMainEvent) => {
      event.returnValue = fromThisWindow(event) ? (firstRun ? 'create' : 'enter') : null
    }
    const onSubmit = async (event: IpcMainInvokeEvent, passphrase: unknown): Promise<string | null> => {
      if (!fromThisWindow(event) || typeof passphrase !== 'string') return 'Invalid request.'
      if (firstRun && passphrase.length < MIN_PASSPHRASE_LENGTH) {
        return `Use at least ${MIN_PASSPHRASE_LENGTH} characters.`
      }
      try {
        const result = await attempt(passphrase)
        if (!result.ok) return result.retry
        finish(() => resolve(result.value))
        return null
      } catch (error) {
        finish(() => reject(error))
        return null
      }
    }
    const finish = (settle: () => void) => {
      if (done) return
      done = true
      ipcMain.removeListener('aide:unlock-mode', onMode)
      ipcMain.removeHandler('aide:unlock-submit')
      if (!window.isDestroyed()) window.destroy()
      settle()
    }

    ipcMain.on('aide:unlock-mode', onMode)
    ipcMain.handle('aide:unlock-submit', onSubmit)
    window.on('closed', () => finish(() => resolve(null)))
    window.once('ready-to-show', () => window.show())
    void window.loadFile(paths.unlockPage)
  })
}
