import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { rename } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { FileChangedError, hasStatementExtension, isIgnoredName, moveIntoSubfolder, readRegularFile, writeReason } from '../../../src/money/watch/files.js'
import { looksLikeStatement } from '../../../src/money/watch/detect.js'
import { link, tempDir } from '../../helpers.js'
import { sixMonthsOfx } from '../api/helpers.js'
import { caCsv, unknownCsv } from '../import/helpers.js'
import { loadShippedProfiles, repositoryProfilesDir, syncShippedProfiles } from '../../../src/money/profiles/index.js'
import { moneyStores, T0 } from '../helpers.js'

describe('names', () => {
  it.each(['.DS_Store', '.hidden.ofx', 'releve.ofx.crdownload', 'releve.ofx.part', 'x.tmp', '~$classeur.xlsx', 'releve.ofx~', 'Thumbs.db', 'desktop.ini'])(
    'ignores %s',
    (name) => expect(isIgnoredName(name)).toBe(true),
  )

  it.each(['releve.ofx', 'Export Janvier.csv', 'compte.QIF', 'camt.xml'])('takes %s', (name) => expect(isIgnoredName(name)).toBe(false))

  it('knows statement extensions, case ignored', () => {
    expect(['a.OFX', 'b.qfx', 'c.qif', 'd.xml', 'e.csv', 'f.txt', 'g.qbo'].every(hasStatementExtension)).toBe(true)
    expect(['a.pdf', 'b.jpg', 'c', 'd.xlsx'].some(hasStatementExtension)).toBe(false)
  })
})

describe('moveIntoSubfolder', () => {
  it('adds a suffix rather than overwrite, keeping the extension', async () => {
    const dir = tempDir()
    for (let i = 0; i < 3; i++) {
      writeFileSync(join(dir, 'releve.ofx'), `copy ${i}`)
      await moveIntoSubfolder(dir, 'releve.ofx', 'Imported')
    }
    writeFileSync(join(dir, 'noext'), 'x')
    await moveIntoSubfolder(dir, 'noext', 'Imported')
    writeFileSync(join(dir, 'noext'), 'y')
    await moveIntoSubfolder(dir, 'noext', 'Imported')
    expect(readdirSync(join(dir, 'Imported')).sort()).toEqual(['noext', 'noext (2)', 'releve (2).ofx', 'releve (3).ofx', 'releve.ofx'])
    expect(readFileSync(join(dir, 'Imported', 'releve.ofx'), 'utf8')).toBe('copy 0')
    expect(readFileSync(join(dir, 'Imported', 'releve (3).ofx'), 'utf8')).toBe('copy 2')
  })

  it('copies then removes the original when the rename crosses devices (EXDEV)', async () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'a.ofx'), 'content')
    const exdev = async () => {
      throw Object.assign(new Error('cross-device'), { code: 'EXDEV' })
    }
    const moved = await moveIntoSubfolder(dir, 'a.ofx', 'Imported', { fs: { rename: exdev } })
    expect(moved).toBe('a.ofx')
    expect(readdirSync(dir)).toEqual(['Imported'])
    expect(readFileSync(join(dir, 'Imported', 'a.ofx'), 'utf8')).toBe('content')
  })

  it('retries a file another program holds, then gives up after the last attempt', async () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'a.ofx'), 'x')
    let calls = 0
    const busyTwice: typeof rename = async (from, to) => {
      if (++calls <= 2) throw Object.assign(new Error('busy'), { code: 'EBUSY' })
      return rename(from, to)
    }
    expect(await moveIntoSubfolder(dir, 'a.ofx', 'Imported', { delayMs: 1, fs: { rename: busyTwice } })).toBe('a.ofx')
    expect(calls).toBe(3)

    writeFileSync(join(dir, 'b.ofx'), 'x')
    let tries = 0
    const alwaysBusy = async () => {
      tries++
      throw Object.assign(new Error('in use'), { code: 'EPERM' })
    }
    await expect(moveIntoSubfolder(dir, 'b.ofx', 'Imported', { delayMs: 1, attempts: 3, fs: { rename: alwaysBusy } })).rejects.toMatchObject({ code: 'EPERM' })
    expect(tries).toBe(3)
    expect(readdirSync(dir).sort()).toEqual(['Imported', 'b.ofx'])
  })

  it('writes the reason before moving the file, and takes it back if the move fails', async () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'a.ofx'), 'x')
    let reasonAtRename = false
    const watching: typeof rename = async (from, to) => {
      reasonAtRename = existsSync(join(dir, 'Failed', 'a.ofx.reason.txt'))
      return rename(from, to)
    }
    await moveIntoSubfolder(dir, 'a.ofx', 'Failed', { reason: 'format-unknown', fs: { rename: watching } })
    expect(reasonAtRename).toBe(true)
    expect(readdirSync(join(dir, 'Failed')).sort()).toEqual(['a.ofx', 'a.ofx.reason.txt'])

    writeFileSync(join(dir, 'b.ofx'), 'x')
    const denied = async () => {
      throw Object.assign(new Error('denied'), { code: 'EROFS' })
    }
    await expect(moveIntoSubfolder(dir, 'b.ofx', 'Failed', { reason: 'format-unknown', fs: { rename: denied } })).rejects.toMatchObject({ code: 'EROFS' })
    expect(readdirSync(join(dir, 'Failed')).sort()).toEqual(['a.ofx', 'a.ofx.reason.txt'])

    // A reason file of that name already there (put by hand): the next free name is used instead.
    writeFileSync(join(dir, 'Failed', 'c.ofx.reason.txt'), 'mine')
    writeFileSync(join(dir, 'c.ofx'), 'x')
    expect(await moveIntoSubfolder(dir, 'c.ofx', 'Failed', { reason: 'format-unknown' })).toBe('c (2).ofx')
    expect(readFileSync(join(dir, 'Failed', 'c.ofx.reason.txt'), 'utf8')).toBe('mine')
  })

  it('refuses a subfolder that is a symbolic link', async () => {
    const dir = tempDir()
    const elsewhere = tempDir()
    link(elsewhere, join(dir, 'Imported'), 'dir')
    writeFileSync(join(dir, 'a.ofx'), 'x')
    await expect(moveIntoSubfolder(dir, 'a.ofx', 'Imported')).rejects.toThrow()
    expect(readdirSync(elsewhere)).toEqual([])
    expect(readdirSync(dir).sort()).toEqual(['Imported', 'a.ofx'])
  })

  it('writes the reason once and never over an existing file', async () => {
    const dir = tempDir()
    await writeReason(dir, 'a.csv', 'format-unknown')
    const text = readFileSync(join(dir, 'a.csv.reason.txt'), 'utf8')
    expect(text).toContain('Code: format-unknown')
    writeFileSync(join(dir, 'b.csv.reason.txt'), 'mine')
    await writeReason(dir, 'b.csv', 'format-unknown')
    expect(readFileSync(join(dir, 'b.csv.reason.txt'), 'utf8')).toBe('mine')
  })
})

