import type { CsvProfile } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import {
  detectDelimiter,
  endOfDayBalances,
  parseCsv,
  parseStatementFile,
  previewCsv,
  readCsvRecords,
} from '../../../src/money/parsers/index.js'
import type { ParseWarning } from '../../../src/money/types.js'
import { bytes, errorOf, statementsOf } from './helpers.js'

const latin1 = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0))

const french: CsvProfile = {
  version: 1,
  delimiter: ';',
  hasHeader: true,
  dateFormat: 'DD/MM/YYYY',
  decimalSeparator: ',',
  columns: { date: 'Date', description: ['Libellé'], balance: 'Solde' },
  amount: { kind: 'debit-credit', debit: 'Débit', credit: 'Crédit' },
  currency: 'EUR',
}

describe('readCsvRecords', () => {
  it('follows RFC 4180: quoted delimiters, doubled quotes, line breaks inside quotes', () => {
    const { records, unclosedQuoteLine } = readCsvRecords('a,"b,c","d""e"\r\n"multi\r\nline",x\nlast,1', ',')
    expect(records).toEqual([
      { line: 1, cells: ['a', 'b,c', 'd"e'] },
      { line: 2, cells: ['multi\r\nline', 'x'] },
      { line: 4, cells: ['last', '1'] },
    ])
    expect(unclosedQuoteLine).toBeUndefined()
  })

  it('takes CR, LF and CRLF line ends, drops blank lines and keeps their line numbers', () => {
    expect(readCsvRecords('a;b\r\r\nc;d\n\n  \ne;f\r', ';').records).toEqual([
      { line: 1, cells: ['a', 'b'] },
      { line: 3, cells: ['c', 'd'] },
      { line: 6, cells: ['e', 'f'] },
    ])
  })

  it('tolerates what exports do: a BOM, spaces before a quote, text after one, a trailing delimiter', () => {
    expect(readCsvRecords('﻿Date;Libellé;\n01/11/2026; "CB ""X""" ;"a"b;', ';').records).toEqual([
      { line: 1, cells: ['Date', 'Libellé', ''] },
      { line: 2, cells: ['01/11/2026', 'CB "X" ', 'ab', ''] },
    ])
  })

  it('reads tab and pipe delimited text, ragged rows as they are', () => {
    expect(readCsvRecords('a\tb\tc\n1\t2', '\t').records.map((r) => r.cells)).toEqual([['a', 'b', 'c'], ['1', '2']])
    expect(readCsvRecords('a|b\n1|2|3', '|').records.map((r) => r.cells)).toEqual([['a', 'b'], ['1', '2', '3']])
  })

  it('reports a quote that never closes, which runs to the end', () => {
    const r = readCsvRecords('a,b\n1,"open\n2,3\n', ',')
    expect(r.records).toEqual([
      { line: 1, cells: ['a', 'b'] },
      { line: 2, cells: ['1', 'open\n2,3\n'] },
    ])
    expect(r.unclosedQuoteLine).toBe(2)
  })

  it('caps the width of a record and the number of records', () => {
    const r = readCsvRecords(`${';'.repeat(5000)}\nx;y\nz;w`, ';', 2)
    expect(r.records).toEqual([{ line: 2, cells: ['x', 'y'] }, { line: 3, cells: ['z', 'w'] }])
    expect(readCsvRecords(`a${';b'.repeat(1000)}`, ';')).toMatchObject({ wideLines: [1] })
    expect(readCsvRecords(`a${';b'.repeat(1000)}`, ';').records[0]?.cells).toHaveLength(512)
  })
})

describe('detectDelimiter', () => {
  it('prefers the delimiter that gives the most columns consistently', () => {
    expect(detectDelimiter('Date;Libellé;Montant\n01/11/2026;CB X;-12,50\n02/11/2026;CB Y;-1,00\n')).toBe(';')
    expect(detectDelimiter('Date,Description,Amount\n11/01/2026,"A, B",-12.50\n11/02/2026,C,1.00\n')).toBe(',')
    expect(detectDelimiter('Date\tDescription\tAmount\n2026-11-01\tA, B\t-12.50\n')).toBe('\t')
    expect(detectDelimiter('Date|Description|Amount\n2026-11-01|A; B|-12.50\n')).toBe('|')
    expect(detectDelimiter('just one column\nof words\n')).toBeUndefined()
  })
})

