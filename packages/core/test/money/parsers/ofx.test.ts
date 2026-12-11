import { describe, expect, it } from 'vitest'
import { parseOfx, readOfxDate } from '../../../src/money/parsers/index.js'
import { bytes, codes, errorOf, fixture, statementsOf } from './helpers.js'

describe('readOfxDate', () => {
  it('reads every OFX date form as the date written, ignoring the zone', () => {
    expect(readOfxDate('20261103')).toBe('2026-11-03')
    expect(readOfxDate('20261103230000')).toBe('2026-11-03')
    expect(readOfxDate('202611032300')).toBe('2026-11-03')
    expect(readOfxDate('20261103230000.000')).toBe('2026-11-03')
    expect(readOfxDate('20261103230000.000[-5:EST]')).toBe('2026-11-03')
    expect(readOfxDate('20261103230000[-5:EST]')).toBe('2026-11-03')
    expect(readOfxDate('20261103000000[+5.30:IST]')).toBe('2026-11-03')
    expect(readOfxDate('20261103000000.000[0:GMT]')).toBe('2026-11-03')
    expect(readOfxDate('20261103[-3]')).toBe('2026-11-03')
  })

  it('rejects impossible and malformed dates', () => {
    expect(readOfxDate('20260230')).toBeUndefined()
    expect(readOfxDate('2026113')).toBeUndefined()
    expect(readOfxDate('2026-11-03')).toBeUndefined()
    expect(readOfxDate('20261103xyz')).toBeUndefined()
    expect(readOfxDate('')).toBeUndefined()
    expect(readOfxDate(undefined)).toBeUndefined()
  })
})

describe('parseOfx: French bank, OFX 1.02 SGML, Windows-1252', () => {
  const result = parseOfx(fixture('ofx/fr-banque-fictive-1252.ofx'))

  it('reads both accounts with institution and currency', () => {
    const [checking, savings] = statementsOf(result)
    expect(statementsOf(result)).toHaveLength(2)
    expect(checking?.format).toBe('ofx')
    expect(checking?.account).toEqual({ externalId: '00000123456', institution: 'Banque Fictive', currency: 'EUR', type: 'checking' })
    expect(savings?.account).toEqual({ externalId: '00000654321', institution: 'Banque Fictive', currency: 'EUR', type: 'savings' })
  })

  it('reads accented descriptions, comma decimals and FITIDs', () => {
    const [checking] = statementsOf(result)
    expect(checking?.transactions).toEqual([
      { date: '2026-11-03', amountMinor: -4250, description: 'CB BOULANGERIE DUPONT-FICTIF 02/11 PARIS', externalId: 'FICT20261103001', line: 44 },
      { date: '2026-11-05', amountMinor: 215000, description: 'VIR SALAIRE SOCIÉTÉ EXEMPLE Salaire novembre', externalId: 'FICT20261105002', line: 52 },
      { date: '2026-11-10', amountMinor: -6599, description: 'PRLV SEPA ÉLECTRICITÉ FICTIVE', externalId: 'FICT20261110003', line: 60 },
      { date: '2026-11-15', amountMinor: -1230, description: 'CB CAFÉ DES ARTS & CIE', externalId: 'FICT20261115004', line: 67 },
      { date: '2026-11-20', amountMinor: -150, description: 'FRAIS TENUE DE COMPTE Cotisation 1,50 € à régler', externalId: 'FICT20261120005', line: 75 },
      { date: '2026-11-22', amountMinor: -15000, description: 'CHECK 0001234', externalId: 'FICT20261122006', line: 83 },
    ])
  })

  it('takes LEDGERBAL as the end-of-day balance and ignores AVAILBAL', () => {
    const [checking, savings] = statementsOf(result)
    expect(checking?.balances).toEqual([{ date: '2026-11-30', amountMinor: 187771 }])
    expect(savings?.balances).toEqual([{ date: '2026-11-30', amountMinor: 501234 }])
    expect(savings?.transactions).toEqual([
      { date: '2026-11-30', amountMinor: 1234, description: 'INTÉRÊTS LIVRET FICTIF', externalId: 'FICT20261130101', line: 118 },
    ])
  })

  it('warns about the check with no payee', () => {
    const [checking, savings] = statementsOf(result)
    expect(checking?.warnings).toEqual([{ code: 'description-missing', line: 83 }])
    expect(savings?.warnings).toEqual([])
  })
})

