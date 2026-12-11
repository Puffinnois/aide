import { describe, expect, it } from 'vitest'
import { checkFolderInput, currencyChoices, downloadsSwitch, folderProblemFromCore, isAbsolutePath, parseBuffer } from './settingsModel'

describe('import folder field', () => {
  it('takes absolute paths of every desktop system and refuses the rest before asking the core', () => {
    for (const p of ['/home/you/Statements', 'C:\\Users\\you\\Statements', 'd:/Relevés', '\\\\server\\share\\Aide']) expect(isAbsolutePath(p), p).toBe(true)
    for (const p of ['Statements', '~/Aide/Import', './Import', 'C:Import']) expect(isAbsolutePath(p), p).toBe(false)
    expect(checkFolderInput('   ')).toBe('empty')
    expect(checkFolderInput('~/Aide/Import')).toBe('notAbsolute')
    expect(checkFolderInput(' /home/you/Statements ')).toBeNull()
  })

  it('turns each refusal the core words into a problem the interface translates', () => {
    const f = 'folder'
    expect(folderProblemFromCore(`${f}: must be an absolute path`)).toBe('notAbsolute')
    expect(folderProblemFromCore(`${f}: cannot be the root of a drive`)).toBe('root')
    expect(folderProblemFromCore(`${f}: cannot be the home folder itself`)).toBe('home')
    expect(folderProblemFromCore(`${f}: cannot be Aide's data folder, or a folder inside or around it`)).toBe('dataFolder')
    expect(folderProblemFromCore(`${f}: the import folder and the second folder must differ`)).toBe('same')
    expect(folderProblemFromCore('extraFolder: cannot be inside the import folder')).toBe('insideImport')
    expect(folderProblemFromCore(`${f}: the second folder cannot be inside it`)).toBe('containsExtra')
    expect(folderProblemFromCore(`${f}: is not a folder`)).toBe('notFolder')
    expect(folderProblemFromCore('extraFolder: does not exist')).toBe('missing')
    expect(folderProblemFromCore(`${f}: cannot be created`)).toBe('cannotCreate')
    expect(folderProblemFromCore('Nothing to change')).toBe('unknown')
  })
})

describe('Also watch Downloads', () => {
  it('is on when the second folder is Downloads, names any other, and is unavailable without one', () => {
    expect(downloadsSwitch({ extraFolder: '/home/you/Downloads', downloadsFolder: '/home/you/Downloads' })).toEqual({ available: true, on: true, other: null })
    expect(downloadsSwitch({ extraFolder: null, downloadsFolder: '/home/you/Downloads' })).toEqual({ available: true, on: false, other: null })
    expect(downloadsSwitch({ extraFolder: '/mnt/bank', downloadsFolder: '/home/you/Downloads' })).toEqual({ available: true, on: false, other: '/mnt/bank' })
    expect(downloadsSwitch({ extraFolder: null, downloadsFolder: null })).toEqual({ available: false, on: false, other: null })
  })
})

describe('safety buffer field', () => {
  it('reads amounts as typed in either language, in minor units, never negative', () => {
    expect(parseBuffer('500', 'EUR')).toEqual({ ok: true, minor: 50000 })
    expect(parseBuffer('1 250,50 €', 'EUR')).toEqual({ ok: true, minor: 125050 })
    expect(parseBuffer('1,250.50', 'CAD')).toEqual({ ok: true, minor: 125050 })
    expect(parseBuffer('0', 'EUR')).toEqual({ ok: true, minor: 0 })
    expect(parseBuffer('-20', 'EUR')).toEqual({ ok: false, problem: 'negative' })
    expect(parseBuffer('lots', 'EUR')).toEqual({ ok: false, problem: 'invalid' })
    expect(parseBuffer('', 'EUR')).toEqual({ ok: false, problem: 'invalid' })
  })

  it('offers the common display currencies, and keeps an unusual current one', () => {
    expect(currencyChoices('EUR')).toEqual(['EUR', 'CAD', 'USD', 'GBP', 'CHF'])
    expect(currencyChoices('JPY')).toEqual(['EUR', 'CAD', 'USD', 'GBP', 'CHF', 'JPY'])
  })
})
