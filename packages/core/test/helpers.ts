import { randomBytes } from 'node:crypto'
import { lstatSync, mkdtempSync, realpathSync, rmdirSync, rmSync, symlinkSync, unlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach } from 'vitest'
import { startCore, type CoreHandle, type CoreOptions } from '../src/index.js'

const cleanups: (() => Promise<void> | void)[] = []

const links: string[] = []

afterEach(async () => {
  // Links first, each removed as a link (rmdir for a junction, unlink otherwise), so no recursive
  // delete below can ever pass through one.
  for (const path of links.splice(0).reverse()) {
    try {
      if (lstatSync(path).isDirectory() && process.platform === 'win32') rmdirSync(path)
      else unlinkSync(path)
    } catch {
      // already gone
    }
  }
  for (const fn of cleanups.splice(0).reverse()) await fn()
})

export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'aide-core-test-'))
  // Retried: on Windows a folder can stay busy for a moment after the last handle on it closed.
  cleanups.push(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))
  return dir
}

/**
 * Makes `path` a link to `target`. A folder link is a junction on Windows, which needs no
 * privilege. A file link on Windows needs Developer Mode or administrator rights: without them
 * this returns false and the caller skips that case (CI runners have the right).
 *
 * The link is removed on its own (never followed) before any folder is deleted: Node's recursive
 * rm on Windows can descend through a junction and delete the target's contents. A link must
 * also only ever point into a temporary folder, never at a real user folder.
 */
export function link(target: string, path: string, kind: 'file' | 'dir'): boolean {
  if (!resolve(target).startsWith(resolve(tmpdir())) && !resolve(target).startsWith(realpathSync.native(tmpdir()))) {
    throw new Error('test links must point into the temporary folder')
  }
  try {
    symlinkSync(target, path, kind === 'dir' ? 'junction' : 'file')
  } catch (e) {
    if (process.platform === 'win32' && (e as NodeJS.ErrnoException).code === 'EPERM') return false
    throw e
  }
  links.push(path)
  return true
}

export function randomKey(): string {
  return randomBytes(32).toString('hex')
}

/**
 * A core on a fresh data folder, with its import folder in a temporary folder too (never the
 * user's ~/Aide/Import), no Downloads folder (never the user's), no exchange-rate fetch and no
 * mail sync unless a test passes its own, and its log silenced.
 */
export async function startTestCore(options: Partial<CoreOptions> = {}): Promise<CoreHandle & { base: string }> {
  const core = await startCore({
    dataDir: options.dataDir ?? tempDir(),
    dbKey: randomKey(),
    importFolder: join(tempDir(), 'Import'),
    downloadsFolder: null,
    fetch: null,
    mail: false,
    log: () => {},
    ...options,
  })
  cleanups.push(() => core.close())
  return { ...core, base: `http://127.0.0.1:${core.port}` }
}

export function authed(token: string, init: RequestInit = {}): RequestInit {
  return { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } }
}
