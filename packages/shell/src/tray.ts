import { execFile } from 'node:child_process'
import { Menu, nativeImage, Tray } from 'electron'
import type { CoreStatus } from './core-process.js'
import { paths } from './paths.js'

const STATUS_LABEL: Record<CoreStatus, string> = {
  starting: 'Starting…',
  running: 'Running',
  restarting: 'Restarting…',
  stopped: 'Stopped',
  failed: 'Stopped after an error',
}

/**
 * Electron draws Linux tray icons through the StatusNotifierItem protocol, and creating one "succeeds"
 * even when no panel shows it (plain GNOME, WSLg). Ask D-Bus whether a watcher is running.
 */
function linuxTrayHostRunning(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      'dbus-send',
      ['--session', '--print-reply', '--dest=org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus.NameHasOwner', 'string:org.kde.StatusNotifierWatcher'],
      { timeout: 2_000 },
      (error, stdout) => resolve(!error && /boolean true/.test(stdout)),
    )
  })
}

interface TrayActions {
  open: () => void
  quit: () => void
  isAutostartEnabled: () => boolean
  setAutostart: (enabled: boolean) => void
}

export interface AppTray {
  setStatus(status: CoreStatus): void
}

/** Creates the tray icon, or returns null when this desktop cannot show one. */
export async function createTray(actions: TrayActions): Promise<AppTray | null> {
  if (process.platform === 'linux' && !(await linuxTrayHostRunning())) return null
  let tray: Tray
  try {
    tray = new Tray(nativeImage.createFromPath(paths.trayIcon))
  } catch {
    return null
  }
  tray.setToolTip('Aide')
  tray.on('click', actions.open)

  let status: CoreStatus = 'starting'
  // Rebuilt on every change: Linux tray menus do not pick up changes made to an existing menu.
  const render = () => {
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open Aide', click: actions.open },
        { label: `Status: ${STATUS_LABEL[status]}`, enabled: false },
        { type: 'separator' },
        {
          label: 'Start at login',
          type: 'checkbox',
          checked: actions.isAutostartEnabled(),
          click: (item) => {
            actions.setAutostart(item.checked)
            render()
          },
        },
        { type: 'separator' },
        { label: 'Quit Aide', click: actions.quit },
      ]),
    )
  }
  render()
  return {
    setStatus(next) {
      status = next
      render()
    },
  }
}
