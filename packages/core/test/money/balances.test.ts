import { addDays } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import {
  balanceAt,
  BalanceService,
  currentBalance,
  dailyAnchors,
  detectStatementSign,
  findBalanceGaps,
  ledgerOf,
  type AnchorInput,
  type FlowInput,
} from '../../src/money/balances.js'
import { moneyStores, T0, T1, T2 } from './helpers.js'

const tx = (date: string, amountMinor: number): FlowInput => ({ date, amountMinor })
const statement = (date: string, amountMinor: number, createdAt = T0): AnchorInput => ({ date, amountMinor, source: 'statement', createdAt })

const FLOWS = [
  tx('2026-11-05', -50),
  tx('2026-11-12', -100),
  tx('2026-11-15', 200),
  tx('2026-11-18', -30),
  tx('2026-11-20', -20),
  tx('2026-11-25', -40),
]
const ledger = ledgerOf(FLOWS)

describe('ledgerOf', () => {
  it('sums after one day and up to another, whatever the input order', () => {
    const l = ledgerOf([...FLOWS].reverse())
    expect(l.sumBetween('2026-11-05', '2026-11-15')).toBe(100)
    expect(l.sumBetween('2026-11-04', '2026-11-05')).toBe(-50)
    expect(l.sumBetween('2026-11-15', '2026-11-15')).toBe(0)
    expect(l.sumBetween('2026-11-30', '2026-11-01')).toBe(0)
    expect(l.amountsOn('2026-11-20')).toEqual([-20])
  })
})

describe('balanceAt', () => {
  it('is undefined without an anchor', () => {
    expect(balanceAt([], ledger, '2026-11-15')).toBeUndefined()
  })

  it('runs forward from an anchor before the date', () => {
    const b = balanceAt([statement('2026-11-10', 100_000)], ledger, '2026-11-15')
    expect(b?.amountMinor).toBe(100_000 - 100 + 200)
    expect(b?.anchor.date).toBe('2026-11-10')
  })

  it('runs backward from an anchor after the date; the day\'s own transactions are in its end-of-day balance', () => {
    const anchors = [statement('2026-11-10', 100_000)]
    expect(balanceAt(anchors, ledger, '2026-11-05')?.amountMinor).toBe(100_000)
    expect(balanceAt(anchors, ledger, '2026-11-04')?.amountMinor).toBe(100_050)
  })

  it('uses the nearer of the anchors on both sides, the one before on a tie', () => {
    // Consistent anchors: the 20th is the 10th plus what happened between.
    const anchors = [statement('2026-11-10', 100_000), statement('2026-11-20', 100_050)]
    expect(balanceAt(anchors, ledger, '2026-11-14')?.anchor.date).toBe('2026-11-10')
    expect(balanceAt(anchors, ledger, '2026-11-16')?.anchor.date).toBe('2026-11-20')
    expect(balanceAt(anchors, ledger, '2026-11-16')?.amountMinor).toBe(100_100)
    expect(balanceAt(anchors, ledger, '2026-11-15')?.anchor.date).toBe('2026-11-10')
    expect(balanceAt(anchors, ledger, '2026-11-15')?.amountMinor).toBe(100_100)
    expect(currentBalance(anchors, ledger, '2026-11-30')?.amountMinor).toBe(100_010)
  })

  it('takes an anchor of the day as it is, a typed-in one over a statement', () => {
    const anchors: AnchorInput[] = [statement('2026-11-10', 100_000, T2), { date: '2026-11-10', amountMinor: 99_000, source: 'manual', createdAt: T0 }]
    expect(balanceAt(anchors, ledger, '2026-11-10')).toMatchObject({ amountMinor: 99_000, anchor: { source: 'manual' } })
    // Two statements of one day: the latest recorded.
    expect(dailyAnchors([statement('2026-11-10', 1, T1), statement('2026-11-10', 2, T0)])).toEqual([statement('2026-11-10', 1, T1)])
  })
})

