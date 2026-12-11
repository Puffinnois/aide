import { CsvInferenceSchema, type CsvInference, type CsvProfileField } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { parseCsv } from '../../../src/money/parsers/index.js'
import { inferCsvProfile, inferDateFormat, inferDecimalSeparator, type InferOptions } from '../../../src/money/profiles/index.js'
import { bytes, fixture, statementsOf } from '../parsers/helpers.js'

function inferred(input: Uint8Array, options?: InferOptions): CsvInference {
  const result = inferCsvProfile(input, options)
  if (!result.ok) expect.fail(`expected a proposal, got ${result.error.code}`)
  // The result crosses the API (task 8): it must fit its schema.
  expect(CsvInferenceSchema.parse(result.inference)).toEqual(result.inference)
  return result.inference
}

function reasons(inference: CsvInference): Partial<Record<CsvProfileField, string>> {
  return Object.fromEntries(inference.fields.map((f) => [f.field, f.reason]))
}

describe('inferCsvProfile on French exports', () => {
  it('Crédit Agricole: preamble, Windows-1252, debit and credit in euros, day-first dates', () => {
    const inference = inferred(fixture('csv/fr-credit-agricole-1252.csv'))
    expect(inference.status).toBe('confident')
    expect(inference.confidence).toBe(0.9)
    expect(inference.profile).toEqual({
      version: 1,
      delimiter: ';',
      encoding: 'windows-1252',
      hasHeader: true,
      dateFormat: 'DD/MM/YYYY',
      decimalSeparator: ',',
      columns: { date: 'Date', description: ['Libellé'] },
      amount: { kind: 'debit-credit', debit: 'Débit euros', credit: 'Crédit euros' },
      currency: 'EUR',
      accountLabel: 'Compte de Dépôt carte n°',
    })
    expect(reasons(inference)).toMatchObject({
      header: 'header-vocabulary',
      dateFormat: 'date-order-from-data',
      amount: 'header-debit-credit',
      currency: 'header-unit',
      account: 'preamble-line',
    })
    expect(inference.preview.headerLine).toBe(7)
    expect(inference.preview.headerSignature).toBe('date|libelle|debit euros|credit euros')
    expect(inference.preview.rows[1]).toMatchObject({ line: 9, date: '2026-11-25', amountMinor: 215000 })
    // The proposal reads the file as the shipped profile does.
    expect(statementsOf(parseCsv(fixture('csv/fr-credit-agricole-1252.csv'), inference.profile))[0]?.account.externalId).toBe('00000000001')
  })

  it('Société Générale: operation date, signed amount, currency column', () => {
    const inference = inferred(fixture('csv/fr-societe-generale-1252.csv'))
    expect(inference.status).toBe('confident')
    expect(inference.profile).toEqual({
      version: 1,
      delimiter: ';',
      encoding: 'windows-1252',
      hasHeader: true,
      dateFormat: 'DD/MM/YYYY',
      decimalSeparator: ',',
      columns: { date: "Date de l'opération", description: ['Libellé', "Détail de l'écriture"], currency: 'Devise' },
      amount: { kind: 'signed', column: "Montant de l'opération", expenses: 'negative' },
    })
  })

  it('BoursoBank: prefers the operation date over the value date; currency from the caller', () => {
    expect(inferred(fixture('csv/fr-boursorama.csv'))).toMatchObject({ status: 'needs-confirmation', confidence: 0.2 })
    const inference = inferred(fixture('csv/fr-boursorama.csv'), { currency: 'EUR' })
    expect(inference.status).toBe('confident')
    expect(inference.profile).toEqual({
      version: 1,
      delimiter: ';',
      encoding: 'utf-8',
      hasHeader: true,
      dateFormat: 'YYYY-MM-DD',
      decimalSeparator: ',',
      columns: { date: 'dateOp', description: ['label'], account: 'accountNum' },
      amount: { kind: 'signed', column: 'amount', expenses: 'negative' },
      currency: 'EUR',
    })
    expect(reasons(inference)).toMatchObject({ date: 'header-operation-date', dateFormat: 'date-shape-unambiguous', currency: 'caller' })
  })

  it('prefers an operation date to a value date in either column order', () => {
    const file = bytes('Date de valeur;Date d\'opération;Libellé;Montant\n02/11/2026;01/11/2026;CB X;-1,50\n16/11/2026;15/11/2026;CB Y;-2,00\n')
    expect(inferred(file, { currency: 'EUR' }).profile.columns.date).toBe("Date d'opération")
    const valueOnly = inferred(bytes('Date de valeur;Libellé;Montant\n02/11/2026;CB X;-1,50\n16/11/2026;CB Y;-2,00\n'), { currency: 'EUR' })
    expect(valueOnly.fields.find((f) => f.field === 'date')).toEqual({ field: 'date', confidence: 0.6, reason: 'header-value-date-only', detail: 'Date de valeur' })
    expect(valueOnly.status).toBe('needs-confirmation')
  })
})

