import { addDays, addMonths } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { Book, byKind, everyDays, stored } from './helpers.js'

/** `count` monthly dates on `day` (clamped), the last in the month of `last`. */
function months(last: string, count: number): string[] {
  return Array.from({ length: count }, (_, i) => addMonths(last, -(count - 1 - i)))
}

describe('recurring detection: cadences', () => {
  it('does not make a series of two monthly charges', () => {
    const book = new Book()
    book.series(['2026-10-05', '2026-11-05'], -1599, 'Streamly', 'subscriptions')
    expect(book.analyse('2026-11-20').recurring).toEqual([])
  })

  it('finds a monthly series of three, with its usual amount and next date', () => {
    const book = new Book()
    book.series(['2026-09-05', '2026-10-05', '2026-11-05'], -1599, 'Streamly', 'subscriptions')
    const [s] = book.analyse('2026-11-20').recurring
    expect(s).toMatchObject({
      cadence: 'monthly',
      usualAmountMinor: -1599,
      lastAmountMinor: -1599,
      previousAmountMinor: null,
      firstDate: '2026-09-05',
      lastDate: '2026-11-05',
      nextExpectedDate: '2026-12-05',
      occurrences: 3,
      state: 'active',
      category: 'subscriptions',
      amountKind: 'fixed',
      merchantName: 'Streamly',
    })
  })

  it('finds weekly, biweekly, quarterly and yearly series', () => {
    const book = new Book()
    book.series(everyDays('2026-12-07', 7, 6), -1200, 'Cleaner', 'other')
    book.series(everyDays('2026-12-04', 14, 5), 180000, 'Acme Payroll', 'income')
    book.series(months('2026-11-15', 3).map((d, i) => addMonths(d, -2 * (2 - i))), -12000, 'Water Board', 'utilities')
    book.series(['2024-03-01', '2025-03-03', '2026-03-02'], -9900, 'Domain Registrar', 'subscriptions')
    const byName = new Map(book.analyse('2026-12-08').recurring.map((s) => [s.merchantName, s]))
    expect(byName.get('Cleaner')).toMatchObject({ cadence: 'weekly', nextExpectedDate: '2026-12-14', occurrences: 6 })
    expect(byName.get('Acme Payroll')).toMatchObject({ cadence: 'biweekly', nextExpectedDate: '2026-12-18', usualAmountMinor: 180000 })
    expect(byName.get('Water Board')).toMatchObject({ cadence: 'quarterly', firstDate: '2026-05-15', nextExpectedDate: '2027-02-15' })
    expect(byName.get('Domain Registrar')).toMatchObject({ cadence: 'yearly', nextExpectedDate: '2027-03-02', occurrences: 3 })
  })

  it('chooses the cadence by evidence: weekly is not biweekly, biweekly is not weekly', () => {
    const book = new Book()
    book.series(everyDays('2026-12-07', 7, 8), -1500, 'Weekly Box', 'other')
    book.series(everyDays('2026-12-07', 14, 8), -1500, 'Fortnight Box', 'other')
    const byName = new Map(book.analyse('2026-12-08').recurring.map((s) => [s.merchantName, s.cadence]))
    expect(byName.get('Weekly Box')).toBe('weekly')
    expect(byName.get('Fortnight Box')).toBe('biweekly')
  })

  it('accepts two yearly charges at one amount, not at two amounts', () => {
    const book = new Book()
    book.series(['2025-06-10', '2026-06-12'], -4500, 'Car Insurer', 'insurance')
    book.series(['2025-06-10', '2026-06-12'], [-4500, -6100], 'Gift Shop', 'shopping')
    const names = book.analyse('2026-07-01').recurring.map((s) => s.merchantName)
    expect(names).toEqual(['Car Insurer'])
  })

  it('needs four weekly occurrences', () => {
    const book = new Book()
    book.series(everyDays('2026-12-07', 7, 3), -900, 'Bakery Box', 'other')
    expect(book.analyse('2026-12-08').recurring).toEqual([])
  })
})

