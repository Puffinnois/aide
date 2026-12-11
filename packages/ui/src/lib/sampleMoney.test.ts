import { describe, expect, it } from 'vitest'
import {
  AccountListSchema,
  AlertListSchema,
  CombinedEstimateResponseSchema,
  ForecastResponseSchema,
  MerchantPageSchema,
  RecurringListSchema,
  TransactionPageSchema,
} from '@aide/shared'
import { buildAlerts, buildForecast, detectRecurring } from './finance'
import { SAMPLE_BALANCE, sampleTransactions } from './sampleBank'
import { todayIso } from './dates'
import { buildSampleBank, EMPTY_OVERLAY, sampleUuid, SAMPLE_ACCOUNT_ID, type SampleOverlay } from './sampleMoney'
import { transactionCategoryUndo, merchantCategoryUndo } from './moneyModel'

// The store's sample data, computed as store.tsx does.
const txns = sampleTransactions()
const recurring = detectRecurring(txns)
const forecast = buildForecast(txns, recurring, SAMPLE_BALANCE)
const alerts = buildAlerts(txns, recurring, forecast, 400)
const bank = (overlay: SampleOverlay = EMPTY_OVERLAY, dismissed: string[] = []) =>
  buildSampleBank({
    today: todayIso(),
    currency: 'EUR',
    txns,
    balance: SAMPLE_BALANCE,
    recurring,
    forecast,
    alerts,
    dismissed,
    overlay,
    names: { account: 'Current account', institution: 'Sample bank' },
  })

describe('sample adapter', () => {
  it('answers in exactly the shapes of the core’s responses', () => {
    const b = bank()
    expect(() => AccountListSchema.parse(b.accounts)).not.toThrow()
    expect(() => CombinedEstimateResponseSchema.parse(b.estimate)).not.toThrow()
    expect(() => AlertListSchema.parse(b.alerts)).not.toThrow()
    expect(() => RecurringListSchema.parse(b.recurring)).not.toThrow()
    expect(() => ForecastResponseSchema.parse(b.forecast(SAMPLE_ACCOUNT_ID))).not.toThrow()
    expect(() => TransactionPageSchema.parse(b.transactions({ limit: 25 }))).not.toThrow()
    expect(() => MerchantPageSchema.parse(b.merchants({ q: 'market' }))).not.toThrow()
    // Strict parsing would drop unknown keys: the adapter adds none.
    expect(AccountListSchema.parse(b.accounts)).toEqual(b.accounts)
    expect(TransactionPageSchema.parse(b.transactions({ limit: 5 }))).toEqual(b.transactions({ limit: 5 }))
  })

  it('carries every sample alert kind over, dismissed ones included', () => {
    const first = alerts[0]
    const b = bank(EMPTY_OVERLAY, [first.id])
    expect(b.alerts.items).toHaveLength(alerts.length)
    const dismissed = b.alerts.items.filter((a) => a.status === 'dismissed')
    expect(dismissed).toHaveLength(1)
    expect(b.sampleAlertId(dismissed[0].id)).toBe(first.id)
    expect(new Set(b.alerts.items.map((a) => a.kind))).toContain('unfamiliar')
  })

  it('totals, sums and pages like the core', () => {
    const b = bank()
    const all = b.transactions({ limit: 1000 })
    const p1 = b.transactions({ limit: 25 })
    const p2 = b.transactions({ limit: 25, offset: 25 })
    expect(p1.total).toBe(all.total)
    expect(p1.items).toEqual(all.items.slice(0, 25))
    expect(p2.items).toEqual(all.items.slice(25, 50))
    expect(p1.combined.outMinor).toBe(all.items.reduce((s, t) => s + Math.min(0, t.amountMinor), 0))
    expect(b.accounts.total.amountMinor).toBe(Math.round(SAMPLE_BALANCE * 100))
    const groceries = b.transactions({ category: 'groceries', limit: 1000 })
    expect(groceries.items.every((t) => t.category === 'groceries')).toBe(true)
  })

  it('applies a category change and its undo', () => {
    const tx = bank().transactions({ limit: 1 }).items[0]
    const changed = bank({ ...EMPTY_OVERLAY, txCategory: { [tx.id]: 'health' } }).transactions({ limit: 1 }).items[0]
    expect(changed).toMatchObject({ category: 'health', categoryByUser: true })
    // Undo withdraws the transaction's own choice: it follows its merchant again.
    expect(transactionCategoryUndo(tx)).toBeNull()
    expect(bank().transactions({ limit: 1 }).items[0]).toEqual(tx)

    const merchantId = tx.merchantId ?? ''
    const before = bank().merchant(merchantId)
    if (!before) throw new Error('expected a merchant')
    const after = bank({ ...EMPTY_OVERLAY, merchantCategory: { [merchantId]: 'shopping' } })
    expect(after.transactions({ merchantId, limit: 100 }).items.every((t) => t.category === 'shopping')).toBe(true)
    expect(merchantCategoryUndo(before)).toBeNull()
  })

  it('merges two merchants, and a detach by key undoes it', () => {
    const b = bank()
    const [a, c] = b.merchants({ limit: 2 }).items
    const merged = bank({ ...EMPTY_OVERLAY, merges: { [c.id]: a.id } })
    expect(merged.merchants({ limit: 1000 }).items.some((m) => m.id === c.id)).toBe(false)
    expect(merged.merchant(a.id)?.aliases).toContain(c.key)
    expect(merged.merchant(a.id)?.transactionCount).toBe(a.transactionCount + c.transactionCount)
    expect(merged.idForKey(c.key)).toBe(c.id)
  })

  it('ignores a series and counts it out of the committed estimate', () => {
    const b = bank()
    const series = b.recurring.items.find((r) => r.lastAmountMinor < 0 && r.state === 'active')
    if (!series) throw new Error('expected a series')
    const after = bank({ ...EMPTY_OVERLAY, ignored: [series.id] })
    expect(after.recurring.items.find((r) => r.id === series.id)?.state).toBe('ignored')
    expect(after.estimate.committedCount).toBe(b.estimate.committedCount - 1)
  })

  it('shifts the forecast by a typed-in balance', () => {
    const b = bank({ ...EMPTY_OVERLAY, balances: { [SAMPLE_ACCOUNT_ID]: { date: todayIso(), amountMinor: 1000 } } })
    expect(b.accounts.items[0].balance).toMatchObject({ amountMinor: 1000, anchorSource: 'manual' })
    const fc = b.forecast(SAMPLE_ACCOUNT_ID).forecast
    expect(fc?.points.find((p) => p.date === fc.today)?.balanceMinor).toBe(1000)
  })

  it('makes stable version-4 ids', () => {
    expect(sampleUuid('x')).toBe(sampleUuid('x'))
    expect(sampleUuid('x')).not.toBe(sampleUuid('y'))
    expect(sampleUuid('x')).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
  })
})