describe('inferCsvProfile on Canadian exports', () => {
  it('RBC: English header, month-first dates decided by the data, CAD$ column', () => {
    const inference = inferred(fixture('csv/ca-rbc.csv'))
    expect(inference.status).toBe('confident')
    expect(inference.profile).toEqual({
      version: 1,
      delimiter: ',',
      hasHeader: true,
      dateFormat: 'MM/DD/YYYY',
      decimalSeparator: '.',
      columns: { date: 'Transaction Date', description: ['Description 1', 'Description 2'], account: 'Account Number' },
      amount: { kind: 'signed', column: 'CAD$', expenses: 'negative' },
      currency: 'CAD',
    })
  })

  it('Tangerine: a type column that is not a debit/credit indicator is left alone', () => {
    const inference = inferred(fixture('csv/ca-tangerine.csv'), { currency: 'CAD' })
    expect(inference.status).toBe('confident')
    expect(inference.profile.columns).toEqual({ date: 'Transaction date', description: ['Name', 'Memo'] })
    expect(inference.profile.amount).toEqual({ kind: 'signed', column: 'Amount', expenses: 'negative' })
  })

  it('French-Canadian header: Retrait, Dépôt and Solde, ISO dates, decimal comma inside quotes', () => {
    const inference = inferred(fixture('csv/ca-caisse-fictive-fr.csv'), { currency: 'CAD' })
    expect(inference.status).toBe('confident')
    expect(inference.profile).toEqual({
      version: 1,
      delimiter: ',',
      encoding: 'utf-8',
      hasHeader: true,
      dateFormat: 'YYYY-MM-DD',
      decimalSeparator: ',',
      columns: { date: 'Date', description: ['Description'], balance: 'Solde' },
      amount: { kind: 'debit-credit', debit: 'Retrait', credit: 'Dépôt' },
      currency: 'CAD',
    })
    // Newest first: the end-of-day balance of the 15th is the first of its two rows.
    expect(statementsOf(parseCsv(fixture('csv/ca-caisse-fictive-fr.csv'), inference.profile))[0]?.balances).toEqual([
      { date: '2026-11-01', amountMinor: 200000 },
      { date: '2026-11-15', amountMinor: 175000 },
      { date: '2026-11-20', amountMinor: 170433 },
    ])
  })

  it('TD: no header, so every column comes from the values and needs confirmation', () => {
    const inference = inferred(fixture('csv/ca-td.csv'), { currency: 'CAD' })
    expect(inference.status).toBe('needs-confirmation')
    expect(inference.confidence).toBe(0.5)
    expect(inference.profile).toEqual({
      version: 1,
      delimiter: ',',
      hasHeader: false,
      dateFormat: 'MM/DD/YYYY',
      decimalSeparator: '.',
      columns: { date: 1, description: [2], balance: 5 },
      amount: { kind: 'debit-credit', debit: 3, credit: 4 },
      currency: 'CAD',
    })
    expect(reasons(inference)).toMatchObject({ header: 'no-header', date: 'data-dates', amount: 'data-exclusive-pair', description: 'data-longest-text' })
    expect(inference.preview).toMatchObject({ header: null, headerLine: null, headerSignature: null })
  })
})