describe('recurring detection: dates that move', () => {
  it('tolerates weekend shifts and keeps the series on its day', () => {
    const book = new Book()
    // The 1st, moved to Monday the 3rd when it fell on a weekend.
    book.series(['2026-06-01', '2026-07-01', '2026-08-03', '2026-09-01', '2026-10-01', '2026-11-02'], -4000, 'Gym', 'subscriptions')
    const [s] = book.analyse('2026-11-20').recurring
    expect(s).toMatchObject({ cadence: 'monthly', nextExpectedDate: '2026-12-01', occurrences: 6 })
  })

  it('follows a 31st-of-month charge across February', () => {
    const book = new Book()
    book.series(['2025-11-30', '2025-12-31', '2026-01-31', '2026-02-28'], -2500, 'Month End Ltd', 'utilities')
    const [s] = book.analyse('2026-03-05').recurring
    expect(s).toMatchObject({ cadence: 'monthly', nextExpectedDate: '2026-03-31', state: 'active' })
    // And through the 30-day months after it.
    book.series(['2026-03-31', '2026-04-30', '2026-05-29'], -2500, 'Month End Ltd', 'utilities')
    const [later] = book.analyse('2026-06-05').recurring
    expect(later).toMatchObject({ occurrences: 7, nextExpectedDate: '2026-06-30' })
  })

  it('keeps a series through one skipped month', () => {
    const book = new Book()
    book.series(['2026-04-10', '2026-05-10', '2026-06-10', '2026-08-10', '2026-09-10', '2026-10-10'], -3000, 'Insurer', 'insurance')
    const [s] = book.analyse('2026-10-20').recurring
    expect(s).toMatchObject({ cadence: 'monthly', occurrences: 6, firstDate: '2026-04-10', nextExpectedDate: '2026-11-10', state: 'active' })
  })

  it('does not accept a skip in a series too short to show its rhythm', () => {
    const book = new Book()
    book.series(['2026-06-10', '2026-07-10', '2026-09-10'], -3000, 'Insurer', 'insurance')
    expect(book.analyse('2026-09-20').recurring).toEqual([])
  })

  it('does not let a double charge break the series', () => {
    const book = new Book()
    book.series(['2026-07-03', '2026-08-03', '2026-09-03', '2026-09-03', '2026-10-03'], -1099, 'Tunes', 'subscriptions')
    const [s] = book.analyse('2026-10-10').recurring
    expect(s).toMatchObject({ cadence: 'monthly', occurrences: 4 })
  })
})

