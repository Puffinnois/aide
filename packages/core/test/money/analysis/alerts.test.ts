import { addDays, addMonths, diffDays } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { Book, byKind } from './helpers.js'

const TODAY = '2026-12-10'

/** Everyday card spending from `from` to `to`: one payment a day at one of five shops, 12.00 to 79.00. */
function everyday(book: Book, from: string, to: string): void {
  const shops = ['Corner Grocer', 'Bistro Lumen', 'Paper Co', 'City Pharmacy', 'Kumo Ramen'] as const
  const categories = ['groceries', 'dining', 'shopping', 'health', 'dining'] as const
  for (let d = from, i = 0; d <= to; d = addDays(d, 1), i++) {
    book.add(d, -(1200 + ((i * 3701) % 6700)), shops[i % 5] as string, categories[i % 5])
  }
}

describe('duplicate charge', () => {
  it('flags two identical payments on one day', () => {
    const book = new Book()
    book.add('2026-12-08', -5490, 'Maison Sora', 'dining')
    book.add('2026-12-08', -5490, 'Maison Sora', 'dining')
    const [dup] = byKind(book.analyse(TODAY).alerts, 'duplicate')
    expect(dup).toMatchObject({ count: 2, amountMinor: -5490, date: '2026-12-08', severity: 'warning', suggestDueInDays: 2 })
    expect(dup?.key).toBe(`duplicate:${dup?.transactionIds[0]}`)
  })

  it('flags them two days apart, not three', () => {
    const book = new Book()
    book.add('2026-12-01', -12000, 'Volt Electronics', 'shopping')
    book.add('2026-12-03', -12000, 'Volt Electronics', 'shopping')
    book.add('2026-11-01', -8000, 'Atelier Nord', 'shopping')
    book.add('2026-11-04', -8000, 'Atelier Nord', 'shopping')
    expect(byKind(book.analyse(TODAY).alerts, 'duplicate').map((d) => d.merchant)).toEqual(['Volt Electronics'])
  })

  it('does not flag a refund next to its charge', () => {
    const book = new Book()
    book.add('2026-12-08', -5490, 'Maison Sora', 'dining')
    book.add('2026-12-08', 5490, 'Maison Sora', 'dining')
    expect(byKind(book.analyse(TODAY).alerts, 'duplicate')).toEqual([])
    // A double charge whose extra charge was refunded.
    const refunded = new Book()
    refunded.add('2026-12-02', -5490, 'Maison Sora', 'dining')
    refunded.add('2026-12-02', -5490, 'Maison Sora', 'dining')
    refunded.add('2026-12-06', 5490, 'Maison Sora', 'dining')
    expect(byKind(refunded.analyse(TODAY).alerts, 'duplicate')).toEqual([])
  })

  it('does not flag identical bus fares, small amounts or cash', () => {
    const book = new Book()
    for (let i = 0; i < 4; i++) book.add('2026-12-08', -280, 'City Transit', 'transport')
    for (let i = 0; i < 2; i++) book.add('2026-12-08', -2500, 'Parking Centre', 'transport')
    for (let i = 0; i < 2; i++) book.add('2026-12-07', -450, 'Café Alba', 'dining')
    for (let i = 0; i < 2; i++) book.add('2026-12-07', -6000, 'Cash withdrawal', 'cash', { key: 'cash withdrawal' })
    expect(byKind(book.analyse(TODAY).alerts, 'duplicate')).toEqual([])
  })

  it('does not flag generic merchants, nor a pair the user made before', () => {
    const book = new Book()
    book.add('2026-12-08', -3000, 'Card payment', 'other', { key: 'card payment' })
    book.add('2026-12-08', -3000, 'Card payment', 'other', { key: 'card payment' })
    // Two lunches at the same price, as most weeks.
    for (const d of ['2026-09-14', '2026-10-12', '2026-12-07']) {
      book.add(d, -1450, 'Canteen', 'dining')
      book.add(d, -1450, 'Canteen', 'dining')
    }
    expect(byKind(book.analyse(TODAY).alerts, 'duplicate')).toEqual([])
  })

  it('does not flag occurrences of a weekly series, and ignores pairs older than 45 days', () => {
    const book = new Book()
    for (let i = 0; i < 6; i++) book.add(addDays('2026-12-07', -7 * i), -1500, 'Veg Box', 'groceries')
    book.add('2026-12-07', -1500, 'Veg Box', 'groceries')
    book.add('2026-10-01', -9900, 'Old Shop', 'shopping')
    book.add('2026-10-01', -9900, 'Old Shop', 'shopping')
    expect(byKind(book.analyse(TODAY).alerts, 'duplicate')).toEqual([])
  })
})

