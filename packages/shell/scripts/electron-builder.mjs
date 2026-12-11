// Runs electron-builder with the Electron version that is installed. npm hoists electron to the
// workspace root, where electron-builder does not look, and the version in package.json is a
// range it refuses; passing the installed version keeps electron-builder.yml free of a second
// copy of it.
//
//   node scripts/electron-builder.mjs [electron-builder arguments...]
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
const electronVersion = require('electron/package.json').version

const pkgJson = require.resolve('electron-builder/package.json')
const { bin } = JSON.parse(readFileSync(pkgJson, 'utf8'))
const cli = join(dirname(pkgJson), bin['electron-builder'])

const child = spawn(process.execPath, [cli, ...process.argv.slice(2), `-c.electronVersion=${electronVersion}`], {
  stdio: 'inherit',
})
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
