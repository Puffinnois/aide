import { FOLDER_ERROR_CODES, type FolderErrorCode } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { CoreError } from './core'
import { checkFolderInput, currencyChoices, downloadsSwitch, folderProblemFromCore, isAbsolutePath, parseBuffer, type FolderProblem } from './settingsModel'

describe('import folder field', () => {
  it('takes absolute paths of every desktop system and refuses the rest before asking the core', () => {
    for (const p of ['/home/you/Statements', 'C:\\Users\\you\\Statements', 'd:/Relevés', '\\\\server\\share\\Aide']) expect(isAbsolutePath(p), p).toBe(true)
    for (const p of ['Statements', '~/Aide/Import', './Import', 'C:Import']) expect(isAbsolutePath(p), p).toBe(false)
    expect(checkFolderInput('   ')).toBe('empty')
    expect(checkFolderInput('~/Aide/Import')).toBe('notAbsolute')
    expect(checkFolderInput(' /home/you/Statements ')).toBeNull()
  })

  it('turns each refusal code of the core into a problem the interface translates, whatever the message', () => {
    const expected: Record<FolderErrorCode, FolderProblem> = {
      FOLDER_NOT_ABSOLUTE: 'notAbsolute',
      FOLDER_IS_ROOT: 'root',
      FOLDER_IS_HOME: 'home',
      FOLDER_IS_DATA: 'dataFolder',
      FOLDER_SAME: 'same',
      FOLDER_INSIDE_IMPORT: 'insideImport',
      FOLDER_CONTAINS_EXTRA: 'containsExtra',
      FOLDER_NOT_A_FOLDER: 'notFolder',
      FOLDER_MISSING: 'missing',
      FOLDER_CANNOT_CREATE: 'cannotCreate',
    }
    for (const code of FOLDER_ERROR_CODES) expect(folderProblemFromCore(new CoreError(code, 'Ce message ne compte pas')), code).toBe(expected[code])
    // Other failures, including a contract error or a message that reads like a refusal, are unknown.
    expect(folderProblemFromCore(new CoreError('BAD_REQUEST', 'folder: must be an absolute path'))).toBe('unknown')
    expect(folderProblemFromCore(new CoreError('NETWORK', 'offline'))).toBe('unknown')
    expect(folderProblemFromCore(new Error('FOLDER_IS_ROOT'))).toBe('unknown')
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
