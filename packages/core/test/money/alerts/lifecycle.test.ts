// Scenario tests of the alert lifecycle against a real temporary database, with `today` and
// `now` advancing through each scenario. Every `settle` also checks that a second run on the same
// day writes nothing at all.
import { describe, expect, it } from 'vitest'
import { AlertService } from '../../../src/money/alerts/index.js'
import { BalanceService } from '../../../src/money/balances.js'
import { dump, months, totalChanges, world } from './helpers.js'

describe('missed payment', () => {
  it('opens, resolves when the payment arrives in a later import, and opens a new alert when next month is missed', () => {
    const w = world()
    const paid = w.series(months('2026-09-10', 6), -3000, 'Assur Exemple', 'insurance')
    w.close('2026-10-01')
    let r = w.settle('2026-10-01')
    expect(r.changes.recurring.created).toHaveLength(1)
    expect(r.recurring[0]).toMatchObject({ state: 'active', nextExpectedDate: '2026-10-10' })
    expect(r.alerts).toEqual([])

    // A statement through the 16th, and no payment on the 10th.
    w.close('2026-10-16')
    r = w.settle('2026-10-16')
    const [missed] = w.alertsOf('missed')
    expect(missed).toMatchObject({ status: 'open', expectedDate: '2026-10-10', key: `missed:${paid.at(-1)?.id}`, recurringId: r.recurring[0]?.id })
    expect(r.changes.alerts.opened).toEqual([missed?.id])
    expect(r.recurring[0]?.state).toBe('overdue')
    expect(r.forecast?.points.some((p) => p.events.some((e) => e.recurringId === r.recurring[0]?.id))).toBe(true)

    // The next day, nothing new: the same alert, untouched.
    expect(w.settle('2026-10-17').changed).toBe(false)

    // The payment arrives late, in the next import.
    w.add('2026-10-17', -3000, 'Assur Exemple', 'insurance')
    w.close('2026-10-18')
    r = w.settle('2026-10-18')
    expect(r.changes.alerts.resolved).toEqual([missed?.id])
    expect(w.alerts.get(missed?.id as string)).toMatchObject({ status: 'resolved', resolvedAt: '2026-10-18T12:00:00.000Z' })
    expect(r.recurring[0]).toMatchObject({ state: 'active', nextExpectedDate: '2026-11-10' })
    expect(r.alerts).toEqual([])

    // November's payment does not come: a new alert, a new row.
    w.close('2026-11-20')
    r = w.settle('2026-11-20')
    const next = w.alertsOf('missed').find((a) => a.status === 'open')
    expect(next?.id).not.toBe(missed?.id)
    expect(next).toMatchObject({ expectedDate: '2026-11-10' })
    expect(r.changes.alerts.opened).toEqual([next?.id])
    expect(w.alertsOf('missed')).toHaveLength(2)
    expect(w.alerts.list().map((a) => a.kind)).toEqual(['missed', 'missed'])
  })

  it('stays dismissed across runs and when an older export moves the expected date, and a new miss alerts again', () => {
    const w = world()
    w.add('2026-06-10', -3000, 'Assur Exemple', 'insurance')
    w.add('2026-07-12', -3000, 'Assur Exemple', 'insurance')
    w.add('2026-08-10', -3000, 'Assur Exemple', 'insurance')
    w.add('2026-09-10', -3000, 'Assur Exemple', 'insurance')
    w.close('2026-10-20')
    w.settle('2026-10-20')
    const [missed] = w.alertsOf('missed')
    expect(missed).toMatchObject({ expectedDate: '2026-10-10' })
    const service = new AlertService(w.db)
    expect(service.dismiss(missed?.id as string, '2026-10-20T13:00:00.000Z')).toMatchObject({ ok: true, changed: true })

    for (const day of ['2026-10-21', '2026-10-24', '2026-10-27']) {
      w.close(day)
      expect(w.settle(day).changed).toBe(false)
    }

    // An older export: two earlier payments, both on the 12th. The series' day moves to the 12th
    // and its expected date with it, but its last payment is the same: the same miss, still
    // dismissed (a key with the expected date in it would have opened a new alert here).
    w.add('2026-04-12', -3000, 'Assur Exemple', 'insurance')
    w.add('2026-05-12', -3000, 'Assur Exemple', 'insurance')
    const r = w.settle('2026-10-27')
    expect(r.recurring[0]).toMatchObject({ occurrences: 6, nextExpectedDate: '2026-10-12', state: 'overdue' })
    expect(w.alertsOf('missed')).toMatchObject([{ id: missed?.id, status: 'dismissed' }])
    expect(r.changed).toBe(true)
    expect(r.changes.alerts).toEqual({ opened: [], refreshed: [], reopened: [], resolved: [] })

    // Paid at last (booked on the 18th): resolved. Then November is missed: a new alert, open.
    w.add('2026-10-18', -3000, 'Assur Exemple', 'insurance')
    w.close('2026-10-29')
    expect(w.settle('2026-10-29').changes.alerts.resolved).toEqual([missed?.id])
    w.close('2026-12-05')
    w.settle('2026-12-05')
    const open = w.alertsOf('missed').filter((a) => a.status === 'open')
    expect(open).toMatchObject([{ expectedDate: '2026-11-12' }])
    expect(open[0]?.id).not.toBe(missed?.id)
  })
})