describe('inferCsvProfile: id and description columns', () => {
  it('a free-text Reference is the description, never an id, and empty columns describe nothing', () => {
    const inference = inferred(fixture('csv/revolut-like.csv'))
    expect(inference.status).toBe('confident')
    expect(inference.profile).toEqual({
      version: 1,
      delimiter: ';',
      encoding: 'utf-8',
      hasHeader: true,
      dateFormat: 'DD MMM YYYY',
      decimalSeparator: ',',
      columns: { date: 'Completed Date', description: ['Reference'], balance: 'Balance (EUR)' },
      amount: { kind: 'debit-credit', debit: 'Paid Out (EUR)', credit: 'Paid In (EUR)' },
      currency: 'EUR',
    })
    expect(reasons(inference)).toMatchObject({ description: 'header-reference-text', id: 'not-found' })
    expect(inference.preview.rows.map((r) => r.description)).toEqual([
      'Paiement de Exemple Claire', 'To Fictif Café 1', 'To Librairie Exemple', 'Recharge carte fictive', 'To Boulangerie Imaginaire',
    ])
  })

  it('a Reference of near-unique codes is the id', () => {
    const inference = inferred(bytes('Date;Libellé;Référence;Montant\n01/11/2026;CB A;AB12CD;-1,50\n02/11/2026;CB B;XY98ZT;-2,00\n13/11/2026;CB C;KL45MN;-3,00\n'), { currency: 'EUR' })
    expect(inference.profile.columns).toEqual({ date: 'Date', description: ['Libellé'], id: 'Référence' })
    // Repeated values are not ids.
    const repeated = inferred(bytes('Date;Libellé;Référence;Montant\n01/11/2026;CB A;CB;-1,50\n02/11/2026;CB B;CB;-2,00\n13/11/2026;CB C;VIR;-3,00\n'), { currency: 'EUR' })
    expect(repeated.profile.columns).toEqual({ date: 'Date', description: ['Libellé'] })
  })
})

describe('inferCsvProfile reports what it cannot know', () => {
  it('dates valid both day-first and month-first: low confidence, never a silent guess', () => {
    const inference = inferred(fixture('csv/ambiguous-dates.csv'), { currency: 'USD' })
    expect(inference.status).toBe('needs-confirmation')
    expect(inference.confidence).toBe(0.3)
    expect(inference.fields.find((f) => f.field === 'dateFormat')).toEqual({
      field: 'dateFormat',
      confidence: 0.3,
      reason: 'date-order-ambiguous',
      detail: '4 dates valid both ways',
    })
    // English header and decimal point: the fallback is month-first; a French file falls back to day-first.
    expect(inference.profile.dateFormat).toBe('MM/DD/YYYY')
    expect(inferred(bytes('Date;Libellé;Montant\n01/02/2026;A;-1,50\n03/04/2026;B;-2,50\n')).profile.dateFormat).toBe('DD/MM/YYYY')
  })

  it('amounts all positive in one signed column: maybe a card export, to confirm', () => {
    const inference = inferred(bytes('Date,Description,Amount\n2026-11-01,COFFEE,4.50\n2026-11-02,BOOKS,12.00\n2026-11-03,TAXI,20.00\n'), { currency: 'CAD' })
    expect(inference.profile.amount).toEqual({ kind: 'signed', column: 'Amount', expenses: 'positive' })
    expect(inference.fields.find((f) => f.field === 'sign')).toEqual({ field: 'sign', confidence: 0.4, reason: 'all-positive' })
    expect(inference.status).toBe('needs-confirmation')
  })

  it('a debit/credit indicator column', () => {
    const inference = inferred(bytes('Date;Libellé;Montant;Sens\n01/11/2026;A;1,50;D\n02/11/2026;B;100,00;C\n13/11/2026;C;2,00;D\n'), { currency: 'EUR' })
    expect(inference.profile.amount).toEqual({
      kind: 'indicator',
      column: 'Montant',
      indicator: 'Sens',
      debitValues: ['D', 'DR', 'DB', 'DBIT', 'Debit', 'Retrait', 'Withdrawal'],
      creditValues: ['C', 'CR', 'CRDT', 'Credit', 'Depot', 'Deposit'],
    })
    expect(inference.status).toBe('confident')
  })

  it('amounts without decimals do not settle the decimal mark', () => {
    const inference = inferred(bytes('Date,Description,Amount\n2026-11-01,A,-4\n2026-11-02,B,-12\n2026-11-03,C,2000\n'), { currency: 'CAD' })
    expect(inference.fields.find((f) => f.field === 'decimalSeparator')).toEqual({ field: 'decimalSeparator', confidence: 0.5, reason: 'decimal-not-shown' })
    expect(inference.status).toBe('needs-confirmation')
  })

  it('refuses what is not a table of dated amounts', () => {
    expect(inferCsvProfile(bytes('just words\nand more words\n'))).toEqual({ ok: false, error: { code: 'csv-delimiter-unknown' } })
    expect(inferCsvProfile(bytes('Name;Email\nJane;jane@example.com\n'))).toEqual({ ok: false, error: { code: 'csv-no-data' } })
    expect(inferCsvProfile(bytes('Date;Libellé\n01/11/2026;A\n02/11/2026;B\n'))).toEqual({ ok: false, error: { code: 'csv-no-amount-column' } })
    expect(inferCsvProfile(new Uint8Array())).toEqual({ ok: false, error: { code: 'file-empty' } })
    expect(inferCsvProfile(bytes('a;b\n'), { maxBytes: 2 })).toMatchObject({ ok: false, error: { code: 'file-too-large' } })
  })
})

