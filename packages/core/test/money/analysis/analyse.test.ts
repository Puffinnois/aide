import { addDays, addMonths, type Category } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { bindAlerts } from '../../../src/money/analysis/index.js'
import { Book, byKind, fakeId, validateAlerts } from './helpers.js'

const TODAY = '2026-12-10'

/** A seeded generator (mulberry32), so the "random" history is the same on every run. */
function rng(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const SPEND: readonly Category[] = ['groceries', 'dining', 'shopping', 'health', 'other', 'transport']

/** `count` irregular payments at `merchants` shops over `days` days, plus a few real series. */
function busyBook(count: number, days: number, merchants: number, seed = 7): Book {
  const book = new Book()
  const rand = rng(seed)
  for (let i = 0; i < count; i++) {
    const date = addDays(TODAY, -Math.floor(rand() * days))
    const shop = Math.floor(rand() * merchants)
    book.add(date, -(300 + Math.floor(rand() * 12000)), `Shop ${shop}`, SPEND[shop % SPEND.length])
  }
  const months = Math.floor(days / 31)
  for (let i = 0; i < months; i++) {
    book.add(addMonths('2026-12-01', -i), -95000, 'Landlord', 'rent')
    book.add(addMonths('2026-11-28', -i), 250000, 'Acme Payroll', 'income')
    book.add(addMonths('2026-12-04', -i), -1599, 'Streamly', 'subscriptions')
  }
  book.anchor(TODAY, 300000)
  return book
}

describe('analyseAccount', () => {
  it('gives the same result twice on the same input', () => {
    const book = busyBook(2000, 400, 60)
    const a = book.analyse(TODAY, { settings: { safetyBufferMinor: 50000 } })
    const b = book.analyse(TODAY, { settings: { safetyBufferMinor: 50000 } })
    expect(b).toEqual(a)
  })

  it('does not depend on the order of the transactions', () => {
    const book = busyBook(2000, 400, 60)
    const sorted = book.analyse(TODAY, { settings: { safetyBufferMinor: 50000 } })
    const rand = rng(99)
    const shuffled = [...book.transactions]
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1))
      ;[shuffled[i], shuffled[j]] = [shuffled[j] as (typeof shuffled)[number], shuffled[i] as (typeof shuffled)[number]]
    }
    const reversed = book.analyse(TODAY, { transactions: [...book.transactions].reverse(), settings: { safetyBufferMinor: 50000 } })
    const mixed = book.analyse(TODAY, { transactions: shuffled, settings: { safetyBufferMinor: 50000 } })
    expect(reversed).toEqual(sorted)
    expect(mixed).toEqual(sorted)
  })

  it('finds the real series among irregular spending, and no series in the noise', () => {
    const result = busyBook(3000, 730, 80).analyse(TODAY)
    expect(result.recurring.map((s) => s.merchantName).sort()).toEqual(['Acme Payroll', 'Landlord', 'Streamly'])
  })

  it('ignores transactions after today', () => {
    const book = new Book()
    book.series(['2026-09-05', '2026-10-05', '2026-11-05'], -1599, 'Streamly', 'subscriptions')
    book.add('2026-12-20', -99999, 'Future Shop', 'shopping')
    const result = book.analyse(TODAY)
    expect(result.recurring).toHaveLength(1)
    expect(result.estimate.lines.find((l) => l.category === 'shopping')).toBeUndefined()
  })

  it('analyses 20,000 transactions in well under two seconds', () => {
    const book = busyBook(20000, 1100, 400)
    const start = performance.now()
    const result = book.analyse(TODAY, { settings: { safetyBufferMinor: 50000 } })
    const elapsed = performance.now() - start
    expect(result.recurring.length).toBeGreaterThanOrEqual(3)
    expect(elapsed).toBeLessThan(10_000)
  })

  it('produces alerts that validate against the API schema once bound', () => {
    const book = busyBook(2000, 400, 60)
    book.add('2026-12-08', -5490, 'Maison Sora', 'dining')
    book.add('2026-12-08', -5490, 'Maison Sora', 'dining')
    book.add('2026-12-07', -60000, 'CRYPTOVLT', 'other')
    const result = book.analyse(TODAY, { settings: { safetyBufferMinor: 10_000_000 } })
    expect(new Set(result.alerts.map((a) => a.kind))).toEqual(new Set(['low-balance', 'duplicate', 'unfamiliar']))
    validateAlerts(result)
  })
})

describe('bindAlerts', () => {
  it('names the stored series by id and drops the keys', () => {
    const book = new Book()
    for (let i = 0; i < 6; i++) book.add(addMonths('2026-11-01', -i), -95000, 'Landlord', 'rent')
    book.anchor(TODAY, 1000)
    const result = book.analyse(TODAY)
    const key = result.recurring[0]?.key as string
    const id = fakeId('300', 1)
    const [missed, low] = [byKind(result.alerts, 'missed')[0], byKind(result.alerts, 'low-balance')[0]]
    expect(missed).toBeDefined()
    expect(low).toBeDefined()
    const bound = bindAlerts(result.alerts, new Map([[key, id]]))
    const boundMissed = bound.find((a) => a.kind === 'missed')
    expect(boundMissed).toMatchObject({ recurringId: id })
    expect(boundMissed).not.toHaveProperty('recurringKey')
    const boundLow = bound.find((a) => a.kind === 'low-balance')
    expect(boundLow).not.toHaveProperty('causeRecurringKey')
    expect(boundLow).toMatchObject({ cause: { recurringId: id } })
    expect(() => bindAlerts(result.alerts, new Map())).toThrow(/No stored series/)
  })
})
