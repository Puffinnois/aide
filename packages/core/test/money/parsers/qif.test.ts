import { describe, expect, it } from 'vitest'
import { parseQif } from '../../../src/money/parsers/index.js'
import { decideDateOrder, readQifDate } from '../../../src/money/parsers/qif.js'
import { bytes, codes, errorOf, fixture, statementsOf } from './helpers.js'

describe('readQifDate', () => {
  it('reads the QIF date forms without choosing the order', () => {
    expect(readQifDate('11/15/26')).toEqual({ a: 11, b: 15, year: 2026 })
    expect(readQifDate("11/15'26")).toEqual({ a: 11, b: 15, year: 2026 })
    expect(readQifDate(" 1/ 5'07")).toEqual({ a: 1, b: 5, year: 2007 })
    expect(readQifDate('25/11/2026')).toEqual({ a: 25, b: 11, year: 2026 })
    expect(readQifDate('25.11.2026')).toEqual({ a: 25, b: 11, year: 2026 })
    expect(readQifDate('12/31/99')).toEqual({ a: 12, b: 31, year: 1999 })
    expect(readQifDate('2026-11-25')).toEqual({ iso: '2026-11-25' })
  })

  it('rejects what is not a date', () => {
    expect(readQifDate('2026-02-30')).toBeUndefined()
    expect(readQifDate('11/15')).toBeUndefined()
    expect(readQifDate('yesterday')).toBeUndefined()
    expect(readQifDate('')).toBeUndefined()
  })
})

describe('decideDateOrder', () => {
  const d = (s: string) => readQifDate(s)!
  it('is decided by any date valid one way only', () => {
    expect(decideDateOrder([d('03/04/26'), d('25/04/26')])).toEqual({ order: 'day-first' })
    expect(decideDateOrder([d('03/04/26'), d('04/25/26')])).toEqual({ order: 'month-first' })
    // 02/30 cannot be February 30th; 30 February does not exist either, so it decides nothing.
    expect(decideDateOrder([d('30/02/26'), d('03/04/26')])).toEqual({ error: 'date-order-ambiguous' })
  })
  it('reports ambiguity and contradiction; dates that read the same either way decide nothing', () => {
    expect(decideDateOrder([d('03/04/26')])).toEqual({ error: 'date-order-ambiguous' })
    expect(decideDateOrder([d('25/04/26'), d('04/25/26')])).toEqual({ error: 'date-order-conflict' })
    expect(decideDateOrder([d('05/05/26'), d('2026-01-02')])).toEqual({ order: 'month-first' })
    expect(decideDateOrder([d('03/04/26')], 'day-first')).toEqual({ order: 'day-first' })
  })
})

describe('parseQif: Quicken US, month-first', () => {
  const result = parseQif(fixture('qif/us-month-first.qif'), { currency: 'USD' })

  it('reads transactions, ignores split lines, turns the opening balance into an anchor', () => {
    const [s] = statementsOf(result)
    expect(statementsOf(result)).toHaveLength(1)
    expect(s?.format).toBe('qif')
    expect(s?.account).toEqual({ currency: 'USD' })
    expect(s?.transactions).toEqual([
      { date: '2026-11-15', amountMinor: -123456, description: 'Fictional Landlord LLC November rent', line: 8 },
      { date: '2026-11-03', amountMinor: 250000, description: 'Example Corp Payroll', line: 15 },
      { date: '2026-11-28', amountMinor: -4550, description: 'Grocery Example', line: 20 },
      { date: '2027-01-05', amountMinor: -999, description: 'Streamflix Example monthly', line: 29 },
    ])
    // The opening balance of 11/01 is the balance at the end of the day before.
    expect(s?.balances).toEqual([{ date: '2026-10-31', amountMinor: 100000 }])
    expect(s?.warnings).toEqual([])
  })
})