describe('low balance', () => {
  /** Rent on the 1st and pay on the 25th; 1,000.00 on 28 December, 50.00 left after the rent. */
  function rented(w: ReturnType<typeof world>): void {
    w.series(months('2026-12-25', 6), 250000, 'Acme Paie', 'income')
    w.series(months('2026-12-01', 6), -95000, 'Bailleur Exemple', 'rent')
    w.statement('2026-12-28', 100000)
  }

  it('keeps one alert while the balance stays low, through the key churn of a new month, and reopens it only when it gets worse', () => {
    const w = world({ buffer: 200000 })
    rented(w)
    let r = w.settle('2026-12-28')
    const [low] = w.alertsOf('low-balance')
    expect(low).toMatchObject({ status: 'open', severity: 'warning', date: '2027-01-01', balanceMinor: 5000, suggestDueInDays: 3 })
    expect(low?.kind === 'low-balance' && low.cause?.recurringId).toBe(r.recurring.find((s) => s.usualAmountMinor === -95000)?.id)
    const service = new AlertService(w.db)
    service.dismiss(low?.id as string, '2026-12-28T13:00:00.000Z')

    // A month later, January's rent and pay are in and the balance runs under the buffer again
    // before February's rent: the low point and its cause moved, but it is the same episode.
    w.add('2027-01-01', -95000, 'Bailleur Exemple', 'rent')
    w.add('2027-01-25', 250000, 'Acme Paie', 'income')
    w.close('2027-01-28')
    r = w.settle('2027-01-28')
    expect(w.alertsOf('low-balance')).toHaveLength(1)
    // Left as the user dismissed it, figures included.
    expect(w.alerts.get(low?.id as string)).toMatchObject({ status: 'dismissed', date: '2027-01-01', balanceMinor: 5000 })
    expect(r.alerts.map((a) => a.kind)).toEqual(['low-balance'])
    expect(r.changes.alerts).toEqual({ opened: [], refreshed: [], reopened: [], resolved: [] })

    // The user types in a balance that leaves the account below zero after the rent: materially
    // worse than what they dismissed. Open again, with the new figures.
    new BalanceService(w.stores).setManualBalance(w.account.id, '2027-01-28', 50000, '2027-01-28T14:00:00.000Z')
    r = w.settle('2027-01-28')
    expect(r.changes.alerts.reopened).toEqual([low?.id])
    expect(w.alerts.get(low?.id as string)).toMatchObject({ status: 'open', severity: 'critical', date: '2027-02-01', balanceMinor: -45000, dismissedAt: null, suggestDueInDays: 3 })

    // Above zero again but under the buffer: still the same alert, open, figures refreshed.
    new BalanceService(w.stores).setManualBalance(w.account.id, '2027-01-28', 150000, '2027-01-28T15:00:00.000Z')
    r = w.settle('2027-01-28')
    expect(r.changes.alerts.refreshed).toEqual([low?.id])
    expect(w.alerts.get(low?.id as string)).toMatchObject({ status: 'open', severity: 'warning', balanceMinor: 55000 })
  })

  it('does not reopen a dismissed alert that only moves within its severity', () => {
    const w = world({ buffer: 20000 })
    rented(w)
    w.settle('2026-12-28')
    const [low] = w.alertsOf('low-balance')
    new AlertService(w.db).dismiss(low?.id as string, '2026-12-28T13:00:00.000Z')
    new BalanceService(w.stores).setManualBalance(w.account.id, '2026-12-28', 97000, '2026-12-28T14:00:00.000Z')
    const r = w.settle('2026-12-28')
    expect(r.changed).toBe(false)
    expect(w.alerts.get(low?.id as string)).toMatchObject({ status: 'dismissed', severity: 'warning', balanceMinor: 5000 })
  })

  it('is resolved by a typed-in balance, and a later episode is a new alert', () => {
    const w = world({ buffer: 20000 })
    rented(w)
    w.settle('2026-12-28')
    const [low] = w.alertsOf('low-balance')
    new AlertService(w.db).dismiss(low?.id as string, '2026-12-28T13:00:00.000Z')

    new BalanceService(w.stores).setManualBalance(w.account.id, '2026-12-28', 400000, '2026-12-28T14:00:00.000Z')
    const r = w.settle('2026-12-28')
    expect(r.changes.alerts.resolved).toEqual([low?.id])
    expect(w.alerts.get(low?.id as string)?.status).toBe('resolved')

    // The user corrects the figure back down: a new episode, a new open alert.
    new BalanceService(w.stores).setManualBalance(w.account.id, '2026-12-28', 100000, '2026-12-28T15:00:00.000Z')
    w.settle('2026-12-28')
    const open = w.alertsOf('low-balance').filter((a) => a.status === 'open')
    expect(open).toHaveLength(1)
    expect(open[0]?.id).not.toBe(low?.id)
  })

  it('gives an account in another currency than the display currency a buffer of zero', () => {
    const w = world({ currency: 'CAD', displayCurrency: 'EUR', buffer: 20000 })
    rented(w)
    w.settle('2026-12-28')
    // 50.00 at the low point: under the 200.00 buffer, but that buffer is in euros.
    expect(w.alertsOf('low-balance')).toEqual([])
    new BalanceService(w.stores).setManualBalance(w.account.id, '2026-12-28', 90000, '2026-12-28T14:00:00.000Z')
    w.settle('2026-12-28')
    expect(w.alertsOf('low-balance')).toMatchObject([{ severity: 'critical', balanceMinor: -5000, bufferMinor: 0, currency: 'CAD' }])
  })
})