describe('recurring detection: amounts', () => {
  it('keeps a varying utility as one series with a median amount and no price change', () => {
    const book = new Book()
    const amounts = [-8000, -9600, -7100, -10400, -8800, -7600, -9900]
    book.series(months('2026-11-12', 7), amounts, 'City Power', 'utilities')
    const result = book.analyse('2026-11-20')
    const [s] = result.recurring
    // Median of the latest six: -10400 -9900 -9600 -8800 -7600 -7100 -> (-9600 + -8800) / 2.
    expect(s).toMatchObject({ amountKind: 'variable', usualAmountMinor: -9200, lastAmountMinor: -9900, previousAmountMinor: null })
    expect(byKind(result.alerts, 'price-change')).toEqual([])
  })

  it('reports a price change on a fixed series', () => {
    const book = new Book()
    book.series(months('2026-11-04', 6), [-1349, -1349, -1349, -1349, -1349, -1599], 'Streamly', 'subscriptions')
    const result = book.analyse('2026-11-10')
    expect(result.recurring[0]).toMatchObject({ usualAmountMinor: -1599, previousAmountMinor: -1349, priceChangeDate: '2026-11-04' })
    expect(byKind(result.alerts, 'price-change')).toMatchObject([{ amountMinor: -1599, previousMinor: -1349, date: '2026-11-04' }])
    // The key names the first charge at the new price.
    const first = book.transactions.find((t) => t.date === '2026-11-04')
    expect(byKind(result.alerts, 'price-change')[0]?.key).toBe(`price-change:${first?.id}`)
  })

  it('does not report a change within tolerance', () => {
    const book = new Book()
    book.series(months('2026-11-04', 6), [-1349, -1349, -1349, -1349, -1349, -1359], 'Streamly', 'subscriptions')
    const result = book.analyse('2026-11-10')
    expect(result.recurring[0]).toMatchObject({ previousAmountMinor: null, amountKind: 'fixed' })
    expect(byKind(result.alerts, 'price-change')).toEqual([])
  })

  it('does not report one odd month, nor the return to the usual price', () => {
    const book = new Book()
    book.series(months('2026-11-04', 7), [-1349, -1349, -1349, -700, -1349, -1349, -1349], 'Streamly', 'subscriptions')
    expect(byKind(book.analyse('2026-11-10').alerts, 'price-change')).toEqual([])
    const back = new Book()
    back.series(months('2026-11-04', 6), [-1349, -1349, -1349, -1349, -700, -1349], 'Streamly', 'subscriptions')
    expect(byKind(back.analyse('2026-11-10').alerts, 'price-change')).toEqual([])
  })

  it('stops reporting a price change once the new price has been charged three times', () => {
    const book = new Book()
    book.series(months('2027-01-04', 8), [-1349, -1349, -1349, -1349, -1349, -1599, -1599, -1599], 'Streamly', 'subscriptions')
    const result = book.analyse('2027-01-10')
    expect(result.recurring[0]).toMatchObject({ usualAmountMinor: -1599, previousAmountMinor: null })
    expect(byKind(result.alerts, 'price-change')).toEqual([])
  })

  it('does not make a series of variable discretionary spending', () => {
    const book = new Book()
    book.series(everyDays('2026-12-05', 7, 10), [-5400, -8100, -6200, -7700, -4900, -9000, -6600, -5800, -8800, -7000], 'Corner Grocer', 'groceries')
    book.series(months('2026-11-28', 6), [-5400, -8100, -6200, -7700, -4900, -9000], 'Fuel Stop', 'transport')
    expect(book.analyse('2026-12-08').recurring).toEqual([])
  })

  it('keeps a fixed transit pass, discretionary category or not', () => {
    const book = new Book()
    book.series(months('2026-12-01', 4), -8600, 'Metro Pass', 'transport')
    expect(book.analyse('2026-12-08').recurring.map((s) => s.merchantName)).toEqual(['Metro Pass'])
  })

  it('accepts variable income at any cadence', () => {
    const book = new Book()
    book.series(everyDays('2026-12-04', 14, 6), [180000, 192000, 175000, 201000, 180000, 188000], 'Acme Payroll', 'income')
    expect(book.analyse('2026-12-08').recurring[0]).toMatchObject({ cadence: 'biweekly', amountKind: 'variable' })
  })
})

