// Runs a Node script with Electron's bundled Node (ELECTRON_RUN_AS_NODE=1), so native modules
// load under the same runtime as in the app. Cross-platform replacement for `VAR=1 cmd`.
//
//   node scripts/electron-node.mjs <script.js> [args...]
//   node scripts/electron-node.mjs --bin <package> [args...]   (runs that package's bin)
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
const electron = require('electron') // the binary's path when required from Node

let args = process.argv.slice(2)
if (args[0] === '--bin') {
  const pkgJson = require.resolve(`${args[1]}/package.json`)
  const { bin } = JSON.parse(readFileSync(pkgJson, 'utf8'))
  const binPath = typeof bin === 'string' ? bin : bin[args[1]]
  args = [join(dirname(pkgJson), binPath), ...args.slice(2)]
}

const child = spawn(electron, args, {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
})
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => child.kill(signal))
child.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)))