describe('unfamiliar payment', () => {
  it('flags a large payment to a new merchant, measured against the user’s own spending', () => {
    const book = new Book()
    everyday(book, '2026-06-01', TODAY)
    book.add('2026-12-08', -24900, 'CRYPTOVLT*ONLINE', 'other')
    const result = book.analyse(TODAY)
    const [sus] = byKind(result.alerts, 'unfamiliar')
    expect(sus).toMatchObject({ merchant: 'CRYPTOVLT*ONLINE', amountMinor: -24900, severity: 'critical', date: '2026-12-08' })
    expect(sus?.key).toBe(`unfamiliar:${sus?.transactionIds[0]}`)
    // The 95th percentile of 12.00..79.00.
    expect(sus?.usualMinor).toBeLessThan(-7000)
    expect(sus?.usualMinor).toBeGreaterThan(-8000)
  })

  it('keeps flagging the same payment as days pass, until it is 45 days old', () => {
    const book = new Book()
    everyday(book, '2026-06-01', TODAY)
    book.add('2026-12-08', -24900, 'CRYPTOVLT*ONLINE', 'other')
    const keys = (today: string) => byKind(book.analyse(today).alerts, 'unfamiliar').map((a) => a.key)
    const now = keys(TODAY)
    expect(now).toHaveLength(1)
    expect(keys('2027-01-10')).toEqual(now)
    expect(keys('2027-01-22')).toEqual(now)
    expect(keys('2027-01-23')).toEqual([])
  })

  it('does not flag a modest new merchant, nor a known one, nor rent, transfers or generic payments', () => {
    const book = new Book()
    everyday(book, '2026-06-01', TODAY)
    book.add('2026-12-05', -9000, 'New Bistro', 'dining') // above the percentile, not 1.5 times it
    book.add('2026-12-06', -50000, 'Paper Co', 'shopping') // known merchant
    book.add('2026-12-07', -90000, 'New Landlord', 'rent')
    book.add('2026-12-07', -70000, 'Savings', 'transfers')
    book.add('2026-12-08', -60000, 'Card payment', 'other', { key: 'card payment' })
    expect(byKind(book.analyse(TODAY).alerts, 'unfamiliar')).toEqual([])
  })

  it('scales with the user’s spending rather than a fixed figure', () => {
    const book = new Book()
    // Someone whose everyday payments run to 600.00.
    for (let d = '2026-06-01', i = 0; d <= TODAY; d = addDays(d, 1), i++) book.add(d, -(20000 + ((i * 7919) % 40000)), `Shop ${i % 6}`, 'shopping')
    book.add('2026-12-08', -30000, 'New Shop', 'shopping')
    expect(byKind(book.analyse(TODAY).alerts, 'unfamiliar')).toEqual([])
  })

  it('does not flag every merchant on the first import of three months', () => {
    const book = new Book()
    everyday(book, '2026-09-10', TODAY)
    // Large payments early in the history, to merchants never seen again.
    book.add('2026-09-20', -40000, 'Furniture World', 'shopping')
    book.add('2026-11-01', -35000, 'Airline', 'transport')
    const result = book.analyse(TODAY)
    expect(byKind(result.alerts, 'unfamiliar')).toEqual([])
  })

  it('is skipped, with a note, when there is too little history', () => {
    const book = new Book()
    everyday(book, '2026-11-01', TODAY)
    book.add('2026-12-08', -50000, 'CRYPTOVLT*ONLINE', 'other')
    const result = book.analyse(TODAY)
    expect(byKind(result.alerts, 'unfamiliar')).toEqual([])
    expect(result.notes).toContainEqual({ code: 'unfamiliar-skipped' })
  })
})