describe('parseOfx: Canadian credit card, QFX', () => {
  const result = parseOfx(fixture('ofx/ca-carte-fictive.qfx'))

  it('is a QFX card statement in CAD', () => {
    const [card] = statementsOf(result)
    expect(statementsOf(result)).toHaveLength(1)
    expect(card?.format).toBe('qfx')
    expect(card?.account).toEqual({ externalId: '9999000011112222', institution: 'Banque Imaginaire du Canada', currency: 'CAD', type: 'credit-card' })
  })

  it('keeps the written date despite the zone, converts a USD charge, reads PAYEE and ".99"', () => {
    const [card] = statementsOf(result)
    expect(card?.transactions).toEqual([
      { date: '2026-11-02', amountMinor: -4567, description: 'EPICERIE FICTIVE #123 TORONTO ON', externalId: '2026110224000000001', line: 44 },
      { date: '2026-11-03', amountMinor: -1200, description: 'STREAMFLIX FICTIF', externalId: '2026110324000000002', line: 52 },
      { date: '2026-11-05', amountMinor: 50000, description: 'PAYMENT - THANK YOU', externalId: '2026110524000000003', line: 60 },
      { date: '2026-11-08', amountMinor: -2730, description: 'HOTEL IMAGINAIRE NY', externalId: '2026110824000000004', line: 67 },
      { date: '2026-11-12', amountMinor: -99, description: 'APPLI FICTIVE', externalId: '2026111224000000005', line: 78 },
    ])
    expect(card?.balances).toEqual([{ date: '2026-11-30', amountMinor: -32109 }])
    expect(card?.warnings).toEqual([{ code: 'amount-converted', line: 67, detail: '-20.00 USD at 1.3650' }])
  })
})

describe('parseOfx: OFX 2.2 XML', () => {
  const result = parseOfx(fixture('ofx/ofx2-xml.ofx'))

  it('reads a bank and a card statement from one file', () => {
    const [bank, card] = statementsOf(result)
    expect(bank?.format).toBe('ofx')
    expect(bank?.account).toEqual({ externalId: '0000111122', institution: 'Example Credit Union', currency: 'USD', type: 'checking' })
    expect(bank?.transactions).toEqual([
      { date: '2026-11-04', amountMinor: -825, description: 'Café Fictif Smith & Fils épicerie', externalId: 'X-0001', line: 26 },
      { date: '2026-11-15', amountMinor: 150000, description: 'PAYROLL <EXAMPLE CORP>', externalId: 'X-0002', line: 34 },
    ])
    expect(bank?.balances).toEqual([{ date: '2026-11-30', amountMinor: 249175 }])
    expect(card?.account).toEqual({ externalId: '9999888877776666', institution: 'Example Credit Union', currency: 'USD', type: 'credit-card' })
    expect(card?.transactions).toEqual([
      { date: '2026-11-20', amountMinor: -9999, description: 'Example Hardware', externalId: 'C-0001', line: 57 },
    ])
    expect(card?.balances).toEqual([{ date: '2026-11-30', amountMinor: -9999 }])
    expect(bank?.warnings).toEqual([])
  })
})

const SGML_HEAD = 'OFXHEADER:100\nDATA:OFXSGML\nVERSION:102\nENCODING:USASCII\nCHARSET:1252\n\n'

function sgml(stmtBody: string, curdef = '<CURDEF>EUR'): Uint8Array {
  return bytes(`${SGML_HEAD}<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS>${curdef}
<BANKACCTFROM><BANKID>1<ACCTID>A1<ACCTTYPE>CHECKING</BANKACCTFROM>
<BANKTRANLIST>${stmtBody}</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`)
}

