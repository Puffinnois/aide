// planAlerts on its own: the lifecycle table in alerts/lifecycle.ts, row by row.
import type { Alert, AlertStatus } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { findingOf, planAlerts } from '../../../src/money/alerts/index.js'
import type { NewAlert } from '../../../src/money/stores/index.js'

const ACCOUNT = '00000000-0000-4000-8000-00000000a000'
const T = '2026-12-10T08:00:00.000Z'

function low(balanceMinor: number, extra: Partial<NewAlert> = {}): NewAlert {
  return {
    accountId: ACCOUNT,
    kind: 'low-balance',
    key: 'low-balance',
    severity: balanceMinor < 0 ? 'critical' : 'warning',
    transactionIds: [],
    suggestDueInDays: 3,
    date: '2027-01-01',
    balanceMinor,
    bufferMinor: 20000,
    currency: 'EUR',
    ...extra,
  } as NewAlert
}

function stored(finding: NewAlert, status: AlertStatus, id = '00000000-0000-4000-8000-0000000000a1'): Alert {
  return { ...finding, id, status, createdAt: T, updatedAt: T, dismissedAt: status === 'dismissed' ? T : null, resolvedAt: null } as Alert
}

describe('planAlerts', () => {
  it('opens a finding with no live alert', () => {
    expect(planAlerts([low(5000)], [])).toEqual([{ type: 'open', alert: low(5000) }])
  })

  it('leaves an open alert with the same figures alone, whatever the order of its fields', () => {
    const reordered = Object.fromEntries(Object.entries(low(5000)).reverse()) as NewAlert
    expect(planAlerts([reordered], [stored(low(5000), 'open')])).toEqual([])
  })

  it('refreshes an open alert whose figures changed, keeping the reminder delay it was raised with', () => {
    const [action] = planAlerts([low(3000, { suggestDueInDays: 1 })], [stored(low(5000), 'open')])
    expect(action).toMatchObject({ type: 'refresh', alert: { balanceMinor: 3000, suggestDueInDays: 3 } })
    // Only the delay differs: nothing to write.
    expect(planAlerts([low(5000, { suggestDueInDays: 0 })], [stored(low(5000), 'open')])).toEqual([])
  })

  it('leaves a dismissed alert alone while it does not get more severe', () => {
    expect(planAlerts([low(1000)], [stored(low(5000), 'dismissed')])).toEqual([])
    expect(planAlerts([low(19000)], [stored(low(5000), 'dismissed')])).toEqual([])
  })

  it('reopens a dismissed alert that became more severe', () => {
    expect(planAlerts([low(-100)], [stored(low(5000), 'dismissed')])).toMatchObject([{ type: 'reopen', alert: { severity: 'critical', balanceMinor: -100 } }])
    // Dismissed when critical, critical still: stays dismissed.
    expect(planAlerts([low(-9000)], [stored(low(-100), 'dismissed')])).toEqual([])
  })

  it('resolves open and dismissed alerts whose condition is gone', () => {
    const a = stored(low(5000), 'open', '00000000-0000-4000-8000-0000000000a1')
    const b = stored({ ...low(5000), key: 'balance-gap:-300', kind: 'balance-gap', fromDate: '2026-10-01', toDate: '2026-11-01', differenceMinor: -300 } as NewAlert, 'dismissed', '00000000-0000-4000-8000-0000000000a2')
    expect(planAlerts([], [a, b])).toEqual([
      { type: 'resolve', id: a.id },
      { type: 'resolve', id: b.id },
    ])
  })

  it('reads a stored alert back as the finding it was written from', () => {
    expect(findingOf(stored(low(5000), 'open'))).toEqual(low(5000))
  })
})
