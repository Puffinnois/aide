import type { AideBridgeInfo } from '@aide/shared'
import { BrowserWindow, ipcMain } from 'electron'
import { paths } from './paths.js'
import { isAppOrigin } from './security.js'
import { loadWindowState, trackWindowState } from './window-state.js'

// Also spelled out in preload.cts, which cannot import from here.
const BRIDGE_CHANNEL = 'aide:bridge'

/** The preload asks for the bridge synchronously; only the app's own top frame gets an answer. */
export function serveBridge(current: () => AideBridgeInfo | null): void {
  ipcMain.on(BRIDGE_CHANNEL, (event) => {
    const frame = event.senderFrame
    const trusted = frame !== null && frame === event.sender.mainFrame && isAppOrigin(frame.url)
    event.returnValue = trusted ? current() : null
  })
}

interface MainWindowOptions {
  dataDir: string
  url: string
  startHidden: boolean
  /** Whether closing should hide the window (to the tray) rather than close it. */
  hideOnClose: () => boolean
}

export function createMainWindow(options: MainWindowOptions): BrowserWindow {
  const state = loadWindowState(options.dataDir)
  const window = new BrowserWindow({
    ...state.bounds,
    minWidth: 720,
    minHeight: 480,
    show: false,
    title: 'Aide',
    icon: paths.appIcon,
    backgroundColor: '#0a0a0b',
    autoHideMenuBar: true,
    webPreferences: {
      preload: paths.preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
    },
  })
  if (state.maximized) window.maximize()
  trackWindowState(window, options.dataDir)

  window.once('ready-to-show', () => {
    if (!options.startHidden) window.show()
  })
  window.on('close', (event) => {
    if (options.hideOnClose()) {
      event.preventDefault()
      window.hide()
    }
  })
  void window.loadURL(options.url)
  return window
}

export function showWindow(window: BrowserWindow): void {
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}