describe('price change', () => {
  it('resolves once the new price has been seen enough times', () => {
    const w = world()
    w.series(months('2026-09-04', 5), -1349, 'Streamly', 'subscriptions')
    const first = w.add('2026-10-04', -1599, 'Streamly', 'subscriptions')
    w.close('2026-10-06')
    w.settle('2026-10-06')
    const [change] = w.alertsOf('price-change')
    expect(change).toMatchObject({ status: 'open', key: `price-change:${first.id}`, amountMinor: -1599, previousMinor: -1349, transactionIds: [first.id] })

    // The second charge at the new price: the same alert, its figures refreshed.
    const second = w.add('2026-11-04', -1599, 'Streamly', 'subscriptions')
    w.close('2026-11-06')
    const r = w.settle('2026-11-06')
    expect(r.changes.alerts.refreshed).toEqual([change?.id])
    expect(w.alerts.get(change?.id as string)).toMatchObject({ status: 'open', transactionIds: [first.id, second.id] })

    // The third: the new price is the usual one now.
    w.add('2026-12-04', -1599, 'Streamly', 'subscriptions')
    w.close('2026-12-06')
    expect(w.settle('2026-12-06').changes.alerts.resolved).toEqual([change?.id])
    expect(w.alertsOf('price-change').map((a) => a.status)).toEqual(['resolved'])
  })
})