describe('parseCsv', () => {
  it('reads a French export: preamble, debit and credit, decimal comma, Latin-1, running balance', () => {
    const file = latin1(
      'Compte courant;\r\nSolde au 30/11/2026;1 234,56\r\n\r\n' +
        'Date;Libellé;Débit;Crédit;Solde\r\n' +
        '01/11/2026;Virement reçu;;1 500,00;1 500,00\r\n' +
        '03/11/2026;CB Café Été;4,50;;1 495,50\r\n' +
        '03/11/2026;PRLV Assurance;30,00;;1 465,50\r\n',
    )
    const [s] = statementsOf(parseCsv(file, french))
    expect(s).toEqual({
      format: 'csv',
      account: { currency: 'EUR' },
      transactions: [
        { date: '2026-11-01', amountMinor: 150000, description: 'Virement reçu', line: 5 },
        { date: '2026-11-03', amountMinor: -450, description: 'CB Café Été', line: 6 },
        { date: '2026-11-03', amountMinor: -3000, description: 'PRLV Assurance', line: 7 },
      ],
      balances: [
        { date: '2026-11-01', amountMinor: 150000 },
        { date: '2026-11-03', amountMinor: 146550 },
      ],
      warnings: [],
    })
  })

  it('skips bad rows with a warning carrying the line, and summary lines after the data', () => {
    const file = bytes(
      'Date;Libellé;Débit;Crédit;Solde\n' +
        '01/11/2026;A;1,00;;\n' +
        '31/11/2026;Bad date;1,00;;\n' +
        '02/11/2026;Bad amount;abc;;\n' +
        '03/11/2026;No amount;;;\n' +
        '04/11/2026;B;;2,00;bad\n' +
        '\n' +
        'Total;;2,00;2,00;\n' +
        'Nombre d\'opérations : 2\n',
    )
    const [s] = statementsOf(parseCsv(file, french))
    expect(s?.transactions).toEqual([
      { date: '2026-11-01', amountMinor: -100, description: 'A', line: 2 },
      { date: '2026-11-04', amountMinor: 200, description: 'B', line: 6 },
    ])
    expect(s?.warnings).toEqual([
      { code: 'date-invalid', line: 3, detail: '31/11/2026' },
      { code: 'amount-invalid', line: 4, detail: 'invalid: abc' },
      { code: 'amount-missing', line: 5, detail: '' },
      { code: 'balance-invalid', line: 6, detail: 'bad' },
      { code: 'summary-line-skipped', line: 8, detail: 'date-invalid: Total' },
      { code: 'summary-line-skipped', line: 9, detail: "date-invalid: Nombre d'opérations : 2" },
    ])
  })

  it('reads short rows with a warning and nets a row with both debit and credit', () => {
    const file = bytes('Date;Libellé;Débit;Crédit;Solde\n01/11/2026;Short;1,00\n02/11/2026;Both;1,00;3,00;\n')
    const [s] = statementsOf(parseCsv(file, french))
    expect(s?.transactions.map((t) => t.amountMinor)).toEqual([-100, 200])
    expect(s?.warnings).toEqual([
      { code: 'row-ragged', line: 2, detail: '3 cells' },
      { code: 'debit-and-credit', line: 3 },
    ])
  })

  it('finds the header by its names, whatever the preamble length, and fails when it is absent', () => {
    const body = 'Date;Libellé;Débit;Crédit;Solde\n01/11/2026;A;1,00;;\n'
    for (const preamble of ['', 'x;y\n', 'a\nb;c\nd;e;f\n\n']) {
      expect(statementsOf(parseCsv(bytes(preamble + body), french))[0]?.transactions[0]?.line).toBe(preamble.split('\n').length + 1)
    }
    expect(errorOf(parseCsv(bytes('Date;Description;Montant\n01/11/2026;A;-1,00\n'), french))).toEqual({
      code: 'csv-header-not-found',
      detail: 'Date, Libellé, Solde, Débit, Crédit',
    })
  })

  it('joins several description columns without repeating one contained in another', () => {
    const profile: CsvProfile = { ...french, columns: { date: 'Date', description: ['Libellé', 'Détail', 'Note'] } }
    const file = bytes('Date;Libellé;Détail;Note;Débit;Crédit\n01/11/2026;CB SHOP;CB SHOP 31/10 PARIS;  courses ;1,00;\n02/11/2026;;;;1,00;\n')
    const [s] = statementsOf(parseCsv(file, profile))
    expect(s?.transactions.map((t) => t.description)).toEqual(['CB SHOP 31/10 PARIS courses', ''])
    expect(s?.warnings).toEqual([{ code: 'description-missing', line: 3 }])
  })

  it('reads a signed amount where expenses are positive, as card exports do', () => {
    const profile: CsvProfile = {
      version: 1,
      hasHeader: true,
      dateFormat: 'YYYY-MM-DD',
      decimalSeparator: '.',
      columns: { date: 'Date', description: ['Description'], id: 'Reference' },
      amount: { kind: 'signed', column: 'Amount', expenses: 'positive' },
      accountType: 'credit-card',
    }
    const file = bytes('Date,Description,Amount,Reference\n2026-11-02,COFFEE,4.75,R1\n2026-11-05,PAYMENT THANK YOU,-200.00,R2\n2026-11-06,BOOKS,0,R2\n')
    const [s] = statementsOf(parseCsv(file, profile, { currency: 'CAD' }))
    expect(s).toEqual({
      format: 'csv',
      account: { currency: 'CAD', type: 'credit-card' },
      transactions: [
        { date: '2026-11-02', amountMinor: -475, description: 'COFFEE', externalId: 'R1', line: 2 },
        { date: '2026-11-05', amountMinor: 20000, description: 'PAYMENT THANK YOU', externalId: 'R2', line: 3 },
        { date: '2026-11-06', amountMinor: 0, description: 'BOOKS', externalId: 'R2', line: 4 },
      ],
      balances: [],
      warnings: [{ code: 'duplicate-external-id', line: 4, detail: 'R2' }],
    })
  })

  it('reads an amount with a debit/credit indicator column', () => {
    const profile: CsvProfile = {
      version: 1,
      hasHeader: true,
      dateFormat: 'DD.MM.YYYY',
      decimalSeparator: ',',
      columns: { date: 'Buchungstag', description: ['Text'] },
      amount: { kind: 'indicator', column: 'Betrag', indicator: 'S/H', debitValues: ['S', 'Débit'], creditValues: ['H'] },
      currency: 'EUR',
    }
    const file = bytes('Buchungstag;Text;Betrag;S/H\n01.11.2026;Miete;750,00;S\n02.11.2026;Gehalt;2.000,00;H\n03.11.2026;Storno;-5,00;débit\n04.11.2026;?;1,00;X\n')
    const [s] = statementsOf(parseCsv(file, profile))
    expect(s?.transactions.map((t) => t.amountMinor)).toEqual([-75000, 200000, -500])
    expect(s?.warnings).toEqual([{ code: 'summary-line-skipped', line: 5, detail: 'indicator-unknown: X' }])
  })

  it('gives one statement per account and currency named in the rows', () => {
    const profile: CsvProfile = {
      version: 1,
      hasHeader: true,
      dateFormat: 'YYYY-MM-DD',
      decimalSeparator: '.',
      columns: { date: 'Date', description: ['Description'], account: 'Account', currency: 'Currency' },
      amount: { kind: 'signed', column: 'Amount', expenses: 'negative' },
    }
    const file = bytes(
      'Date,Account,Currency,Description,Amount\n' +
        '2026-11-01,="0001",cad,A,-1.00\n' +
        '2026-11-02,0002,USD,B,-2.00\n' +
        '2026-11-03,0001,CAD,C,-3.00\n' +
        '2026-11-04,0001,dollars,D,-4.00\n' +
        '2026-11-05,0003,JPY,E,-500\n',
    )
    const statements = statementsOf(parseCsv(file, profile))
    expect(statements.map((s) => [s.account, s.transactions.map((t) => t.amountMinor)])).toEqual([
      [{ externalId: '0001', currency: 'CAD' }, [-100, -300]],
      [{ externalId: '0002', currency: 'USD' }, [-200]],
      [{ externalId: '0003', currency: 'JPY' }, [-500]],
    ])
    expect(statements[0]?.warnings).toEqual([{ code: 'currency-invalid', line: 5, detail: 'dollars' }])
  })

  it('takes the account number from a preamble line', () => {
    const profile: CsvProfile = { ...french, columns: { date: 'Date', description: ['Libellé'] }, accountLabel: 'Numéro de compte' }
    const body = 'Date;Libellé;Débit;Crédit\n01/11/2026;A;1,00;\n'
    const account = (preamble: string) => statementsOf(parseCsv(bytes(preamble + body), profile))[0]?.account.externalId
    expect(account('Numéro de compte : 0123 4567 890;\n')).toBe('01234567890')
    expect(account('NUMERO DE COMPTE;="00012345";\n')).toBe('00012345')
    expect(account('Numéro de compte n° FR76-0000-1111\n')).toBe('FR76-0000-1111')
    expect(account('Titulaire;M. EXEMPLE\n')).toBeUndefined()
  })

  it('reads a file without a header by position, skipping preamble lines with a warning', () => {
    const profile: CsvProfile = {
      version: 1,
      delimiter: ',',
      hasHeader: false,
      dateFormat: 'MM/DD/YYYY',
      decimalSeparator: '.',
      columns: { date: 1, description: [2], balance: 5 },
      amount: { kind: 'debit-credit', debit: 3, credit: 4 },
      currency: 'CAD',
    }
    const [s] = statementsOf(parseCsv(bytes('Exported 2026-12-01\n11/02/2026,PAY,,10.00,10.00\n11/03/2026,SHOP,2.50,,7.50\n'), profile))
    expect(s?.transactions).toEqual([
      { date: '2026-11-02', amountMinor: 1000, description: 'PAY', line: 2 },
      { date: '2026-11-03', amountMinor: -250, description: 'SHOP', line: 3 },
    ])
    expect(s?.balances).toEqual([
      { date: '2026-11-02', amountMinor: 1000 },
      { date: '2026-11-03', amountMinor: 750 },
    ])
    expect(s?.warnings).toEqual([{ code: 'preamble-line-skipped', line: 1, detail: 'date-invalid: Exported 2026-12-01' }])
  })

  it('detects the delimiter when the profile leaves it out and decodes as the profile says', () => {
    const { delimiter: _, ...rest } = french
    const profile: CsvProfile = { ...rest, encoding: 'windows-1252', columns: { date: 'Date', description: ['Libellé'] } }
    const [s] = statementsOf(parseCsv(latin1('Date;Libellé;Débit;Crédit\n01/11/2026;Café;1,00;\n'), profile))
    expect(s?.transactions[0]?.description).toBe('Café')
    // A profile saying Windows-1252 for a UTF-8 file: the bytes win, with a warning.
    const [u] = statementsOf(parseCsv(bytes('Date;Libellé;Débit;Crédit\n01/11/2026;Café;1,00;\n'), profile))
    expect(u?.transactions[0]?.description).toBe('Café')
    expect(u?.warnings.map((w) => w.code)).toEqual(['encoding-mismatch'])
  })

  it('needs a currency from the profile, a column or the caller', () => {
    const { currency: _, ...noCurrency } = french
    const file = bytes('Date;Libellé;Débit;Crédit;Solde\n01/11/2026;A;1,00;;\n')
    expect(errorOf(parseCsv(file, noCurrency))).toEqual({ code: 'currency-required' })
    expect(statementsOf(parseCsv(file, noCurrency, { currency: 'EUR' }))[0]?.account.currency).toBe('EUR')
    expect(errorOf(parseCsv(file, noCurrency, { currency: 'euro' }))).toEqual({ code: 'currency-invalid', detail: 'euro' })
  })

  it('keeps at most 500 warnings per statement', () => {
    const file = bytes('Date;Libellé;Débit;Crédit;Solde\n01/11/2026;A;1,00;;\n' + '01/11/2026;;1,00;;\n'.repeat(600))
    const [s] = statementsOf(parseCsv(file, french))
    expect(s?.transactions).toHaveLength(601)
    expect(s?.warnings).toHaveLength(501)
    expect(s?.warnings[500]).toEqual({ code: 'warnings-truncated', detail: '100 more' })
  })

  it('fails when no row can be read, and returns an empty statement for a file with no rows', () => {
    expect(errorOf(parseCsv(bytes('Date;Libellé;Débit;Crédit;Solde\n2026-11-01;A;1,00;;\n'), french))).toEqual({
      code: 'csv-no-valid-rows',
      detail: 'line 2: date-invalid',
    })
    expect(statementsOf(parseCsv(bytes('Date;Libellé;Débit;Crédit;Solde\n'), french))).toEqual([
      { format: 'csv', account: { currency: 'EUR' }, transactions: [], balances: [], warnings: [] },
    ])
    expect(errorOf(parseCsv(new Uint8Array(), french))).toEqual({ code: 'file-empty' })
    expect(errorOf(parseCsv(bytes('a;b\n'), french, { maxBytes: 3 })).code).toBe('file-too-large')
  })
})