describe('recurring detection: several series at one merchant, and generic merchants', () => {
  it('splits two phone lines at one operator into two series with distinct keys', () => {
    const book = new Book()
    for (const d of months('2026-11-16', 6)) {
      book.add(d, -1999, 'Koa Mobile', 'utilities')
      book.add(d, -2999, 'Koa Mobile', 'utilities')
    }
    const series = book.analyse('2026-11-20').recurring
    expect(series.map((s) => s.usualAmountMinor).sort((a, b) => a - b)).toEqual([-2999, -1999])
    expect(new Set(series.map((s) => s.key)).size).toBe(2)
    expect(series.every((s) => s.cadence === 'monthly' && s.occurrences === 6)).toBe(true)
  })

  it('keeps each line under its key when one line changes price', () => {
    const book = new Book()
    const dates = months('2026-11-16', 6)
    for (const d of dates) {
      book.add(d, -1999, 'Koa Mobile', 'utilities')
      book.add(d, -2999, 'Koa Mobile', 'utilities')
    }
    const first = book.analyse('2026-11-20')
    const keyOf = (r: typeof first, amount: number) => r.recurring.find((s) => s.lastAmountMinor === amount)?.key
    const cheap = keyOf(first, -1999) as string
    const dear = keyOf(first, -2999) as string
    book.add('2026-12-16', -2499, 'Koa Mobile', 'utilities')
    book.add('2026-12-16', -2999, 'Koa Mobile', 'utilities')
    const second = book.analyse('2026-12-20', { existingRecurring: [stored(first, cheap), stored(first, dear)] })
    expect(keyOf(second, -2499)).toBe(cheap)
    expect(keyOf(second, -2999)).toBe(dear)
    const changed = second.recurring.find((s) => s.key === cheap)
    expect(changed).toMatchObject({ previousAmountMinor: -1999, usualAmountMinor: -2499, occurrences: 7 })
  })

  it('reads pay on the 15th and the last day of the month as two monthly series', () => {
    const book = new Book()
    for (const d of months('2026-11-15', 12)) {
      book.add(d, 210000, 'Acme Payroll', 'income')
      book.add(addDays(addMonths(d.slice(0, 8) + '01', 1), -1), 210000, 'Acme Payroll', 'income')
    }
    const series = book.analyse('2026-12-05').recurring
    expect(series.map((s) => [s.cadence, s.occurrences, s.nextExpectedDate])).toEqual([
      ['monthly', 12, '2026-12-15'],
      ['monthly', 12, '2026-12-31'],
    ])
    expect(book.analyse('2026-12-05').estimate.incomeMinor).toBe(420000)
  })

  it('finds a subscription among one-off purchases at the same shop', () => {
    const book = new Book()
    book.series(months('2026-11-08', 6), -699, 'Bigshop', 'shopping')
    for (const [d, a] of [['2026-07-19', -4599], ['2026-08-02', -1250], ['2026-09-27', -8999], ['2026-10-30', -2399]] as const) book.add(d, a, 'Bigshop', 'shopping')
    const [s] = book.analyse('2026-11-10').recurring
    expect(s).toMatchObject({ usualAmountMinor: -699, occurrences: 6, cadence: 'monthly' })
  })

  it('groups a generic merchant by exact amount only: rent by an unnamed transfer', () => {
    const book = new Book()
    const transfer = { key: 'transfer' }
    for (const d of months('2026-12-01', 5)) book.add(d, -95000, 'Transfer', 'rent', transfer)
    // Unrelated transfers of other amounts at the same generic merchant.
    for (const [d, a] of [['2026-08-14', -3000], ['2026-09-14', -12000], ['2026-10-14', -4500]] as const) book.add(d, a, 'Transfer', 'other', transfer)
    const series = book.analyse('2026-12-05').recurring
    expect(series).toHaveLength(1)
    expect(series[0]).toMatchObject({ usualAmountMinor: -95000, cadence: 'monthly' })
    expect(series[0]?.key).toMatch(/^g:.*:-95000$/)
  })

  it('never makes a series of cash withdrawals', () => {
    const book = new Book()
    for (const d of months('2026-12-01', 6)) book.add(d, -5000, 'Cash withdrawal', 'cash', { key: 'cash withdrawal' })
    expect(book.analyse('2026-12-05').recurring).toEqual([])
  })
})

