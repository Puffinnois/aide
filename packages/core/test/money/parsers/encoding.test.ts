import { describe, expect, it } from 'vitest'
import { decodeText, parseCamt053, sniffDeclaredEncoding } from '../../../src/money/parsers/index.js'
import { decodeWindows1252, normaliseEncodingLabel } from '../../../src/money/parsers/encoding.js'
import { bytes, statementsOf } from './helpers.js'

const latin = (...b: number[]) => new Uint8Array(b)

describe('decodeText', () => {
  it('reads UTF-8 with and without a byte-order mark', () => {
    expect(decodeText(bytes('Café'))).toEqual({ text: 'Café', encoding: 'utf-8', warnings: [] })
    expect(decodeText(new Uint8Array([0xef, 0xbb, 0xbf, ...bytes('Café')]))).toEqual({ text: 'Café', encoding: 'utf-8', warnings: [] })
  })

  it('reads Windows-1252 when the bytes are not UTF-8, including the 0x80-0x9F range', () => {
    // "Café € œ “x”"
    const b = latin(0x43, 0x61, 0x66, 0xe9, 0x20, 0x80, 0x20, 0x9c, 0x20, 0x93, 0x78, 0x94)
    expect(decodeText(b)).toEqual({ text: 'Café € œ “x”', encoding: 'windows-1252', warnings: [] })
    expect(decodeWindows1252(latin(0x81, 0x8d, 0xff))).toBe('\u0081\u008dÿ')
  })

  it('checks a declaration against the bytes', () => {
    const cp1252 = latin(0xc9, 0x54, 0xc9)
    expect(decodeText(cp1252, { declared: '1252' })).toEqual({ text: 'ÉTÉ', encoding: 'windows-1252', warnings: [] })
    expect(decodeText(cp1252, { declared: 'UTF-8' })).toEqual({
      text: 'ÉTÉ', encoding: 'windows-1252', warnings: [{ code: 'encoding-mismatch', detail: 'declared utf-8, read as windows-1252' }],
    })
    expect(decodeText(bytes('ÉTÉ'), { declared: 'ISO-8859-1' })).toEqual({
      text: 'ÉTÉ', encoding: 'utf-8', warnings: [{ code: 'encoding-mismatch', detail: 'declared ISO-8859-1, read as utf-8' }],
    })
    expect(decodeText(bytes('ASCII'), { declared: 'USASCII' })).toEqual({ text: 'ASCII', encoding: 'windows-1252', warnings: [] })
    expect(decodeText(bytes('x'), { declared: 'EBCDIC' })).toEqual({
      text: 'x', encoding: 'utf-8', warnings: [{ code: 'encoding-unsupported', detail: 'EBCDIC' }],
    })
  })

  it('reads UTF-16 with a byte-order mark, or an XML document starting in UTF-16', () => {
    expect(decodeText(latin(0xff, 0xfe, 0x41, 0x00, 0xe9, 0x00)).text).toBe('Aé')
    expect(decodeText(latin(0xfe, 0xff, 0x00, 0x41, 0x00, 0xe9)).text).toBe('Aé')
    expect(decodeText(latin(0x3c, 0x00, 0x61, 0x00)).text).toBe('<a')
  })

  it('reads a declared UTF-16 without NUL bytes as UTF-8 or Windows-1252, with a warning', () => {
    expect(decodeText(bytes('<?xml version="1.0" encoding="utf-16"?><a>é</a>'), { declared: 'utf-16' })).toEqual({
      text: '<?xml version="1.0" encoding="utf-16"?><a>é</a>', encoding: 'utf-8',
      warnings: [{ code: 'encoding-mismatch', detail: 'declared utf-16, no utf-16 bytes' }],
    })
    expect(decodeText(latin(0x3c, 0x61, 0x3e, 0xe9), { declared: 'UTF-16LE' })).toEqual({
      text: '<a>é', encoding: 'windows-1252', warnings: [{ code: 'encoding-mismatch', detail: 'declared UTF-16LE, no utf-16 bytes' }],
    })
    // Real UTF-16 without a BOM is still read as declared.
    expect(decodeText(latin(0x41, 0x00, 0xe9, 0x00), { declared: 'utf-16le' })).toEqual({ text: 'Aé', encoding: 'utf-16le', warnings: [] })
  })

  it('maps the labels OFX and XML files use', () => {
    expect(normaliseEncodingLabel('1252')).toBe('windows-1252')
    expect(normaliseEncodingLabel('8859-1')).toBe('windows-1252')
    expect(normaliseEncodingLabel('NONE')).toBe('windows-1252')
    expect(normaliseEncodingLabel('utf8')).toBe('utf-8')
    expect(normaliseEncodingLabel('Shift_JIS')).toBeUndefined()
  })
})

describe('sniffDeclaredEncoding', () => {
  it('reads an OFX 1.x header', () => {
    expect(sniffDeclaredEncoding(bytes('OFXHEADER:100\r\nENCODING:USASCII\r\nCHARSET:1252\r\n\r\n<OFX>'))).toBe('1252')
    expect(sniffDeclaredEncoding(bytes('OFXHEADER:100\nENCODING:UTF-8\nCHARSET:NONE\n<OFX>'))).toBe('utf-8')
  })
  it('reads an XML prolog, after a byte-order mark too', () => {
    expect(sniffDeclaredEncoding(bytes("<?xml version='1.0' encoding='ISO-8859-1'?><a/>"))).toBe('ISO-8859-1')
    expect(sniffDeclaredEncoding(new Uint8Array([0xef, 0xbb, 0xbf, ...bytes('<?xml version="1.0" encoding="UTF-8"?>')]))).toBe('UTF-8')
    expect(sniffDeclaredEncoding(bytes('<a/>'))).toBeUndefined()
  })
})

it('a CAMT file declared ISO-8859-1 reads its Latin-1 bytes', () => {
  const head = bytes('<?xml version="1.0" encoding="ISO-8859-1"?><Document><BkToCstmrStmt><Stmt><Acct><Id><Othr><Id>X</Id></Othr></Id><Ccy>EUR</Ccy></Acct>' +
    '<Ntry><Amt Ccy="EUR">1.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><BookgDt><Dt>2026-11-02</Dt></BookgDt><AddtlNtryInf>CAF')
  const tail = bytes('</AddtlNtryInf></Ntry></Stmt></BkToCstmrStmt></Document>')
  const file = new Uint8Array([...head, 0xc9, ...tail])
  expect(statementsOf(parseCamt053(file))[0]?.transactions[0]?.description).toBe('CAFÉ')
})