describe('endOfDayBalances', () => {
  const row = (line: number, date: string, amountMinor: number, balanceMinor?: number) =>
    balanceMinor === undefined ? { line, date, amountMinor } : { line, date, amountMinor, balanceMinor }

  it('takes the last row of each day in time, oldest-first or newest-first', () => {
    const oldest = [row(1, '2026-11-01', 100, 100), row(2, '2026-11-02', -10, 90), row(3, '2026-11-02', -20, 70), row(4, '2026-11-03', 5, 75)]
    const expected = [
      { date: '2026-11-01', amountMinor: 100 },
      { date: '2026-11-02', amountMinor: 70 },
      { date: '2026-11-03', amountMinor: 75 },
    ]
    const warnings: ParseWarning[] = []
    expect(endOfDayBalances(oldest, warnings)).toEqual(expected)
    expect(endOfDayBalances([...oldest].reverse(), warnings)).toEqual(expected)
    expect(warnings).toEqual([])
  })

  it('settles the order of a single day from the arithmetic', () => {
    const warnings: ParseWarning[] = []
    expect(endOfDayBalances([row(1, '2026-11-02', -10, 90), row(2, '2026-11-02', -20, 70)], warnings)).toEqual([{ date: '2026-11-02', amountMinor: 70 }])
    expect(endOfDayBalances([row(1, '2026-11-02', -20, 70), row(2, '2026-11-02', -10, 90)], warnings)).toEqual([{ date: '2026-11-02', amountMinor: 70 }])
    expect(warnings).toEqual([])
  })

  it('gives no anchor rather than a wrong one', () => {
    const warnings: ParseWarning[] = []
    // Balances that do not follow the amounts either way.
    expect(endOfDayBalances([row(1, '2026-11-01', -10, 500), row(2, '2026-11-02', -10, 100), row(3, '2026-11-03', -10, 900)], warnings)).toEqual([])
    // One day, several rows, no balances on consecutive rows: which came last is unknown.
    expect(endOfDayBalances([row(1, '2026-11-02', -10, 90), row(2, '2026-11-02', -20), row(3, '2026-11-02', -5, 50)], warnings)).toEqual([])
    expect(warnings).toEqual([{ code: 'balance-inconsistent' }, { code: 'balance-order-unknown', line: 2 }])
    // The day's last row has no balance: that day gives nothing, the others still do.
    expect(endOfDayBalances([row(1, '2026-11-01', 100, 100), row(2, '2026-11-02', -10, 90), row(3, '2026-11-02', -20)], [])).toEqual([
      { date: '2026-11-01', amountMinor: 100 },
    ])
    expect(endOfDayBalances([row(1, '2026-11-01', 100)], [])).toEqual([])
  })
})