describe('readRegularFile', () => {
  it('reads a file that is as it was listed, and refuses one that changed or a link', async () => {
    const dir = tempDir()
    const file = join(dir, 'a.ofx')
    writeFileSync(file, 'hello')
    const st = lstatSync(file)
    expect(new TextDecoder().decode(await readRegularFile(file, st, 100))).toBe('hello')
    expect((await readRegularFile(file, st, 2)).length).toBe(2)
    writeFileSync(file, 'hello, longer')
    await expect(readRegularFile(file, st, 100)).rejects.toBeInstanceOf(FileChangedError)
    mkdirSync(join(dir, 'sub'))
    const target = join(dir, 'target.ofx')
    writeFileSync(target, 'x')
    // A link in place of the listed file, pointing at a file with the same metadata: refused on
    // every platform (O_NOFOLLOW where there is one; on Windows the lstat after reading).
    if (link(target, join(dir, 'link.ofx'), 'file')) {
      await expect(readRegularFile(join(dir, 'link.ofx'), lstatSync(target), 100)).rejects.toThrow()
    }
  })
})

describe('looksLikeStatement', () => {
  const stores = () => {
    const s = moneyStores()
    syncShippedProfiles(s.bankProfiles, loadShippedProfiles(repositoryProfilesDir()).profiles, T0)
    return s.bankProfiles.list()
  }

  it('takes OFX, and a CSV only when a profile knows its header', () => {
    const profiles = stores()
    expect(looksLikeStatement(sixMonthsOfx(), true, profiles)).toBe(true)
    expect(looksLikeStatement(caCsv([{ date: '2026-11-02', label: 'CB X', amount: '-4,20' }]), true, profiles)).toBe(true)
    expect(looksLikeStatement(unknownCsv([{ date: '2026-11-02', label: 'CB X', amount: '-4,20' }]), true, profiles)).toBe(false)
    expect(looksLikeStatement(new TextEncoder().encode('name,age\nalice,3\n'), true, profiles)).toBe(false)
    expect(looksLikeStatement(new TextEncoder().encode('just words\n'), true, profiles)).toBe(false)
    expect(looksLikeStatement(new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x0a]), true, profiles)).toBe(false)
  })

  it('reads a cut head only up to its last full line', () => {
    const profiles = stores()
    const csv = caCsv([{ date: '2026-11-02', label: 'CB É', amount: '-4,20' }])
    // Cut in the middle of the last line, as a 64 KiB head of a longer file would be.
    expect(looksLikeStatement(csv.subarray(0, csv.length - 3), false, profiles)).toBe(true)
    expect(looksLikeStatement(new TextEncoder().encode('no newline at all'), false, profiles)).toBe(false)
  })
})
