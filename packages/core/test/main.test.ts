// Runs the real process entry as a child of the current runtime (Electron-as-Node under `npm test`).
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { randomKey, tempDir } from './helpers.js'

const MAIN = fileURLToPath(new URL('../src/main.ts', import.meta.url))
const PACKAGE_DIR = fileURLToPath(new URL('..', import.meta.url))

function runMain(env: Record<string, string>) {
  const child = spawn(process.execPath, ['--import', 'tsx', MAIN], {
    cwd: PACKAGE_DIR,
    // Never the user's ~/Aide/Import or Downloads folder, and no exchange-rate fetch: tests run offline.
    env: { ...process.env, AIDE_IMPORT_DIR: join(tempDir(), 'Import'), AIDE_DOWNLOADS_DIR: join(tempDir(), 'Downloads'), AIDE_RATES: 'off', ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let output = ''
  child.stdout.on('data', (d: Buffer) => (output += d.toString()))
  child.stderr.on('data', (d: Buffer) => (output += d.toString()))
  const exited = new Promise<number | null>((resolve) => child.on('exit', (code) => resolve(code)))
  const waitFor = async (pattern: RegExp) => {
    while (!pattern.test(output)) {
      if (child.exitCode !== null) throw new Error(`exited early: ${output}`)
      await new Promise((r) => setTimeout(r, 50))
    }
    return pattern.exec(output)
  }
  return { child, exited, waitFor, output: () => output }
}

describe('main entry', () => {
  it('prints AIDE_READY, serves, and exits cleanly on SIGTERM without leaking secrets', async () => {
    const dbKey = randomKey()
    const token = 'test-token-0123456789abcdef'
    const run = runMain({ AIDE_DATA_DIR: tempDir(), AIDE_DB_KEY: dbKey, AIDE_TOKEN: token })
    const match = await run.waitFor(/AIDE_READY port=(\d+)\n/)
    const port = Number(match?.[1])

    const res = await fetch(`http://127.0.0.1:${port}/v1/status`, { headers: { Authorization: `Bearer ${token}` } })
    expect(res.status).toBe(200)

    run.child.kill('SIGTERM')
    const code = await run.exited
    // Windows has no signals: kill() terminates the process outright.
    if (process.platform !== 'win32') expect(code).toBe(0)
    expect(run.output()).not.toContain(dbKey)
    expect(run.output()).not.toContain(token)
  }, 20_000)

  it('reports a wrong key as AIDE_ERROR and exits non-zero', async () => {
    const dataDir = tempDir()
    const first = runMain({ AIDE_DATA_DIR: dataDir, AIDE_DB_KEY: randomKey() })
    await first.waitFor(/AIDE_READY/)
    first.child.kill('SIGTERM')
    await first.exited

    const second = runMain({ AIDE_DATA_DIR: dataDir, AIDE_DB_KEY: randomKey() })
    expect(await second.exited).not.toBe(0)
    expect(second.output()).toContain('AIDE_ERROR code=WRONG_KEY')
  }, 20_000)

  it('reports missing configuration', async () => {
    const run = runMain({ AIDE_DATA_DIR: '' })
    expect(await run.exited).toBe(1)
    expect(run.output()).toContain('AIDE_ERROR code=BAD_CONFIG')
  })
})
