// The prototype's tests (packages/ui/src/lib/finance.test.ts), ported, and its sample data
// (packages/ui/src/lib/sampleBank.ts) re-created with a fixed `today` and integer amounts. The
// prototype run on the same data, with its clock fixed to 2026-12-10, raises:
//   suspicious  CRYPTOVLT*ONLINE VILNIUS 249        (here: unfamiliar)
//   low-balance 2026-12-12, warning, cause Belmont Property Mgmt 1180 (buffer 250)
//   missed      Aegis Insurance 46.20, 4 days late, 6 occurrences
//   duplicate   Maison Sora 54.90 x2
//   price       Streamly 15.99, was 13.49
// Intended differences, each asserted below:
// - `suspicious` is now `unfamiliar` and carries the usual single payment for comparison.
// - The overdue insurance premium is assumed to still come (tomorrow) in the projection, so the
//   low point is 46.20 lower than the prototype's; the date and cause are the same.
// - The missed alert carries the expected date instead of "days overdue" (the interface
//   computes that from today) and, like every alert, amounts signed like transactions.
// - The monthly estimate leaves out the one-off 249 payment as an outlier.
import { addDays, addMonths, type Category } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { Book, byKind, validateAlerts } from './helpers.js'

const TODAY = '2026-12-10'
const SAMPLE_BALANCE = 156018

