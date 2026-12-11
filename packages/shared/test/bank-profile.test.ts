import { describe, expect, it } from 'vitest'
import { BankProfileSchema, csvProfileColumns, CsvProfileSchema, headerSignature, normaliseHeaderCell, type CsvProfile } from '../src/bank-profile.js'
import { AccountTypeSchema } from '../src/finance.js'

const profile: CsvProfile = {
  version: 1,
  delimiter: ';',
  hasHeader: true,
  dateFormat: 'DD/MM/YYYY',
  decimalSeparator: ',',
  columns: { date: 'Date', description: ['Libellé', 'Détail'], balance: 'Solde' },
  amount: { kind: 'debit-credit', debit: 'Débit', credit: 'Crédit' },
  currency: 'EUR',
}

describe('normaliseHeaderCell and headerSignature', () => {
  it('compare headers without case, accents or punctuation', () => {
    expect(normaliseHeaderCell("Date d'opération")).toBe('date d operation')
    expect(normaliseHeaderCell('  LIBELLÉ ')).toBe('libelle')
    expect(normaliseHeaderCell('Montant (EUR)')).toBe('montant eur')
    expect(normaliseHeaderCell('CAD$')).toBe('cad')
  })

  it('drops trailing empty cells and refuses rows that cannot be a header', () => {
    expect(headerSignature(['Date', 'Libellé', 'Débit euros', 'Crédit euros', ''])).toBe('date|libelle|debit euros|credit euros')
    expect(headerSignature(['Date', '', 'Montant'])).toBe('date||montant')
    expect(headerSignature(['Total', '', ''])).toBeNull()
    expect(headerSignature([])).toBeNull()
  })
})

describe('CsvProfileSchema', () => {
  it('accepts a hand-written profile and lists its columns', () => {
    expect(CsvProfileSchema.parse(profile)).toEqual(profile)
    expect(csvProfileColumns(profile)).toEqual(['Date', 'Libellé', 'Détail', 'Solde', 'Débit', 'Crédit'])
  })

  it('accepts every amount kind', () => {
    expect(CsvProfileSchema.safeParse({ ...profile, amount: { kind: 'signed', column: 'Montant', expenses: 'positive' } }).success).toBe(true)
    expect(
      CsvProfileSchema.safeParse({ ...profile, amount: { kind: 'indicator', column: 'Montant', indicator: 'Sens', debitValues: ['D'], creditValues: ['C'] } }).success,
    ).toBe(true)
  })

  it('rejects mistakes a contributor could make', () => {
    const bad: unknown[] = [
      { ...profile, dateFormat: 'DD/MM' },
      { ...profile, delimiter: 'x' },
      { ...profile, version: 2 },
      { ...profile, decimal: ',' },
      { ...profile, columns: { ...profile.columns, description: [] } },
      { ...profile, columns: { ...profile.columns, date: 0 } },
      { ...profile, amount: { kind: 'debit-credit', debit: 'Débit' } },
      { ...profile, amount: { kind: 'signed', column: 'Montant' } },
      { ...profile, currency: 'euro' },
      // Without a header, columns are positions.
      { ...profile, hasHeader: false },
    ]
    for (const b of bad) expect(CsvProfileSchema.safeParse(b).success, JSON.stringify(b)).toBe(false)
    expect(
      CsvProfileSchema.safeParse({
        ...profile,
        hasHeader: false,
        columns: { date: 1, description: [2] },
        amount: { kind: 'debit-credit', debit: 3, credit: 4 },
      }).success,
    ).toBe(true)
  })

  it('offers the same account types as accounts', () => {
    for (const t of AccountTypeSchema.options) expect(CsvProfileSchema.safeParse({ ...profile, accountType: t }).success).toBe(true)
    expect(CsvProfileSchema.safeParse({ ...profile, accountType: 'brokerage' }).success).toBe(false)
  })
})

describe('BankProfileSchema', () => {
  it('carries a typed CSV profile', () => {
    const record = {
      id: 'fr/banque-exemple',
      name: 'Banque Exemple',
      country: 'FR',
      institution: 'Banque Exemple',
      origin: 'shipped',
      format: 'csv',
      headerSignature: 'date|libelle|detail|debit|credit|solde',
      profile,
      createdAt: '2026-12-10T08:00:00.000Z',
      updatedAt: '2026-12-10T08:00:00.000Z',
    }
    expect(BankProfileSchema.parse(record)).toEqual(record)
    expect(BankProfileSchema.safeParse({ ...record, profile: { delimiter: ';' } }).success).toBe(false)
  })
})