describe('low balance', () => {
  function rentBook(balance: number): Book {
    const book = new Book()
    for (let i = 0; i < 6; i++) book.add(addMonths('2026-12-01', -i), -95000, 'Landlord', 'rent')
    for (let i = 0; i < 6; i++) book.add(addMonths('2026-11-25', -i), 250000, 'Acme Payroll', 'income')
    book.anchor(TODAY, balance)
    return book
  }

  it('warns under the buffer, with the rent as cause, under one key per account', () => {
    const result = rentBook(100000).analyse('2026-12-28', { settings: { safetyBufferMinor: 20000 } })
    const [low] = byKind(result.alerts, 'low-balance')
    expect(low).toMatchObject({ severity: 'warning', date: '2027-01-01', balanceMinor: 5000, bufferMinor: 20000, currency: 'EUR', suggestDueInDays: 3 })
    expect(low?.cause).toMatchObject({ label: 'Landlord', amountMinor: -95000 })
    const rent = result.recurring.find((s) => s.merchantName === 'Landlord')
    expect(low?.key).toBe('low-balance')
    expect(low?.causeRecurringKey).toBe(rent?.key)
    // A month on, next month's rent is the cause and the low point has moved: still the same key.
    const later = byKind(rentBook(100000).analyse('2027-01-28', { settings: { safetyBufferMinor: 200000 } }).alerts, 'low-balance')[0]
    expect(later?.date).not.toBe(low?.date)
    expect(later?.key).toBe(low?.key)
  })

  it('is critical below zero', () => {
    const [low] = byKind(rentBook(50000).analyse('2026-12-28', { settings: { safetyBufferMinor: 0 } }).alerts, 'low-balance')
    expect(low).toMatchObject({ severity: 'critical', balanceMinor: -45000 })
  })

  it('is skipped with a note when there is no balance, the other checks still running', () => {
    const book = rentBook(0)
    book.anchors.length = 0
    book.add('2026-12-27', -5490, 'Maison Sora', 'dining')
    book.add('2026-12-27', -5490, 'Maison Sora', 'dining')
    const result = book.analyse('2026-12-28', { settings: { safetyBufferMinor: 1_000_000 } })
    expect(result.forecast).toBeNull()
    expect(result.notes).toContainEqual({ code: 'no-balance' })
    expect(byKind(result.alerts, 'low-balance')).toEqual([])
    expect(byKind(result.alerts, 'duplicate')).toHaveLength(1)
    expect(result.recurring).toHaveLength(2)
    expect(result.estimate.incomeMinor).toBe(250000)
  })

  it('is skipped with a note for a credit card', () => {
    const result = rentBook(-50000).analyse('2026-12-28', {
      account: { id: '00000000-0000-4000-8000-00000000a000', currency: 'EUR', type: 'credit-card' },
      settings: { safetyBufferMinor: 0 },
    })
    expect(result.forecast).toBeNull()
    expect(result.notes).toContainEqual({ code: 'credit-card' })
  })
})

describe('stale data', () => {
  it('flags an account with daily activity and no data for over three weeks', () => {
    const book = new Book()
    everyday(book, '2026-08-01', '2026-11-10')
    expect(byKind(book.analyse('2026-12-01').alerts, 'stale')).toEqual([])
    const [stale] = byKind(book.analyse('2026-12-02').alerts, 'stale')
    expect(stale).toMatchObject({ key: 'stale', lastDate: '2026-11-10', rhythmDays: 1, severity: 'info' })
    // Same condition, same key, a week later.
    expect(byKind(book.analyse('2026-12-09').alerts, 'stale')[0]?.key).toBe(stale?.key)
    // An old export arrives and leaves the account stale: still the same problem, the same key.
    book.add('2026-11-12', -1000, 'Corner Grocer', 'groceries')
    expect(byKind(book.analyse('2026-12-09').alerts, 'stale')[0]).toMatchObject({ key: 'stale', lastDate: '2026-11-12' })
  })

  it('waits three times the usual spacing on a quiet account', () => {
    const book = new Book()
    for (let i = 0; i < 8; i++) book.add(addMonths('2026-11-30', -i), 120, 'Interest', 'income', { key: 'interest' })
    // Spacing about 31 days: stale after 93.
    expect(byKind(book.analyse('2027-02-28').alerts, 'stale')).toEqual([])
    expect(byKind(book.analyse('2027-03-05').alerts, 'stale')).toMatchObject([{ rhythmDays: 31 }])
  })

  it('counts a newer balance anchor as fresh data', () => {
    const book = new Book()
    everyday(book, '2026-08-01', '2026-11-10')
    book.anchor('2026-12-05', 100000)
    expect(byKind(book.analyse('2026-12-10').alerts, 'stale')).toEqual([])
  })
})

describe('balance gap', () => {
  it('flags anchors the transactions do not explain, under a key that survives a new anchor between them', () => {
    const book = new Book()
    everyday(book, '2026-10-01', '2026-10-31')
    let total = 0
    for (const t of book.transactions) total += t.amountMinor
    // Ten days of November are missing: 300.00 of payments.
    book.anchor('2026-09-30', 500000)
    book.anchor('2026-12-01', 500000 + total - 30000)
    const [gap] = byKind(book.analyse(TODAY).alerts, 'balance-gap')
    expect(gap).toMatchObject({ fromDate: '2026-09-30', toDate: '2026-12-01', differenceMinor: -30000, severity: 'warning' })
    expect(gap?.key).toBe('balance-gap:-30000')
    // A statement balance for 31 October arrives: the gap is now 31 October to 1 December.
    book.anchor('2026-10-31', 500000 + total)
    const [after] = byKind(book.analyse(TODAY).alerts, 'balance-gap')
    expect(after).toMatchObject({ fromDate: '2026-10-31', toDate: '2026-12-01' })
    expect(after?.key).toBe(gap?.key)
    expect(diffDays(after?.toDate ?? '', after?.fromDate ?? '')).toBe(31)
  })
})