describe('parseOfx: edge cases', () => {
  it('skips a row with a bad date or amount, with a warning, and keeps the rest', () => {
    const [s] = statementsOf(parseOfx(sgml(`
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261131<TRNAMT>-1.00<FITID>a<NAME>BAD DATE</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261101<TRNAMT>-1.234<FITID>b<NAME>TOO PRECISE</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261101<TRNAMT>abc<FITID>c<NAME>NOT A NUMBER</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261102<TRNAMT>-2.5<FITID>d<NAME>GOOD</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261102<TRNAMT>-2.5<FITID>d<NAME>GOOD AGAIN</STMTTRN>`)))
    expect(s?.transactions.map((t) => [t.date, t.amountMinor, t.description])).toEqual([
      ['2026-11-02', -250, 'GOOD'],
      ['2026-11-02', -250, 'GOOD AGAIN'],
    ])
    expect(codes(s!)).toEqual(['date-invalid', 'amount-invalid', 'amount-invalid', 'duplicate-external-id'])
    expect(s?.warnings[1]?.detail).toBe('too-precise: -1.234')
  })

  it('uses the currency exponent: JPY has no decimals', () => {
    const [s] = statementsOf(parseOfx(sgml('<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261101<TRNAMT>-1500<FITID>j<NAME>KISSA</STMTTRN>', '<CURDEF>JPY')))
    expect(s?.transactions[0]?.amountMinor).toBe(-1500)
    expect(s?.account.currency).toBe('JPY')
  })

  it('needs a currency when CURDEF is missing, and takes it from the options', () => {
    const file = sgml('<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261101<TRNAMT>-1,00<FITID>x<NAME>X</STMTTRN>', '')
    expect(errorOf(parseOfx(file)).code).toBe('currency-required')
    const [s] = statementsOf(parseOfx(file, { currency: 'CAD' }))
    expect(s?.account.currency).toBe('CAD')
    expect(s?.transactions[0]?.amountMinor).toBe(-100)
  })

  it('combines NAME and MEMO without repeating one inside the other', () => {
    const [s] = statementsOf(parseOfx(sgml(`
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261101<TRNAMT>-1<NAME>SHOP<MEMO>SHOP MONTREAL</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261101<TRNAMT>-1<NAME>SHOP MONTREAL<MEMO>montreal</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261101<TRNAMT>-1<NAME>SHOP<MEMO>REF 42</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261101<TRNAMT>-1<MEMO>  ONLY   MEMO </STMTTRN>`)))
    expect(s?.transactions.map((t) => t.description)).toEqual(['SHOP MONTREAL', 'SHOP MONTREAL', 'SHOP REF 42', 'ONLY MEMO'])
    expect(s?.transactions.every((t) => t.externalId === undefined)).toBe(true)
  })

  it('reads an SGML body whose leaf elements are sometimes closed', () => {
    const [s] = statementsOf(parseOfx(sgml('<STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20261101<TRNAMT>-3.00</TRNAMT><FITID>z<NAME>MIXED</NAME><MEMO>STYLE</STMTTRN>')))
    expect(s?.transactions).toEqual([{ date: '2026-11-01', amountMinor: -300, description: 'MIXED STYLE', externalId: 'z', line: 9 }])
  })

  it('reads an XML-looking file that is not well-formed through the SGML reader', () => {
    const file = bytes('<?xml version="1.0"?>\n<?OFX OFXHEADER="200"?>\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD\n' +
      '<BANKACCTFROM><ACCTID>B2</BANKACCTFROM><BANKTRANLIST><STMTTRN><DTPOSTED>20261101<TRNAMT>-4<NAME>AT&T</STMTTRN>' +
      '</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>')
    const [s] = statementsOf(parseOfx(file))
    expect(s?.transactions[0]).toMatchObject({ amountMinor: -400, description: 'AT&T' })
    expect(codes(s!)).toContain('ofx-not-well-formed')
  })

  it('treats a UTF-8 file that declares CHARSET:1252 as UTF-8, with a warning', () => {
    const [s] = statementsOf(parseOfx(sgml('<STMTTRN><DTPOSTED>20261101<TRNAMT>-1<NAME>CAFÉ</STMTTRN>')))
    expect(s?.transactions[0]?.description).toBe('CAFÉ')
    expect(s?.warnings[0]).toMatchObject({ code: 'encoding-mismatch' })
  })

  it('refuses a file cut short, a file with no statement, and a root that is not OFX', () => {
    const full = fixture('ofx/fr-banque-fictive-1252.ofx')
    expect(errorOf(parseOfx(full.subarray(0, 2000))).code).toBe('xml-truncated')
    expect(errorOf(parseOfx(bytes(`${SGML_HEAD}<OFX><SIGNONMSGSRSV1></SIGNONMSGSRSV1></OFX>`))).code).toBe('ofx-no-statement')
    expect(errorOf(parseOfx(bytes('<?xml version="1.0"?><NOTOFX/>'))).code).toBe('ofx-malformed')
  })

  it('refuses a DOCTYPE or entity declaration, even in an SGML body', () => {
    expect(errorOf(parseOfx(bytes('<?xml version="1.0"?><!DOCTYPE OFX [<!ENTITY x "y">]><OFX></OFX>'))).code).toBe('xml-declaration-refused')
    expect(errorOf(parseOfx(bytes(`${SGML_HEAD}<!ENTITY x "y"><OFX></OFX>`))).code).toBe('xml-declaration-refused')
  })

  it('refuses a file over the size limit before reading it', () => {
    const file = fixture('ofx/ofx2-xml.ofx')
    expect(errorOf(parseOfx(file, { maxBytes: 100 }))).toEqual({ code: 'file-too-large', detail: `${file.length} bytes, limit 100` })
  })
})