describe('duplicate charge', () => {
  it('is resolved when the refund arrives', () => {
    const w = world()
    const pair = [w.add('2026-12-08', -5490, 'Maison Sora', 'dining'), w.add('2026-12-08', -5490, 'Maison Sora', 'dining')]
    // A large balance: two days of history project a steep daily spend.
    w.close('2026-12-09', w.account.id, 10_000_000)
    w.settle('2026-12-09')
    const [dup] = w.alertsOf('duplicate')
    // The first of the pair, in the analysis' order (date, then id).
    const first = pair.map((t) => t.id).sort()[0]
    expect(dup).toMatchObject({ status: 'open', key: `duplicate:${first}`, count: 2 })

    w.add('2026-12-12', 5490, 'Maison Sora', 'dining')
    w.close('2026-12-12')
    expect(w.settle('2026-12-12').changes.alerts.resolved).toEqual([dup?.id])
    expect(w.alerts.get(dup?.id as string)?.status).toBe('resolved')
  })
})

describe('balance gap', () => {
  /** Daily spending through October and two anchors around it with 300.00 missing in November. */
  function gapped(w: ReturnType<typeof world>): number {
    let total = 0
    for (let d = 1; d <= 31; d++) {
      const amount = -(1200 + ((d * 3701) % 6700))
      w.add(`2026-10-${String(d).padStart(2, '0')}`, amount, ['Épicerie Exemple', 'Bistro Exemple', 'Papeterie Exemple'][d % 3] as string, 'groceries')
      total += amount
    }
    w.statement('2026-09-30', 500000)
    w.statement('2026-12-01', 500000 + total - 30000)
    return total
  }

  it('keeps a dismissed gap dismissed when a new anchor lands between its two dates', () => {
    const w = world()
    const total = gapped(w)
    w.settle('2026-12-01')
    const [gap] = w.alertsOf('balance-gap')
    expect(gap).toMatchObject({ status: 'open', fromDate: '2026-09-30', toDate: '2026-12-01', differenceMinor: -30000, key: 'balance-gap:-30000' })
    new AlertService(w.db).dismiss(gap?.id as string, '2026-12-01T13:00:00.000Z')

    // October's closing balance arrives: the gap is now 31 October to 1 December, same key.
    w.statement('2026-10-31', 500000 + total)
    const r = w.settle('2026-12-01')
    expect(r.changes.alerts).toEqual({ opened: [], refreshed: [], reopened: [], resolved: [] })
    expect(w.alertsOf('balance-gap')).toMatchObject([{ id: gap?.id, status: 'dismissed' }])
  })

  it('refreshes an open gap to the new dates, and resolves it when the missing transactions arrive', () => {
    const w = world()
    const total = gapped(w)
    w.settle('2026-12-01')
    const [gap] = w.alertsOf('balance-gap')
    w.statement('2026-10-31', 500000 + total)
    expect(w.settle('2026-12-01').changes.alerts.refreshed).toEqual([gap?.id])
    expect(w.alerts.get(gap?.id as string)).toMatchObject({ status: 'open', fromDate: '2026-10-31', toDate: '2026-12-01' })

    w.add('2026-11-12', -30000, 'Garage Exemple', 'transport')
    expect(w.settle('2026-12-01').changes.alerts.resolved).toEqual([gap?.id])
  })
})