describe('findBalanceGaps', () => {
  it('finds nothing when the anchors agree with the transactions', () => {
    expect(findBalanceGaps([statement('2026-11-10', 100_000), statement('2026-11-20', 100_050), statement('2026-11-30', 100_010)], FLOWS)).toEqual([])
    expect(findBalanceGaps([statement('2026-11-10', 100_000)], FLOWS)).toEqual([])
  })

  it('reports anchors that disagree, with the difference', () => {
    const gaps = findBalanceGaps([statement('2026-11-10', 100_000), { ...statement('2026-11-20', 100_000), id: 'b' }], FLOWS)
    expect(gaps).toHaveLength(1)
    expect(gaps[0]).toMatchObject({ fromDate: '2026-11-10', toDate: '2026-11-20', toAnchorId: 'b', expectedMinor: 100_050, actualMinor: 100_000, differenceMinor: -50 })
  })

  it('tolerates a balance taken before its day was over, at either end', () => {
    // The first export ran on the 10th after the -10 and before the -25 of that day, which a
    // later file added.
    const flows = [tx('2026-11-10', -10), tx('2026-11-10', -25), tx('2026-11-15', -100), tx('2026-11-20', -20), tx('2026-11-20', -5)]
    const first = statement('2026-11-10', 1000)
    const fullDay = 1000 - 25 - 100 - 20 - 5
    expect(findBalanceGaps([first, statement('2026-11-20', fullDay)], flows)).toEqual([])
    // The second export too ran part way into its day: before the -5.
    expect(findBalanceGaps([first, statement('2026-11-20', fullDay + 5)], flows)).toEqual([])
    // A missing payment is still seen.
    expect(findBalanceGaps([first, statement('2026-11-20', fullDay - 7)], flows)).toHaveLength(1)
  })

  it('accepts either figure of a day with two statement balances, whatever was imported last', () => {
    // Two exports of the 10th disagree (one is wrong, or taken at another time); the later anchor
    // agrees with one of them.
    const flows = [tx('2026-11-15', -100)]
    const good = statement('2026-11-10', 1000, T0)
    const odd = statement('2026-11-10', 1234, T1)
    const later = statement('2026-11-20', 900)
    expect(findBalanceGaps([good, odd, later], flows)).toEqual([])
    expect(findBalanceGaps([odd, good, later], flows)).toEqual([])
    // A typed-in figure for the day is the only one read.
    expect(findBalanceGaps([good, odd, later, { date: '2026-11-10', amountMinor: 1234, source: 'manual' }], flows)).toHaveLength(1)
  })

  it('estimates the missing period from a stretch without any transaction', () => {
    const flows: FlowInput[] = []
    for (let d = '2026-11-01'; d <= '2026-11-30'; d = addDays(d, 1)) if (d < '2026-11-12' || d > '2026-11-17') flows.push(tx(d, -1000))
    const end = 50_000 - flows.filter((f) => f.date > '2026-11-01').length * 1000 - 6000
    const [gap] = findBalanceGaps([statement('2026-11-01', 50_000), statement('2026-11-30', end)], flows)
    expect(gap).toMatchObject({ differenceMinor: -6000, missingDays: 6, missingFrom: '2026-11-12', missingTo: '2026-11-17' })
  })

  it('otherwise estimates it from the usual daily flow: "about 3 days of transactions"', () => {
    const flows: FlowInput[] = []
    for (let d = '2026-10-01'; d <= '2026-11-30'; d = addDays(d, 1)) flows.push(tx(d, -1000))
    const [gap] = findBalanceGaps([statement('2026-11-10', 50_000), statement('2026-11-20', 50_000 - 10 * 1000 - 3000)], flows)
    expect(gap).toMatchObject({ differenceMinor: -3000, missingDays: 3 })
    expect(gap?.missingFrom).toBeUndefined()
  })
})

describe('credit-card statement balances', () => {
  // The bank writes what is owed as a positive balance; purchases are negative.
  const card = [statement('2026-11-01', 10_000), statement('2026-11-30', 15_000)]
  const purchases = ledgerOf([tx('2026-11-10', -5000)])

  it('detects balances that run the other way', () => {
    expect(detectStatementSign(card, purchases)).toBe(-1)
    expect(detectStatementSign([statement('2026-11-01', -10_000), statement('2026-11-30', -15_000)], purchases)).toBe(1)
    expect(detectStatementSign([statement('2026-11-01', 1)], purchases)).toBeUndefined()
    expect(findBalanceGaps(card, [tx('2026-11-10', -5000)], { statementSign: -1 })).toEqual([])
    expect(findBalanceGaps(card, [tx('2026-11-10', -5000)])).toHaveLength(1)
  })
})

describe('BalanceService', () => {
  it('reads the stored anchors and transactions, corrects a card\'s sign, and records a typed-in balance', () => {
    const s = moneyStores()
    const service = new BalanceService(s)
    const account = s.accounts.create({ name: 'Visa', currency: 'CAD', type: 'credit-card' }, T0)
    expect(service.balanceAt(account.id, '2026-11-30')).toBeUndefined()
    s.transactions.insert({ accountId: account.id, date: '2026-11-10', amountMinor: -5000, description: 'GROCERY', fingerprint: 'f1', source: 'file' }, T0)
    s.anchors.add({ accountId: account.id, date: '2026-11-01', amountMinor: 10_000, source: 'statement' }, T0)
    s.anchors.add({ accountId: account.id, date: '2026-11-30', amountMinor: 15_000, source: 'statement' }, T0)
    expect(service.statementSign(account.id)).toBe(-1)
    expect(service.currentBalance(account.id, '2026-12-05')?.amountMinor).toBe(-15_000)
    expect(service.balanceAt(account.id, '2026-11-09')?.amountMinor).toBe(-10_000)
    expect(service.gaps(account.id)).toEqual([])

    // A typed-in balance for a day wins over the statement and makes a gap visible.
    const manual = service.setManualBalance(account.id, '2026-11-30', -16_000, T1)
    expect(manual?.source).toBe('manual')
    expect(service.balanceAt(account.id, '2026-11-30')?.amountMinor).toBe(-16_000)
    expect(service.gaps(account.id)).toMatchObject([{ fromDate: '2026-11-01', toDate: '2026-11-30', differenceMinor: -1000, currency: 'CAD' }])
    expect(service.setManualBalance('00000000-0000-4000-8000-000000000000', '2026-11-30', 1, T1)).toBeUndefined()
  })
})
