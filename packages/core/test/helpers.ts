import { randomBytes } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach } from 'vitest'
import { startCore, type CoreHandle, type CoreOptions } from '../src/index.js'

const cleanups: (() => Promise<void> | void)[] = []

afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn()
})

export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'aide-core-test-'))
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

export function randomKey(): string {
  return randomBytes(32).toString('hex')
}

/**
 * A core on a fresh data folder, with its import folder in a temporary folder too (never the
 * user's ~/Aide/Import) and its log silenced.
 */
export async function startTestCore(options: Partial<CoreOptions> = {}): Promise<CoreHandle & { base: string }> {
  const core = await startCore({
    dataDir: options.dataDir ?? tempDir(),
    dbKey: randomKey(),
    importFolder: join(tempDir(), 'Import'),
    log: () => {},
    ...options,
  })
  cleanups.push(() => core.close())
  return { ...core, base: `http://127.0.0.1:${core.port}` }
}

export function authed(token: string, init: RequestInit = {}): RequestInit {
  return { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } }
}
