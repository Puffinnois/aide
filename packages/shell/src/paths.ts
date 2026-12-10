import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const here = dirname(fileURLToPath(import.meta.url))

function packageDir(name: string): string {
  return dirname(require.resolve(`${name}/package.json`))
}

export const paths = {
  // Development and test overrides: another script honouring the core contract, another built interface.
  coreEntry: () => resolve(process.env.AIDE_CORE_ENTRY ?? join(packageDir('@aide/core'), 'dist', 'main.js')),
  uiDist: () => resolve(process.env.AIDE_UI_DIR ?? join(packageDir('@aide/ui'), 'dist')),
  preload: join(here, 'preload.cjs'),
  unlockPreload: join(here, 'unlock-preload.cjs'),
  unlockPage: join(here, 'renderer', 'unlock.html'),
  appIcon: join(here, '..', 'assets', 'icon.png'),
  trayIcon: join(here, '..', 'assets', 'tray.png'),
}
