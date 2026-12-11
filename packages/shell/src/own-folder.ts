// Removing a temporary folder this app made, safely. A recursive delete that follows a link (a
// Windows junction especially) deletes whatever the link points at; this never does.
import { lstatSync, readdirSync, realpathSync, rmdirSync, unlinkSync } from 'node:fs'
import { basename, isAbsolute, join, relative, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const RETRIES = 20
const RETRY_DELAY_MS = 100

/**
 * Removes `root`, a folder this app created whose name starts with `prefix`, and nothing outside
 * it. Each entry is looked at with lstat: a link (a Windows junction included) is removed as a
 * link, never entered, and a directory is entered only if it really lies inside the folder. Busy
 * entries (Chromium may still be closing files in its profile) are retried for a moment.
 * True when the folder is gone.
 */
export async function removeOwnFolder(root: string, prefix: string): Promise<boolean> {
  if (prefix === '' || !basename(root).startsWith(prefix)) return false
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    try {
      const stat = lstatSync(root)
      if (stat.isSymbolicLink() || !stat.isDirectory()) return false
      removeContents(root, realpathSync(root))
      rmdirSync(root)
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return true
      await delay(RETRY_DELAY_MS)
    }
  }
  return false
}

function removeContents(dir: string, realRoot: string): void {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    const stat = lstatSync(path)
    if (stat.isSymbolicLink()) {
      removeLink(path)
    } else if (stat.isDirectory()) {
      // A reparse point that lstat does not report as a link still resolves elsewhere: remove it
      // as a link instead of entering it (rmdir refuses if it is a real, non-empty directory).
      if (!isInside(realpathSync(path), realRoot)) {
        removeLink(path)
        continue
      }
      removeContents(path, realRoot)
      rmdirSync(path)
    } else {
      unlinkSync(path)
    }
  }
}

/** unlink removes a file link and, through libuv, a Windows directory link or junction; rmdir is the fallback. */
function removeLink(path: string): void {
  try {
    unlinkSync(path)
  } catch {
    rmdirSync(path)
  }
}

function isInside(path: string, root: string): boolean {
  const rel = relative(root, path)
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)
}