describe('inferDateFormat', () => {
  it('reads the order from a value above 12, and reports conflicts and mixtures', () => {
    expect(inferDateFormat(['03/04/2026', '25/04/2026'], false)).toEqual({ value: 'DD/MM/YYYY', confidence: 0.95, reason: 'date-order-from-data' })
    expect(inferDateFormat(['03/04/2026', '04/25/2026'], true)).toEqual({ value: 'MM/DD/YYYY', confidence: 0.95, reason: 'date-order-from-data' })
    expect(inferDateFormat(['25/04/2026', '04/25/2026'], true)).toEqual({
      value: 'DD/MM/YYYY',
      confidence: 0.3,
      reason: 'date-order-conflict',
      detail: '1 day-first, 1 month-first',
    })
    expect(inferDateFormat(['05.05.26', '13.05.26'], false)).toEqual({ value: 'DD.MM.YY', confidence: 0.95, reason: 'date-order-from-data' })
    expect(inferDateFormat(['20261101', '20261130'], false)).toEqual({ value: 'YYYYMMDD', confidence: 0.95, reason: 'date-shape-unambiguous' })
    expect(inferDateFormat(['01 nov. 2026', '15 déc. 2026'], true)).toEqual({ value: 'DD MMM YYYY', confidence: 0.95, reason: 'date-shape-unambiguous' })
    expect(inferDateFormat(['Nov 1, 2026', 'Dec 15, 2026'], false)).toEqual({ value: 'MMM D, YYYY', confidence: 0.95, reason: 'date-shape-unambiguous' })
    expect(inferDateFormat(['2026-11-01', '01/11/2026', '15/11/2026'], true)).toMatchObject({ value: 'DD/MM/YYYY', confidence: 0.5, reason: 'date-shapes-mixed' })
    expect(inferDateFormat(['yesterday'], true)).toBeUndefined()
  })
})

describe('inferDecimalSeparator', () => {
  it('counts only marks that can only be decimal', () => {
    expect(inferDecimalSeparator(['-12,50', '1 234,56'], '.')).toEqual({ value: ',', confidence: 0.95, reason: 'decimal-from-data' })
    expect(inferDecimalSeparator(['1,234.56', '-0.5'], ',')).toEqual({ value: '.', confidence: 0.95, reason: 'decimal-from-data' })
    expect(inferDecimalSeparator(['1.234', '2,000'], ',')).toEqual({ value: ',', confidence: 0.5, reason: 'decimal-not-shown' })
    expect(inferDecimalSeparator(['1,50', '2.50'], '.')).toEqual({ value: ',', confidence: 0.3, reason: 'decimal-conflict', detail: '1 comma, 1 dot' })
  })
})