describe('parseQif: French Quicken, day-first, Windows-1252', () => {
  const result = parseQif(fixture('qif/fr-day-first-1252.qif'), { currency: 'EUR' })

  it('reads one statement per account, named from the !Account block', () => {
    const [bank, card] = statementsOf(result)
    expect(statementsOf(result)).toHaveLength(2)
    expect(bank?.account).toEqual({ name: 'Compte courant fictif', currency: 'EUR' })
    expect(bank?.transactions).toEqual([
      { date: '2026-11-25', amountMinor: -123456, description: 'Loyer Propriétaire Fictif Loyer novembre', line: 15 },
      { date: '2026-11-03', amountMinor: -6599, description: 'Électricité Fictive', line: 20 },
      { date: '2026-11-05', amountMinor: 215000, description: 'Société Exemple Salaire', line: 24 },
    ])
    expect(card?.account).toEqual({ name: 'Carte fictive', currency: 'EUR', type: 'credit-card' })
    expect(card?.transactions).toEqual([{ date: '2026-11-14', amountMinor: -2340, description: 'Boulangerie Fictive', line: 34 }])
  })

  it('skips the account list and the investment section with warnings', () => {
    const [bank, card] = statementsOf(result)
    expect(bank?.warnings).toEqual([
      { code: 'section-skipped', line: 2, detail: 'account list' },
      { code: 'section-skipped', line: 38, detail: 'Type:Invst' },
    ])
    expect(card?.warnings).toEqual([])
  })
})

describe('parseQif: ambiguous dates', () => {
  const file = fixture('qif/ambiguous-dates.qif')

  it('refuses to guess, and reads either way when told', () => {
    expect(errorOf(parseQif(file, { currency: 'USD' })).code).toBe('date-order-ambiguous')
    const dayFirst = statementsOf(parseQif(file, { currency: 'USD', dateOrder: 'day-first' }))[0]
    expect(dayFirst?.transactions.map((t) => t.date)).toEqual(['2026-04-03', '2026-06-05', '2026-07-07'])
    const monthFirst = statementsOf(parseQif(file, { currency: 'USD', dateOrder: 'month-first' }))[0]
    expect(monthFirst?.transactions.map((t) => [t.date, t.amountMinor, t.description])).toEqual([
      ['2026-03-04', -1000, 'Example Shop'],
      ['2026-05-06', -2000, 'Example Cafe'],
      ['2026-07-07', -3000, 'Example Bakery'],
    ])
  })
})

describe('parseQif: edge cases', () => {
  it('needs a currency, since QIF has none', () => {
    expect(errorOf(parseQif(fixture('qif/ambiguous-dates.qif'))).code).toBe('currency-required')
    expect(errorOf(parseQif(fixture('qif/ambiguous-dates.qif'), { currency: 'euro' })).code).toBe('currency-invalid')
  })

  it('refuses a file with contradictory dates or no bank or card section', () => {
    expect(errorOf(parseQif(bytes('!Type:Bank\nD25/04/2026\nT-1\n^\nD04/25/2026\nT-1\n^\n'), { currency: 'EUR' })).code).toBe('date-order-conflict')
    expect(errorOf(parseQif(bytes('!Type:Invst\nD25/04/2026\nT-1\n^\n'), { currency: 'EUR' })).code).toBe('qif-no-statement')
  })

  it('skips records with a bad date or amount and keeps an unterminated last record', () => {
    const [s] = statementsOf(parseQif(bytes('!Type:CCard\r\nD2026-11-31\r\nT-1\r\n^\r\nD2026-11-02\r\nTabc\r\n^\r\nD2026-11-03\r\nT-1.5\r\nN101\r\n'), { currency: 'CAD' }))
    expect(s?.transactions).toEqual([{ date: '2026-11-03', amountMinor: -150, description: '101', line: 8 }])
    expect(codes(s!)).toEqual(['record-unterminated', 'date-invalid', 'amount-invalid', 'description-missing'])
  })

  it('a forced order that makes a date impossible skips that record', () => {
    const [s] = statementsOf(parseQif(bytes('!Type:Bank\nD13/01/2026\nT-1\nPA\n^\nD01/02/2026\nT-2\nPB\n^\n'), { currency: 'EUR', dateOrder: 'month-first' }))
    expect(s?.transactions.map((t) => [t.date, t.description])).toEqual([['2026-01-02', 'B']])
    expect(s?.warnings).toEqual([{ code: 'date-invalid', line: 2, detail: '13/01/2026' }])
  })

  it('reads amounts in a zero-decimal currency', () => {
    const [s] = statementsOf(parseQif(bytes('!Type:Bank\nD2026-11-01\nT-1,500\nPKISSA\n^\n'), { currency: 'JPY' }))
    expect(s?.transactions[0]?.amountMinor).toBe(-1500)
  })
})
