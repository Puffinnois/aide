// `npm run dev`: builds shared, core and shell, starts the Vite dev server for the interface,
// then runs Electron against it. Data lives in <repo>/.aide-dev unless AIDE_DATA_DIR is set.
// Interface edits hot-reload; after changing core or shell code, restart this command.
import { spawn, spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const shellDir = join(dirname(fileURLToPath(import.meta.url)), '..')
const repoDir = join(shellDir, '..', '..')
const uiDir = dirname(require.resolve('@aide/ui/package.json'))

function build(workspace) {
  const result = spawnSync('npm', ['run', 'build', '-w', workspace], {
    cwd: repoDir,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  })
  if (result.status !== 0) process.exit(result.status ?? 1)
}

function portIsFree(port) {
  return new Promise((resolve) => {
    const server = createServer()
    server.once('error', () => resolve(false))
    server.listen(port, 'localhost', () => server.close(() => resolve(true)))
  })
}

async function freePort(from) {
  for (let port = from; port < from + 50; port++) if (await portIsFree(port)) return port
  throw new Error(`No free port from ${from}`)
}

async function waitFor(url, child) {
  for (let i = 0; i < 300; i++) {
    if (child.exitCode !== null) throw new Error('The Vite dev server exited.')
    try {
      if ((await fetch(url)).ok) return
    } catch {
      // Not listening yet.
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`${url} did not respond`)
}

for (const workspace of ['@aide/shared', '@aide/core', '@aide/shell']) build(workspace)

const port = await freePort(Number(process.env.AIDE_DEV_PORT ?? 5173))
const url = `http://localhost:${port}`
const vitePackage = require.resolve('vite/package.json', { paths: [uiDir] })
const viteBin = join(dirname(vitePackage), require(vitePackage).bin.vite)
const vite = spawn(process.execPath, [viteBin, '--port', String(port), '--strictPort'], {
  cwd: uiDir,
  stdio: 'inherit',
})
const stopVite = () => vite.exitCode === null && vite.kill()
process.on('exit', stopVite)
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => process.exit(130))

await waitFor(url, vite)
const electronApp = spawn(require('electron'), [shellDir, ...process.argv.slice(2)], {
  cwd: shellDir,
  stdio: 'inherit',
  env: { ...process.env, AIDE_DEV_SERVER_URL: url, AIDE_DATA_DIR: process.env.AIDE_DATA_DIR ?? join(repoDir, '.aide-dev') },
})
electronApp.on('exit', (code) => process.exit(code ?? 0))