describe('ended and ignored series', () => {
  it('raises nothing and projects nothing for a series that ended', () => {
    const w = world({ buffer: 10000 })
    w.series(months('2026-07-15', 6), -4500, 'Salle Exemple', 'health')
    w.close('2026-12-01')
    const r = w.settle('2026-12-01')
    expect(r.recurring).toMatchObject([{ state: 'ended' }])
    expect(r.alerts.filter((a) => a.kind === 'missed' || a.kind === 'price-change')).toEqual([])
    expect(r.forecast?.points.flatMap((p) => p.events).filter((e) => e.recurringId !== undefined)).toEqual([])
  })

  it('reports a series that stops as ended, and resolves its missed payment', () => {
    const w = world()
    w.series(months('2026-09-10', 6), -3000, 'Assur Exemple', 'insurance')
    w.close('2026-10-16')
    const first = w.settle('2026-10-16')
    const [missed] = w.alertsOf('missed')
    // November's payment does not come either: two misses, the series has ended.
    w.close('2026-11-20')
    const r = w.settle('2026-11-20')
    expect(r.changes.recurring).toMatchObject({ ended: [first.recurring[0]?.id], updated: [] })
    expect(r.recurring[0]?.state).toBe('ended')
    expect(r.changes.alerts.resolved).toEqual([missed?.id])
    expect(r.alerts).toEqual([])
  })

  it('marks ended, never deletes, a stored series the analysis no longer finds, and resolves its alert', () => {
    const w = world()
    const paid = w.series(months('2026-09-10', 6), -3000, 'Assur Exemple', 'insurance')
    w.close('2026-10-20')
    let r = w.settle('2026-10-20')
    const [series] = r.recurring
    const [missed] = w.alertsOf('missed')
    // The user moves the payments to no merchant: there is no series to find any more.
    for (const t of paid) w.transactions.setMerchant(t.id, null)
    r = w.settle('2026-10-20')
    expect(r.changes.recurring.ended).toEqual([series?.id])
    expect(w.recurring.get(series?.id as string)?.state).toBe('ended')
    expect(r.changes.alerts.resolved).toEqual([missed?.id])
    // The resolved alert still names a row that exists, and reads back.
    expect(w.alerts.get(missed?.id as string)).toMatchObject({ status: 'resolved', recurringId: series?.id })
    expect(r.forecast?.points.flatMap((p) => p.events).filter((e) => e.recurringId !== undefined)).toEqual([])
  })

  it('stops alerting and projecting a series the user ignored, and starts again when they stop ignoring it', () => {
    const w = world({ buffer: 10000 })
    w.series(months('2026-09-10', 6), -3000, 'Assur Exemple', 'insurance')
    w.series(months('2026-09-28', 6), 200000, 'Acme Paie', 'income')
    w.close('2026-10-20')
    let r = w.settle('2026-10-20')
    const insurer = r.recurring.find((s) => s.usualAmountMinor === -3000)
    const [missed] = w.alertsOf('missed')
    expect(missed).toMatchObject({ status: 'open', recurringId: insurer?.id })

    const service = new AlertService(w.db)
    expect(service.ignoreSeries(insurer?.id as string, '2026-10-20T13:00:00.000Z')).toMatchObject({ ok: true, changed: true, record: { state: 'ignored' } })
    r = w.settle('2026-10-20')
    expect(r.changes.alerts.resolved).toEqual([missed?.id])
    expect(r.alerts.filter((a) => a.kind === 'missed')).toEqual([])
    expect(r.forecast?.points.flatMap((p) => p.events).some((e) => e.recurringId === insurer?.id)).toBe(false)
    expect(r.estimate.lines.find((l) => l.category === 'insurance')?.fixedMinor ?? 0).toBe(0)

    // Still ignored on later runs, and when it is no longer found at all.
    w.close('2026-12-20')
    r = w.settle('2026-12-20')
    expect(w.recurring.get(insurer?.id as string)?.state).toBe('ignored')

    expect(service.unignoreSeries(insurer?.id as string, '2026-12-20T13:00:00.000Z')).toMatchObject({ ok: true, changed: true })
    r = w.settle('2026-12-20')
    expect(w.recurring.get(insurer?.id as string)?.state).toBe('ended')
  })
})

