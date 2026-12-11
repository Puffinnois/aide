import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmdirSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { removeOwnFolder } from '../src/own-folder.js'

const PREFIX = 'aide-own-folder-test-'

// Every folder a test makes, removed afterwards one known entry at a time: no recursive delete here.
const cleanups: (() => void)[] = []
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    try {
      cleanup()
    } catch {
      // Already gone.
    }
  }
})

function outsideFolder(): { dir: string; file: string } {
  const dir = mkdtempSync(join(tmpdir(), 'aide-own-folder-outside-'))
  const file = join(dir, 'keep.txt')
  writeFileSync(file, 'keep')
  cleanups.push(() => rmdirSync(dir), () => unlinkSync(file))
  return { dir, file }
}

function ownFolder(): string {
  const root = mkdtempSync(join(tmpdir(), PREFIX))
  cleanups.push(() => existsSync(root) && rmdirSync(root))
  return root
}

describe('removeOwnFolder', () => {
  it('removes nested files and folders', async () => {
    const root = ownFolder()
    mkdirSync(join(root, 'a', 'b'), { recursive: true })
    writeFileSync(join(root, 'a', 'b', 'file.txt'), 'x')
    writeFileSync(join(root, 'top.txt'), 'x')
    expect(await removeOwnFolder(root, PREFIX)).toBe(true)
    expect(existsSync(root)).toBe(false)
  })

  // On Windows a 'junction' needs no privilege, and is what deleted a real folder once: the test
  // runs on the Windows CI runners. Elsewhere the type is ignored and it is a directory symlink.
  it('removes a directory link without entering it', async () => {
    const outside = outsideFolder()
    const root = ownFolder()
    mkdirSync(join(root, 'nested'))
    symlinkSync(outside.dir, join(root, 'nested', 'link'), 'junction')
    expect(await removeOwnFolder(root, PREFIX)).toBe(true)
    expect(existsSync(root)).toBe(false)
    expect(readFileSync(outside.file, 'utf8')).toBe('keep')
  })

  it.skipIf(process.platform === 'win32')('removes a file link without touching its target', async () => {
    const outside = outsideFolder()
    const root = ownFolder()
    symlinkSync(outside.file, join(root, 'file-link'))
    expect(await removeOwnFolder(root, PREFIX)).toBe(true)
    expect(readFileSync(outside.file, 'utf8')).toBe('keep')
  })

  it('refuses a folder that is itself a link', async () => {
    const outside = outsideFolder()
    const parent = ownFolder()
    const link = join(parent, `${PREFIX}link`)
    symlinkSync(outside.dir, link, 'junction')
    cleanups.push(() => (process.platform === 'win32' ? rmdirSync(link) : unlinkSync(link)))
    expect(await removeOwnFolder(link, PREFIX)).toBe(false)
    expect(readFileSync(outside.file, 'utf8')).toBe('keep')
  })

  it('refuses a folder without the prefix', async () => {
    const outside = outsideFolder()
    expect(await removeOwnFolder(outside.dir, PREFIX)).toBe(false)
    expect(await removeOwnFolder(outside.dir, '')).toBe(false)
    expect(readFileSync(outside.file, 'utf8')).toBe('keep')
  })

  it('treats a folder already gone as removed', async () => {
    const root = ownFolder()
    rmdirSync(root)
    expect(await removeOwnFolder(root, PREFIX)).toBe(true)
  })
})
