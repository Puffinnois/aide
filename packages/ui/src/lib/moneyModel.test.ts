import { describe, expect, it } from 'vitest'
import {
  AccountListSchema,
  AlertListSchema,
  CombinedEstimateResponseSchema,
  ForecastResponseSchema,
  TransactionPageSchema,
} from '@aide/shared'
import { i18n } from '../i18n'
import * as rec from './testdata/recorded'
import {
  convertedBalance,
  convertedCurrencies,
  estimateBars,
  forecastBlock,
  hasNext,
  hasPrevious,
  hasShortHistory,
  leftOutAccounts,
  lowestCause,
  merchantCategoryUndo,
  pageRange,
  primaryAccount,
  rangeDates,
  splitAlerts,
  totalSummary,
  transactionCategoryUndo,
  upcomingPoints,
} from './moneyModel'

// The recordings go through the same schemas the client checks responses with.
const accounts = AccountListSchema.parse(rec.accounts)
const norate = AccountListSchema.parse(rec.norateAccounts)

describe('forecast notes', () => {
  it('explains a credit card instead of drawing a forecast', () => {
    const r = ForecastResponseSchema.parse(rec.forecastCard)
    expect(r.forecast).toBeNull()
    expect(forecastBlock(r.notes)).toBe('credit-card')
  })

  it('asks for a balance when the account has none, and says the history is short', () => {
    const r = ForecastResponseSchema.parse(rec.forecastNoBalance)
    expect(r.forecast).toBeNull()
    expect(forecastBlock(r.notes)).toBe('no-balance')
    expect(hasShortHistory(r.notes)).toBe(true)
  })

  it('draws from today on and names the largest recurring payment before the low point', () => {
    const r = ForecastResponseSchema.parse(rec.forecastMain)
    expect(forecastBlock(r.notes)).toBeNull()
    const fc = r.forecast
    if (!fc) throw new Error('expected a forecast')
    const upcoming = upcomingPoints(fc)
    expect(upcoming[0].date).toBe(fc.today)
    expect(upcoming.every((p) => p.date >= fc.today)).toBe(true)
    const cause = lowestCause(fc)
    expect(cause?.amountMinor).toBeLessThan(0)
    expect(cause?.recurringId).toBeDefined()
  })
})