describe('the runner', () => {
  it('changes nothing at all when run twice with no new data', () => {
    const w = world({ buffer: 20000 })
    w.series(months('2026-11-25', 6), 250000, 'Acme Paie', 'income')
    w.series(months('2026-12-01', 6), -95000, 'Bailleur Exemple', 'rent')
    w.series(months('2026-11-10', 4), -3000, 'Assur Exemple', 'insurance')
    w.add('2026-12-08', -5490, 'Maison Sora', 'dining')
    w.add('2026-12-08', -5490, 'Maison Sora', 'dining')
    w.statement('2026-12-28', 100000)
    w.run('2026-12-28')
    const before = dump(w.db)
    const changes = totalChanges(w.db)
    const again = w.run('2026-12-28')
    expect(again.changed).toBe(false)
    expect(again.changes).toEqual({
      alerts: { opened: [], refreshed: [], reopened: [], resolved: [] },
      recurring: { created: [], updated: [], ended: [], absorbed: [] },
    })
    expect(totalChanges(w.db)).toBe(changes)
    expect(dump(w.db)).toBe(before)
    expect(again.alerts.map((a) => a.kind).sort()).toEqual(['duplicate', 'low-balance', 'missed'])
  })

  it('names newly stored series by id in the first run already', () => {
    const w = world()
    w.series(months('2026-12-01', 6), -95000, 'Bailleur Exemple', 'rent')
    w.close('2026-12-10', w.account.id, 1000000)
    const r = w.run('2026-12-10')
    const id = r.recurring[0]?.id
    expect(r.changes.recurring.created).toEqual([id])
    expect(r.forecast?.points.flatMap((p) => p.events).filter((e) => e.amountMinor === -95000 && e.recurringId === id)).toHaveLength(1)
  })

  it('leaves another account alone', () => {
    const w = world({ buffer: 20000 })
    const other = w.accounts.create({ name: 'Livret', currency: 'EUR' }, '2026-12-01T00:00:00.000Z')
    w.series(months('2026-09-10', 4), -3000, 'Assur Exemple', 'insurance', other.id)
    w.close('2026-10-20', other.id)
    w.settle('2026-10-20', {}, other.id)
    const theirs = dump(w.db, other.id)
    expect(w.alertsOf('missed', other.id)).toHaveLength(1)

    w.series(months('2026-09-10', 4), -3000, 'Assur Exemple', 'insurance')
    w.close('2026-12-20')
    const r = w.settle('2026-12-20')
    expect(r.changed).toBe(true)
    expect(dump(w.db, other.id)).toBe(theirs)
    expect(r.recurring.every((s) => s.accountId === w.account.id)).toBe(true)
    expect(r.alerts.every((a) => a.accountId === w.account.id)).toBe(true)
  })

  it('leaves nothing half-written when a step fails inside the transaction', () => {
    const w = world()
    w.series(months('2026-09-10', 6), -3000, 'Assur Exemple', 'insurance')
    w.close('2026-10-20')
    const before = dump(w.db)
    const failing = { ...w.stores, alerts: Object.assign(Object.create(Object.getPrototypeOf(w.alerts) as object), w.alerts, { open: () => { throw new Error('disk full') } }) }
    expect(() => w.run('2026-10-20', {}, { stores: failing })).toThrow('disk full')
    // The series was written before the failure; it was rolled back with the rest.
    expect(dump(w.db)).toBe(before)
    expect(w.recurring.list()).toEqual([])
    // And the next run does the whole job.
    expect(w.settle('2026-10-20').changes.alerts.opened).toHaveLength(1)
  })

  it('returns undefined for an unknown account', async () => {
    const w = world()
    const { runAnalysis } = await import('../../../src/money/analysis/index.js')
    expect(runAnalysis(w.db, '00000000-0000-4000-8000-000000000000', w.options('2026-12-10'))).toBeUndefined()
  })
})
