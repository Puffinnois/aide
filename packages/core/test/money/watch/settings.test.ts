import { mkdirSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join, sep } from 'node:path'
import { describe, expect, it } from 'vitest'
import { canonicalPath, checkFolder } from '../../../src/money/watch/settings.js'
import { link, tempDir } from '../../helpers.js'

describe('canonicalPath', () => {
  it('gives every spelling of one folder the same path', () => {
    const dir = tempDir()
    mkdirSync(join(dir, 'real'))
    const alias = join(tempDir(), 'alias')
    link(join(dir, 'real'), alias, 'dir')
    const expected = canonicalPath(join(dir, 'real', 'missing', 'deeper'))
    for (const spelling of [
      join(alias, 'missing', 'deeper'),
      `${join(dir, 'real', 'missing', 'deeper')}${sep}`,
      join(dir, 'real', 'x', '..', 'missing', 'deeper'),
    ]) {
      expect(canonicalPath(spelling), spelling).toBe(expected)
    }
    // The temporary folder is itself an alias on macOS (/var -> /private/var) and on Windows CI (a short name).
    expect(canonicalPath(join(tmpdir(), 'x'))).toBe(canonicalPath(join(canonicalPath(tmpdir()), 'x')))
  })

  it('ignores case where the file system does', () => {
    expect(canonicalPath('/Some/Where', 'win32')).toBe(canonicalPath('/some/where', 'win32'))
    expect(canonicalPath('/Some/Where', 'darwin')).toBe(canonicalPath('/SOME/WHERE', 'darwin'))
    expect(canonicalPath('/Some/Where', 'linux')).not.toBe(canonicalPath('/some/where', 'linux'))
  })
})

describe('checkFolder', () => {
  // The home-folder refusal goes through the same canonicalPath; it is not tested with a real
  // link to the home folder, because a test must never link to a real user folder.
  it('refuses an alias of the data folder', () => {
    const dataDir = tempDir()
    const alias = join(tempDir(), 'alias-data')
    link(dataDir, alias, 'dir')
    expect(checkFolder('folder', join(alias, 'inside'), { role: 'import', dataDir, other: null }).ok).toBe(false)
    expect(checkFolder('folder', homedir(), { role: 'import', dataDir, other: null }).ok).toBe(false)
  })
})