function rng(seed: number): () => number {
  let a = seed
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

interface Fixed {
  merchant: string
  category: Category
  amount: number
  offset: number
  jitter?: number
  skipLatest?: boolean
  latestAmount?: number
}

const FIXED: Fixed[] = [
  { merchant: 'Northwind Labs Payroll', category: 'income', amount: 315000, offset: 3 },
  { merchant: 'Belmont Property Mgmt', category: 'rent', amount: -118000, offset: 1 },
  { merchant: 'Metro Transit Pass', category: 'transport', amount: -8600, offset: 1 },
  { merchant: 'Hydro Power', category: 'utilities', amount: -7400, offset: -9, jitter: 3 },
  { merchant: 'Fibra Internet', category: 'utilities', amount: -3999, offset: -12 },
  { merchant: 'Koa Mobile', category: 'utilities', amount: -1999, offset: 6 },
  { merchant: 'Aegis Insurance', category: 'insurance', amount: -4620, offset: -4, skipLatest: true },
  { merchant: 'Pulse Fitness', category: 'subscriptions', amount: -3490, offset: -20 },
  { merchant: 'Streamly', category: 'subscriptions', amount: -1349, offset: -6, latestAmount: -1599 },
  { merchant: 'Tonal Music', category: 'subscriptions', amount: -1099, offset: 10 },
  { merchant: 'Nimbus Cloud 200GB', category: 'subscriptions', amount: -299, offset: -15 },
]

const VARIABLE: { category: Category; p: number; min: number; max: number; merchants: string[] }[] = [
  { category: 'groceries', p: 0.33, min: 24, max: 86, merchants: ['Greenleaf Market', 'Marché Central', 'Corner Grocer'] },
  { category: 'dining', p: 0.22, min: 9, max: 48, merchants: ['Bistro Lumen', 'Kumo Ramen', 'Café Alba', 'Taco Verde'] },
  { category: 'transport', p: 0.08, min: 11, max: 38, merchants: ['Glide Rides', 'Station Fuel'] },
  { category: 'shopping', p: 0.06, min: 20, max: 135, merchants: ['Atelier Nord', 'Volt Electronics', 'Paper & Co'] },
  { category: 'other', p: 0.04, min: 8, max: 60, merchants: ['City Pharmacy', 'Postal Service'] },
]

/** sampleBank.ts with `today` fixed; the random draws happen in the same order, so the data is the same. */
function sampleBook(balance = SAMPLE_BALANCE): Book {
  const book = new Book()
  const rand = rng(20261130)
  const rows: { date: string; merchant: string; category: Category; amount: number }[] = []
  for (const f of FIXED) {
    const anchor = addDays(TODAY, f.offset)
    for (let k = f.offset > 0 ? 1 : 0; k <= 6; k++) {
      const latest = k === 0
      if (latest && f.skipLatest) continue
      let amount = latest && f.latestAmount ? f.latestAmount : f.amount
      if (f.jitter) amount += Math.round((rand() - 0.5) * 2 * f.jitter * 100)
      rows.push({ date: addMonths(anchor, -k), merchant: f.merchant, category: f.category, amount })
    }
  }
  for (let d = 185; d >= 0; d--) {
    const date = addDays(TODAY, -d)
    for (const v of VARIABLE) {
      if (rand() < v.p) {
        const amount = -Math.round((v.min + rand() * (v.max - v.min)) * 100)
        const merchant = v.merchants[Math.floor(rand() * v.merchants.length)] as string
        rows.push({ date, merchant, category: v.category, amount })
      }
    }
  }
  rows.push({ date: addDays(TODAY, -2), merchant: 'CRYPTOVLT*ONLINE VILNIUS', category: 'other', amount: -24900 })
  rows.push({ date: addDays(TODAY, -1), merchant: 'Maison Sora', category: 'dining', amount: -5490 })
  rows.push({ date: addDays(TODAY, -1), merchant: 'Maison Sora', category: 'dining', amount: -5490 })
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  for (const r of rows) book.add(r.date, r.amount, r.merchant, r.category)
  book.anchor(TODAY, balance)
  return book
}

function analyse(buffer: number, balance = SAMPLE_BALANCE) {
  return sampleBook(balance).analyse(TODAY, { settings: { safetyBufferMinor: buffer } })
}

describe('the prototype sample feed', () => {
  const result = analyse(25000)
  const { alerts } = result

  it('has the 194 transactions the prototype generates', () => {
    expect(sampleBook().transactions).toHaveLength(194)
  })

  it('returns data, ordered by severity, without any text', () => {
    const order = { critical: 0, warning: 1, info: 2 }
    const ranks = alerts.map((a) => order[a.severity])
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b))
    for (const a of alerts) expect(a).not.toHaveProperty('title')
    validateAlerts(result)
  })

  it('raises the same alerts as the prototype, kind for kind', () => {
    expect(alerts.map((a) => a.kind).sort()).toEqual(['duplicate', 'low-balance', 'missed', 'price-change', 'unfamiliar'])
  })

  it('flags the unfamiliar one-off payment', () => {
    const [sus] = byKind(alerts, 'unfamiliar')
    expect(sus).toMatchObject({ severity: 'critical', merchant: 'CRYPTOVLT*ONLINE VILNIUS', amountMinor: -24900, suggestDueInDays: 0 })
    expect(sus?.transactionIds).toHaveLength(1)
    expect(sus?.usualMinor).toBeLessThan(0)
  })

  it('flags the duplicate charge once, with both transactions', () => {
    const dup = byKind(alerts, 'duplicate')
    expect(dup).toHaveLength(1)
    expect(dup[0]).toMatchObject({ merchant: 'Maison Sora', amountMinor: -5490, count: 2, date: '2026-12-09' })
    expect(dup[0]?.transactionIds).toHaveLength(2)
  })

  it('flags the missed insurance premium', () => {
    const [missed] = byKind(alerts, 'missed')
    expect(missed).toMatchObject({ merchant: 'Aegis Insurance', amountMinor: -4620, expectedDate: '2026-12-06', occurrences: 6, severity: 'warning' })
  })

  it('reports the price rise', () => {
    const [price] = byKind(alerts, 'price-change')
    expect(price).toMatchObject({ severity: 'info', merchant: 'Streamly', amountMinor: -1599, previousMinor: -1349, date: '2026-12-04' })
    expect(price?.suggestDueInDays).toBeUndefined()
  })

  it('warns of the low point two days out, caused by the rent', () => {
    const [low] = byKind(alerts, 'low-balance')
    expect(low).toMatchObject({ severity: 'warning', date: '2026-12-12', bufferMinor: 25000, suggestDueInDays: 1 })
    expect(low?.cause).toMatchObject({ label: 'Belmont Property Mgmt', amountMinor: -118000 })
    // The prototype's low point was 230.50; the overdue premium (46.20) is now assumed to come.
    expect(low?.balanceMinor).toBeGreaterThan(23050 - 4620 - 1000)
    expect(low?.balanceMinor).toBeLessThan(23050 - 4620 + 1000)
  })

  it('finds the eleven monthly series the prototype finds', () => {
    expect(result.recurring.map((s) => s.merchantName).sort()).toEqual(
      [
        'Aegis Insurance', 'Belmont Property Mgmt', 'Fibra Internet', 'Hydro Power', 'Koa Mobile', 'Metro Transit Pass',
        'Nimbus Cloud 200GB', 'Northwind Labs Payroll', 'Pulse Fitness', 'Streamly', 'Tonal Music',
      ].sort(),
    )
    expect(new Set(result.recurring.map((s) => s.cadence))).toEqual(new Set(['monthly']))
    expect(result.recurring.find((s) => s.merchantName === 'Hydro Power')?.amountKind).toBe('variable')
    expect(result.recurring.find((s) => s.merchantName === 'Aegis Insurance')?.state).toBe('overdue')
  })

  it('estimates the month: committed payments plus the average of the rest', () => {
    const { estimate } = result
    expect(estimate.incomeMinor).toBe(315000)
    const rent = estimate.lines.find((l) => l.category === 'rent')
    expect(rent).toEqual({ category: 'rent', monthlyMinor: 118000, fixedMinor: 118000 })
    expect(estimate.lines.find((l) => l.category === 'subscriptions')).toMatchObject({ fixedMinor: 1599 + 3490 + 1099 + 299 })
    expect(estimate.spendMinor).toBe(estimate.lines.reduce((s, l) => s + l.monthlyMinor, 0))
    // The prototype's "Other" line was 153.36, a third of it the one-off 249: left out here.
    const other = estimate.lines.find((l) => l.category === 'other')?.monthlyMinor ?? 0
    expect(other).toBeLessThan(15336 - 5000)
  })
})

describe('low-balance alert (prototype tests)', () => {
  it('warns when the projection dips under the buffer but stays positive', () => {
    const [low] = byKind(analyse(100_000_000).alerts, 'low-balance')
    expect(low?.severity).toBe('warning')
    expect(low?.balanceMinor).toBeGreaterThanOrEqual(0)
    expect(low?.bufferMinor).toBe(100_000_000)
    expect(low?.date > TODAY).toBe(true)
    expect(low?.cause?.amountMinor).toBeLessThan(0)
  })

  it('is critical when the account is projected to go overdrawn', () => {
    const [low] = byKind(analyse(0, 10000).alerts, 'low-balance')
    expect(low).toMatchObject({ severity: 'critical' })
    expect(low?.balanceMinor).toBeLessThan(0)
  })

  it('is absent when the projection stays above the buffer', () => {
    expect(byKind(analyse(0, 100_000_000).alerts, 'low-balance')).toHaveLength(0)
  })
})