describe('combined total', () => {
  it('names the account left out for want of a balance', () => {
    const out = leftOutAccounts(accounts.total, accounts.items)
    expect(out).toHaveLength(1)
    expect(out[0].reason).toBe('no-balance')
    expect(out[0].name).toBe(accounts.items.find((a) => a.balance === null)?.name)
  })

  it('after a failed rate fetch: the foreign account is left out as no-rate and nothing is converted', () => {
    expect(norate.total.rates).toBeNull()
    const out = leftOutAccounts(norate.total, norate.items)
    expect(out.map((l) => [l.reason, l.currency])).toEqual([['no-rate', 'CAD']])
    expect(convertedCurrencies(norate.total)).toEqual([])
    const tx = TransactionPageSchema.parse(rec.norateTransactions)
    expect(tx.combined.leftOutCurrencies).toEqual(['CAD'])
    const est = CombinedEstimateResponseSchema.parse(rec.norateEstimate)
    expect(est.leftOut.map((l) => l.reason)).toEqual(['no-rate'])
  })

  it('says what the total covers, and gives no figure when nothing is counted', () => {
    const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`
    const counted = (n: number) => ({ accountId: id(n), currency: 'EUR', balanceMinor: 100, amountMinor: 100, converted: false })
    const left = (n: number, reason: 'no-balance' | 'no-rate') => ({ accountId: id(n), currency: 'EUR', reason })
    const sentence = (lng: 'en' | 'fr', total: Parameters<typeof totalSummary>[0]) => {
      const t = i18n.getFixedT(lng)
      return totalSummary(total)
        .map((p) => t(`money.summary.${p.key}`, { amount: '€1.00', count: p.count }))
        .join(' ')
    }
    // The case from the first Windows install: one account, no balance.
    const only = { accounts: [], leftOut: [left(1, 'no-balance')] }
    expect(sentence('en', only)).toBe('No total yet: your account has no balance.')
    expect(sentence('fr', only)).toBe('Pas encore de total : votre compte n’a pas de solde.')
    expect(sentence('en', { accounts: [], leftOut: [left(1, 'no-balance'), left(2, 'no-balance')] })).toBe('No total yet: none of your 2 accounts has a balance.')
    expect(sentence('en', { accounts: [], leftOut: [left(1, 'no-rate'), left(2, 'no-balance')] })).toBe('No total yet: none of your 2 accounts can be counted.')

    const some = { accounts: [counted(1), counted(2)], leftOut: [left(3, 'no-balance')] }
    expect(sentence('en', some)).toBe('€1.00 across 2 accounts. 1 more account has no balance yet.')
    expect(sentence('fr', some)).toBe('€1.00 sur 2 comptes. 1 autre compte n’a pas encore de solde.')
    const mixed = { accounts: [counted(1)], leftOut: [left(2, 'no-balance'), left(3, 'no-balance'), left(4, 'no-rate')] }
    expect(sentence('en', mixed)).toBe('€1.00 across 1 account. 2 more accounts have no balance yet. 1 more account is not counted: its exchange rate is not fetched yet.')
    expect(sentence('fr', mixed)).toBe(
      '€1.00 sur 1 compte. 2 autres comptes n’ont pas encore de solde. 1 autre compte n’est pas compté : son cours de change n’est pas encore récupéré.',
    )
    expect(sentence('en', { accounts: [counted(1)], leftOut: [] })).toBe('€1.00 across 1 account.')
    expect(totalSummary({ accounts: [], leftOut: [] })).toEqual([])
  })

  it('reads the converted figure of a foreign account', () => {
    expect(convertedCurrencies(accounts.total)).toEqual(['CAD'])
    const cad = accounts.items.find((a) => a.currency === 'CAD' && a.balance !== null)
    if (!cad) throw new Error('expected a CAD account')
    expect(convertedBalance(accounts.total, cad.id)).toBeTypeOf('number')
    const eur = accounts.items.find((a) => a.currency === 'EUR')
    expect(convertedBalance(accounts.total, eur?.id ?? '')).toBeUndefined()
  })

  it('opens on the current account in the display currency', () => {
    const p = primaryAccount(accounts.items, 'EUR')
    expect(p?.currency).toBe('EUR')
    expect(p?.type).toBe('checking')
    expect(primaryAccount(accounts.items, 'CAD')?.currency).toBe('CAD')
    expect(primaryAccount(accounts.items, 'CAD')?.type).toBe('checking')
  })
})

describe('paging', () => {
  const p1 = TransactionPageSchema.parse(rec.transactionsPage1)
  const p2 = TransactionPageSchema.parse(rec.transactionsPage2)
  const last = TransactionPageSchema.parse(rec.transactionsLast)

  it('counts the rows on screen from 1', () => {
    expect(pageRange(p1)).toEqual({ from: 1, to: 3, total: p1.total })
    expect(pageRange(p2)).toEqual({ from: 4, to: 6, total: p2.total })
    expect(pageRange(last)).toEqual({ from: last.total - 1, to: last.total, total: last.total })
  })

  it('offers Previous and Next only where there is a page', () => {
    expect([hasPrevious(p1), hasNext(p1)]).toEqual([false, true])
    expect([hasPrevious(p2), hasNext(p2)]).toEqual([true, true])
    expect([hasPrevious(last), hasNext(last)]).toEqual([true, false])
  })

  it('pages do not overlap', () => {
    const ids = new Set(p1.items.map((t) => t.id))
    expect(p2.items.some((t) => ids.has(t.id))).toBe(false)
  })

  it('an empty page shows 0–0', () => {
    expect(pageRange({ offset: 0, total: 0, items: [] })).toEqual({ from: 0, to: 0, total: 0 })
  })
})

describe('undo of a category change', () => {
  it('gives a transaction back its own earlier choice, or withdraws it', () => {
    expect(transactionCategoryUndo({ category: 'groceries', categoryByUser: true })).toBe('groceries')
    expect(transactionCategoryUndo({ category: 'other', categoryByUser: false })).toBeNull()
  })

  it('gives a merchant back the user’s earlier choice, or the rules', () => {
    expect(merchantCategoryUndo({ category: 'dining', categorySource: 'user' })).toBe('dining')
    expect(merchantCategoryUndo({ category: 'dining', categorySource: 'rule' })).toBeNull()
    expect(merchantCategoryUndo({ category: null, categorySource: null })).toBeNull()
  })
})

describe('the rest of the view', () => {
  it('leaves transfers and income out of the estimate bars, largest first', () => {
    const est = CombinedEstimateResponseSchema.parse(rec.estimate)
    const bars = estimateBars([...est.lines, { category: 'transfers', monthlyMinor: 999_999, fixedMinor: 0 }])
    expect(bars.some((b) => b.category === 'transfers')).toBe(false)
    expect(bars[0].fixedPercent + bars[0].dayToDayPercent).toBeCloseTo(100)
    expect(bars.map((b) => b.monthlyMinor)).toEqual([...bars.map((b) => b.monthlyMinor)].sort((a, b) => b - a))
  })

  it('splits open and dismissed alerts, most severe first', () => {
    const list = AlertListSchema.parse(rec.alerts)
    const { open, dismissed } = splitAlerts([...list.items, { ...list.items[0], id: '00000000-0000-4000-8000-000000000001', status: 'dismissed' }])
    expect(open[0].severity).toBe('critical')
    expect(dismissed).toHaveLength(1)
  })

  it('counts date ranges back from today, inclusive', () => {
    expect(rangeDates('30d', '2026-12-11')).toEqual({ from: '2026-11-12', to: '2026-12-11' })
    expect(rangeDates('12m', '2026-12-11')).toEqual({ from: '2025-12-12', to: '2026-12-11' })
    expect(rangeDates('all', '2026-12-11')).toEqual({})
  })
})
