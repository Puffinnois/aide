import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { buildAlerts, buildForecast, detectRecurring } from './finance'
import { SAMPLE_BALANCE, sampleTransactions } from './sampleBank'
import type { Alert, Txn } from './types'

beforeAll(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 10, 12))
})
afterAll(() => {
  vi.useRealTimers()
})

function alertsFor(txns: Txn[], buffer: number, balance = SAMPLE_BALANCE): Alert[] {
  const recurring = detectRecurring(txns)
  return buildAlerts(txns, recurring, buildForecast(txns, recurring, balance), buffer)
}

const byKind = <K extends Alert['kind']>(alerts: Alert[], kind: K) =>
  alerts.filter((a): a is Extract<Alert, { kind: K }> => a.kind === kind)

describe('buildAlerts on the sample feed', () => {
  const alerts = alertsFor(sampleTransactions(), 250)

  it('returns data, ordered by severity, without any text', () => {
    const order = { critical: 0, warning: 1, info: 2 }
    const ranks = alerts.map((a) => order[a.severity])
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b))
    for (const a of alerts) expect(a).not.toHaveProperty('title')
  })

  it('flags the unfamiliar one-off payment', () => {
    const [sus] = byKind(alerts, 'suspicious')
    expect(sus).toMatchObject({ severity: 'critical', merchant: 'CRYPTOVLT*ONLINE VILNIUS', amount: 249, suggestDueInDays: 0 })
    expect(sus.txnIds).toHaveLength(1)
  })

  it('flags the duplicate charge once, with both transactions', () => {
    const dup = byKind(alerts, 'duplicate')
    expect(dup).toHaveLength(1)
    expect(dup[0]).toMatchObject({ merchant: 'Maison Sora', amount: 54.9, count: 2 })
    expect(dup[0].txnIds).toHaveLength(2)
  })

  it('flags the missed insurance premium', () => {
    const [missed] = byKind(alerts, 'missed')
    expect(missed).toMatchObject({ merchant: 'Aegis Insurance', amount: 46.2, overdueDays: 4 })
    expect(missed.months).toBeGreaterThanOrEqual(3)
  })

  it('reports the price rise with both amounts positive', () => {
    const [price] = byKind(alerts, 'price-change')
    expect(price).toMatchObject({ severity: 'info', merchant: 'Streamly', amount: 15.99, previous: 13.49 })
    expect(price.suggestDueInDays).toBeUndefined()
  })
})

describe('low-balance alert', () => {
  it('warns when the projection dips under the buffer but stays positive', () => {
    const [low] = byKind(alertsFor(sampleTransactions(), 1_000_000), 'low-balance')
    expect(low.severity).toBe('warning')
    expect(low.balance).toBeGreaterThanOrEqual(0)
    expect(low.buffer).toBe(1_000_000)
    expect(low.days).toBeGreaterThan(0)
    expect(low.cause?.amount).toBeGreaterThan(0)
  })

  it('is critical when the account is projected to go overdrawn', () => {
    const [low] = byKind(alertsFor(sampleTransactions(), 0, 100), 'low-balance')
    expect(low).toMatchObject({ severity: 'critical' })
    expect(low.balance).toBeLessThan(0)
  })

  it('is absent when the projection stays above the buffer', () => {
    expect(byKind(alertsFor(sampleTransactions(), 0, 1_000_000), 'low-balance')).toHaveLength(0)
  })
})