describe('recurring detection: state', () => {
  it('marks a series overdue past its grace period, then ended after the next one passes too', () => {
    const book = new Book()
    book.series(months('2026-09-10', 6), -3000, 'Insurer', 'insurance')
    // Data runs to the given date: the expected 2026-10-10 is missed.
    const at = (date: string) => {
      book.anchor(date, 100000)
      return book.analyse(date).recurring[0]?.state
    }
    expect(at('2026-10-13')).toBe('active') // 3 days late: within the monthly grace
    expect(at('2026-10-14')).toBe('overdue')
    expect(at('2026-11-13')).toBe('overdue')
    expect(at('2026-11-14')).toBe('ended')
  })

  it('judges a missed payment at the last day with data, not at today', () => {
    const book = new Book()
    book.series(months('2026-09-10', 6), -3000, 'Insurer', 'insurance')
    const result = book.analyse('2026-12-20')
    expect(result.recurring[0]?.state).toBe('active')
    expect(byKind(result.alerts, 'missed')).toEqual([])
    expect(byKind(result.alerts, 'stale')).toHaveLength(1)
  })

  it('keeps the key as new occurrences arrive', () => {
    const book = new Book()
    book.series(months('2026-09-05', 3), -1599, 'Streamly', 'subscriptions')
    const first = book.analyse('2026-09-10')
    book.series(['2026-10-05', '2026-11-05'], -1599, 'Streamly', 'subscriptions')
    const second = book.analyse('2026-11-10')
    expect(second.recurring[0]?.key).toBe(first.recurring[0]?.key)
    expect(second.recurring[0]?.occurrences).toBe(5)
  })

  it('keeps the stored id, and a series the user ignored stays ignored', () => {
    const book = new Book()
    book.series(months('2026-09-10', 6), -3000, 'Insurer', 'insurance')
    book.anchor('2026-10-20', 100000)
    const first = book.analyse('2026-10-20')
    expect(byKind(first.alerts, 'missed')).toHaveLength(1)
    const key = first.recurring[0]?.key as string
    const ignored = book.analyse('2026-10-20', { existingRecurring: [stored(first, key, { state: 'ignored' })] })
    expect(ignored.recurring[0]).toMatchObject({ key, state: 'ignored', id: stored(first, key).id })
    expect(byKind(ignored.alerts, 'missed')).toEqual([])
    expect(ignored.estimate.lines.find((l) => l.category === 'insurance')?.fixedMinor ?? 0).toBe(0)
  })

  it('raises a missed alert for income, at a lower severity', () => {
    const book = new Book()
    book.series(months('2026-10-28', 6), 250000, 'Acme Payroll', 'income')
    book.anchor('2026-12-05', 100000)
    const [missed] = byKind(book.analyse('2026-12-05').alerts, 'missed')
    expect(missed).toMatchObject({ severity: 'info', amountMinor: 250000, expectedDate: '2026-11-28', occurrences: 6 })
  })

  it('gives a weekly payment two days of grace', () => {
    const book = new Book()
    book.series(everyDays('2026-11-30', 7, 6), -1200, 'Cleaner', 'other')
    book.anchor('2026-12-09', 100000)
    expect(book.analyse('2026-12-09').recurring[0]?.state).toBe('active')
    book.anchor('2026-12-10', 100000)
    expect(book.analyse('2026-12-10').recurring[0]?.state).toBe('overdue')
  })

  it('names the missed occurrence in the key, so the next miss is a new alert', () => {
    const book = new Book()
    book.series(months('2026-09-10', 6), -3000, 'Insurer', 'insurance')
    book.anchor('2026-10-20', 100000)
    const [first] = byKind(book.analyse('2026-10-20').alerts, 'missed')
    // The key names the last payment before the miss.
    expect(first?.key).toBe(`missed:${book.transactions.find((t) => t.date === '2026-09-10')?.id}`)
    book.anchor('2026-10-25', 100000)
    const [again] = byKind(book.analyse('2026-10-25').alerts, 'missed')
    expect(again?.key).toBe(first?.key)
    book.add('2026-10-22', -3000, 'Insurer', 'insurance')
    book.anchor('2026-11-20', 100000)
    const [next] = byKind(book.analyse('2026-11-20').alerts, 'missed')
    expect(next?.expectedDate).toBe('2026-11-10')
    expect(next?.key).not.toBe(first?.key)
  })

  it('stays the same series when the payment arrives late', () => {
    const book = new Book()
    book.series(months('2026-09-10', 6), -3000, 'Insurer', 'insurance')
    book.add(addDays('2026-10-10', 8), -3000, 'Insurer', 'insurance')
    book.anchor('2026-10-20', 100000)
    const result = book.analyse('2026-10-20')
    expect(result.recurring[0]).toMatchObject({ occurrences: 7, nextExpectedDate: '2026-11-10', state: 'active' })
    expect(byKind(result.alerts, 'missed')).toEqual([])
  })
})
