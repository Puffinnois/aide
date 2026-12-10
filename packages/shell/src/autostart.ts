import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { app } from 'electron'

/** Passed by the login item so the app starts in the tray instead of opening its window. */
export const HIDDEN_ARG = '--hidden'

function linuxEntryPath(): string {
  const configHome = process.env.XDG_CONFIG_HOME || join(homedir(), '.config')
  return join(configHome, 'autostart', 'aide.desktop')
}

/** The command that relaunches this app: the AppImage, the packaged binary, or Electron plus the app path. */
function launchCommand(): string[] {
  if (process.env.APPIMAGE) return [process.env.APPIMAGE]
  return app.isPackaged ? [process.execPath] : [process.execPath, app.getAppPath()]
}

// Desktop Entry spec: arguments with reserved characters are double-quoted, with ", `, $ and \ escaped.
function quoteExecArg(arg: string): string {
  return /^[\w/.,:=+-]+$/.test(arg) ? arg : `"${arg.replace(/(["`$\\])/g, '\\$1')}"`
}

export function isAutostartEnabled(): boolean {
  if (process.platform === 'linux') return existsSync(linuxEntryPath())
  return app.getLoginItemSettings({ args: [HIDDEN_ARG] }).openAtLogin
}

export function setAutostart(enabled: boolean): void {
  if (process.platform !== 'linux') {
    app.setLoginItemSettings({ openAtLogin: enabled, args: [HIDDEN_ARG] })
    return
  }
  const file = linuxEntryPath()
  if (!enabled) {
    rmSync(file, { force: true })
    return
  }
  const exec = [...launchCommand(), HIDDEN_ARG].map(quoteExecArg).join(' ')
  mkdirSync(join(file, '..'), { recursive: true })
  writeFileSync(
    file,
    ['[Desktop Entry]', 'Type=Application', 'Name=Aide', 'Comment=Personal secretary', `Exec=${exec}`, 'Terminal=false', 'X-GNOME-Autostart-enabled=true', ''].join('\n'),
  )
}

/** Whether this launch came from the login item. */
export function launchedAtLogin(): boolean {
  if (process.argv.includes(HIDDEN_ARG)) return true
  return process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin
}