describe('previewCsv', () => {
  it('shows the header and first rows as the profile reads them, problems included', () => {
    const file = bytes('Compte;1\nDate;Libellé;Débit;Crédit;Solde\n01/11/2026;A;1,00;;9,00\nbad;B;1,00;;\n03/11/2026;C;;2,00;\n')
    const result = previewCsv(file, french, { rows: 2 })
    expect(result).toEqual({
      ok: true,
      preview: {
        header: ['Date', 'Libellé', 'Débit', 'Crédit', 'Solde'],
        headerLine: 2,
        headerSignature: 'date|libelle|debit|credit|solde',
        rows: [
          { line: 3, cells: ['01/11/2026', 'A', '1,00', '', '9,00'], date: '2026-11-01', amountMinor: -100, description: 'A', balanceMinor: 900 },
          { line: 4, cells: ['bad', 'B', '1,00', '', ''], problem: 'date-invalid' },
        ],
        currency: 'EUR',
        // The whole file, past the two rows shown: what the import would write and skip.
        readableRows: 2,
        skippedRows: 1,
        inMinor: 200,
        outMinor: -100,
      },
    })
    const { currency: _, ...noCurrency } = french
    expect(previewCsv(file, noCurrency)).toMatchObject({ ok: true, preview: { currency: null, rows: [{ amountMinor: -100 }, {}, { amountMinor: 200 }] } })
    const { delimiter: __, ...detected } = french
    expect(previewCsv(bytes('nothing here'), detected)).toEqual({ ok: false, error: { code: 'csv-delimiter-unknown' } })
  })
})

describe('parseStatementFile with CSV', () => {
  it('needs a profile for CSV and reads it with one', () => {
    const file = bytes('Date;Libellé;Débit;Crédit;Solde\n01/11/2026;A;1,00;;\n')
    expect(errorOf(parseStatementFile(file))).toEqual({ code: 'csv-profile-required' })
    expect(statementsOf(parseStatementFile(file, { csvProfile: french }))[0]?.transactions).toEqual([
      { date: '2026-11-01', amountMinor: -100, description: 'A', line: 2 },
    ])
  })
})