describe('parseOfx: aggregates whose closing tag is missing', () => {
  const expected = [
    { date: '2026-11-03', amountMinor: -4590, description: 'Mercado Ficticio', externalId: 'F001', line: 37 },
    { date: '2026-11-10', amountMinor: -1200, description: 'Padaria Exemplo', externalId: 'F002', line: 44 },
    { date: '2026-11-20', amountMinor: 10000, description: 'Pagamento recebido', externalId: 'F003', line: 51 },
  ]

  it('reads the transactions of a BANKTRANLIST that is never closed, and the balance after it', () => {
    const [s] = statementsOf(parseOfx(fixture('ofx/unclosed-banktranlist.ofx')))
    expect(s).toEqual({
      format: 'ofx',
      account: { externalId: 'cartao-ficticio-0001', currency: 'BRL', type: 'credit-card' },
      transactions: expected,
      balances: [{ date: '2026-11-30', amountMinor: -12345 }],
      warnings: [],
    })
  })

  it('reads STMTTRNs that are never closed either', () => {
    const [s] = statementsOf(parseOfx(fixture('ofx/unclosed-stmttrn.ofx')))
    expect(s?.transactions).toEqual(expected.map((t, i) => ({ ...t, line: 37 + i * 6 })))
    expect(s?.balances).toEqual([{ date: '2026-11-30', amountMinor: -12345 }])
    expect(s?.warnings).toEqual([])
  })

  it('keeps a bank extension element inside the transaction it belongs to', () => {
    const [s] = statementsOf(parseOfx(sgml('<STMTTRN><DTPOSTED>20261101<TRNAMT>-2.00<BANK.EXT>x<NAME>EXT<STMTTRN><DTPOSTED>20261102<TRNAMT>-3.00<NAME>NEXT')))
    expect(s?.transactions.map((t) => [t.amountMinor, t.description])).toEqual([[-200, 'EXT'], [-300, 'NEXT']])
  })

  it('warns, never stays silent, when transactions sit where no statement keeps them', () => {
    const file = bytes(`${SGML_HEAD}<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>EUR
<BANKACCTFROM><ACCTID>A1</BANKACCTFROM>
<STMTTRN><DTPOSTED>20261101<TRNAMT>-1.00<NAME>LOST
<STMTTRN><DTPOSTED>20261102<TRNAMT>-2.00<NAME>LOST TOO
</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`)
    const [s] = statementsOf(parseOfx(file))
    expect(s?.transactions).toEqual([])
    expect(s?.warnings).toEqual([{ code: 'transactions-not-read', line: 9, detail: '2 STMTTRN' }])
  })
})

describe('parseOfx: a prolog that says UTF-16 over single-byte text', () => {
  it('reads the file as UTF-8, with a warning', () => {
    const file = bytes('<?xml version="1.0" encoding="utf-16"?>\n<?OFX OFXHEADER="200" VERSION="203"?>\n' +
      '<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><CURDEF>USD</CURDEF><BANKACCTFROM><ACCTID>X9</ACCTID></BANKACCTFROM>' +
      '<BANKTRANLIST><STMTTRN><DTPOSTED>20261101</DTPOSTED><TRNAMT>-5.25</TRNAMT><NAME>CAFÉ FICTIF</NAME></STMTTRN></BANKTRANLIST>' +
      '</STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>')
    const [s] = statementsOf(parseOfx(file))
    expect(s?.transactions).toEqual([{ date: '2026-11-01', amountMinor: -525, description: 'CAFÉ FICTIF', line: 3 }])
    expect(s?.warnings).toEqual([{ code: 'encoding-mismatch', detail: 'declared utf-16, no utf-16 bytes' }])
  })
})
