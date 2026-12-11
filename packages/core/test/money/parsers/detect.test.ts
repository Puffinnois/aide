import { describe, expect, it } from 'vitest'
import { detectFormat, parseStatementFile } from '../../../src/money/parsers/index.js'
import { bytes, errorOf, fixture, statementsOf } from './helpers.js'

describe('detectFormat', () => {
  it('recognises each fixture from its content', () => {
    expect(detectFormat(fixture('ofx/fr-banque-fictive-1252.ofx'))).toBe('ofx')
    expect(detectFormat(fixture('ofx/ca-carte-fictive.qfx'))).toBe('qfx')
    expect(detectFormat(fixture('ofx/ofx2-xml.ofx'))).toBe('ofx')
    expect(detectFormat(fixture('camt/camt053-v02-two-statements.xml'))).toBe('camt053')
    expect(detectFormat(fixture('camt/camt053-v08.xml'))).toBe('camt053')
    expect(detectFormat(fixture('qif/us-month-first.qif'))).toBe('qif')
    expect(detectFormat(fixture('qif/fr-day-first-1252.qif'))).toBe('qif')
  })

  it('calls delimited text csv and refuses everything else', () => {
    expect(detectFormat(bytes('Date;Libellé;Montant\n01/11/2026;CB TEST;-1,00\n'))).toBe('csv')
    expect(detectFormat(bytes('<OFX>\n<SIGNONMSGSRSV1>'))).toBe('ofx')
    expect(detectFormat(bytes('<?xml version="1.0"?><html/>'))).toBeUndefined()
    expect(detectFormat(bytes('<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.054.001.02"><BkToCstmrDbtCdtNtfctn/></Document>'))).toBeUndefined()
    expect(detectFormat(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2c, 0x00, 0x01]))).toBeUndefined()
    expect(detectFormat(bytes('just words'))).toBeUndefined()
    expect(detectFormat(new Uint8Array())).toBeUndefined()
  })
})

describe('parseStatementFile', () => {
  it('detects and parses every non-CSV format', () => {
    expect(statementsOf(parseStatementFile(fixture('ofx/fr-banque-fictive-1252.ofx'))).map((s) => s.account.externalId)).toEqual(['00000123456', '00000654321'])
    expect(statementsOf(parseStatementFile(fixture('ofx/ca-carte-fictive.qfx')))[0]?.format).toBe('qfx')
    expect(statementsOf(parseStatementFile(fixture('camt/camt053-v02-two-statements.xml')))).toHaveLength(2)
    expect(statementsOf(parseStatementFile(fixture('qif/us-month-first.qif'), { currency: 'USD' }))[0]?.transactions).toHaveLength(4)
  })

  it('reports CSV without a profile as needing one and unknown content as unknown', () => {
    expect(errorOf(parseStatementFile(bytes('a,b,c\n1,2,3\n')))).toEqual({ code: 'csv-profile-required' })
    expect(errorOf(parseStatementFile(bytes('hello')))).toEqual({ code: 'format-unknown' })
    expect(errorOf(parseStatementFile(new Uint8Array()))).toEqual({ code: 'file-empty' })
  })

  it('refuses an oversized file before detecting anything', () => {
    const huge = new Uint8Array(16 * 1024 * 1024 + 1)
    expect(errorOf(parseStatementFile(huge)).code).toBe('file-too-large')
  })

  it('takes a format from the caller', () => {
    expect(errorOf(parseStatementFile(fixture('ofx/ofx2-xml.ofx'), { format: 'camt053' })).code).toBe('camt-not-statement')
  })
})
