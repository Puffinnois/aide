import { describe, expect, it } from 'vitest'
import { AlertListSchema, RecurringListSchema, type Recurring } from '@aide/shared'
import { attentionAlerts, comingUp, openAlertCount } from './todayModel'
import type { Reminder } from './types'
import * as rec from './testdata/recorded'

const alerts = AlertListSchema.parse(rec.alerts).items
const series = RecurringListSchema.parse(rec.recurring).items
const base = series[0]

const make = (p: Partial<Recurring>): Recurring => ({ ...base, ...p })

describe('Money badge', () => {
  it('counts the open alerts only, as Money’s “Needs a look” does', () => {
    const open = alerts.filter((a) => a.status === 'open').length
    expect(openAlertCount(alerts)).toBe(open)
    const mixed = [{ status: 'open' as const }, { status: 'dismissed' as const }, { status: 'resolved' as const }, { status: 'open' as const }]
    expect(openAlertCount(mixed)).toBe(2)
    expect(openAlertCount([])).toBe(0)
  })
})

describe('Coming up', () => {
  const today = '2026-12-11'
  const currencies = new Map([[base.accountId, 'EUR']])

  it('lists the next payments of live series, soonest first, at most four', () => {
    const list = [
      make({ id: 'a', merchantName: 'Rent', nextExpectedDate: '2026-12-28', usualAmountMinor: -115000 }),
      make({ id: 'b', merchantName: 'Phone', nextExpectedDate: '2026-12-17', usualAmountMinor: -1999 }),
      make({ id: 'c', merchantName: 'Navigo', nextExpectedDate: '2026-12-12', usualAmountMinor: -8640 }),
      make({ id: 'd', merchantName: 'Salary', nextExpectedDate: '2026-12-24', usualAmountMinor: 264000 }),
      make({ id: 'e', merchantName: 'Insurance', nextExpectedDate: '2026-12-20', usualAmountMinor: -4620 }),
      make({ id: 'f', merchantName: 'Late one', nextExpectedDate: '2026-12-05', state: 'overdue' }),
      make({ id: 'g', merchantName: 'Ignored', nextExpectedDate: '2026-12-13', state: 'ignored' }),
      make({ id: 'h', merchantName: 'Far away', nextExpectedDate: '2027-01-30' }),
    ]
    const items = comingUp(list, [], currencies, today, { horizon: 30 })
    expect(items.map((i) => i.name)).toEqual(['Navigo', 'Phone', 'Insurance', 'Salary'])
    expect(items[0]).toEqual({ kind: 'payment', id: 'c', date: '2026-12-12', name: 'Navigo', amountMinor: -8640, currency: 'EUR' })
    expect(comingUp(list, [], currencies, today, { horizon: 14, limit: 10 }).map((i) => i.id)).toEqual(['c', 'b', 'e', 'd'])
  })

  it('adds open reminders falling due, late ones too, and leaves done ones out', () => {
    const reminders: Reminder[] = [
      { id: 'r1', title: 'Call the bank', due: '2026-12-10', done: false },
      { id: 'r2', title: 'Renew passport', due: '2027-03-01', done: false },
      { id: 'r3', title: 'Done already', due: '2026-12-11', done: true },
      { id: 'r4', title: 'Book train', due: '2026-12-13', done: false },
    ]
    const items = comingUp([make({ id: 'x', merchantName: 'Phone', nextExpectedDate: '2026-12-12' })], reminders, currencies, today)
    expect(items.map((i) => `${i.kind}:${i.name}`)).toEqual(['reminder:Call the bank', 'payment:Phone', 'reminder:Book train'])
  })

  it('skips a series whose account is not listed', () => {
    expect(comingUp([make({ accountId: '00000000-0000-4000-8000-000000000000', nextExpectedDate: '2026-12-12' })], [], currencies, today)).toEqual([])
  })
})

describe('attention list', () => {
  it('takes open alerts, most severe first', () => {
    const list = attentionAlerts(alerts, 10)
    expect(list.every((a) => a.status === 'open')).toBe(true)
    const order = { critical: 0, warning: 1, info: 2 }
    expect(list.map((a) => order[a.severity])).toEqual([...list.map((a) => order[a.severity])].sort())
    expect(attentionAlerts(alerts, 1).length).toBeLessThanOrEqual(1)
  })
})
