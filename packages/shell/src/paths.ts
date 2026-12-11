import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { app } from 'electron'

const require = createRequire(import.meta.url)
const here = dirname(fileURLToPath(import.meta.url))

function packageDir(name: string): string {
  return dirname(require.resolve(`${name}/package.json`))
}

/**
 * A folder electron-builder copies into the app's resources (electron-builder.yml, extraResources),
 * or its place in the repository when running from source.
 */
function resource(name: string, fromSource: () => string): string {
  return app.isPackaged ? join(process.resourcesPath, name) : fromSource()
}

export const paths = {
  // Development and test overrides: another script honouring the core contract, another built interface.
  coreEntry: () => resolve(process.env.AIDE_CORE_ENTRY ?? join(packageDir('@aide/core'), 'dist', 'main.js')),
  // The interface is bundled by Vite, so the packaged app carries its built files, not the package.
  uiDist: () => resolve(process.env.AIDE_UI_DIR ?? resource('ui', () => join(packageDir('@aide/ui'), 'dist'))),
  // The shipped bank profiles (spec §7.3), passed to the core.
  profilesDir: () => resource('profiles', () => join(here, '..', '..', '..', 'profiles')),
  // The statement the packaged self-test imports (self-test.ts).
  selfTestDir: () => resource('self-test', () => join(here, '..', 'self-test')),
  preload: join(here, 'preload.cjs'),
  unlockPreload: join(here, 'unlock-preload.cjs'),
  unlockPage: join(here, 'renderer', 'unlock.html'),
  appIcon: join(here, '..', 'assets', 'icon.png'),
  trayIcon: join(here, '..', 'assets', 'tray.png'),
}
