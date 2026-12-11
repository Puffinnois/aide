// A merchant merge (MerchantService.merge) puts two merchants' series under one merchant id. The
// runner must leave one row per real series, keep the user's choices, and keep every alert
// pointing at a row that exists.
import { describe, expect, it } from 'vitest'
import { AlertService } from '../../../src/money/alerts/index.js'
import { MerchantService } from '../../../src/money/merchants/service.js'
import { months, world, type World } from './helpers.js'

/**
 * One subscription whose bank text changed in September: May to August under one merchant, then
 * under another. Run in September (the first merchant's series is missed: a missed alert) and
 * in December (that series has ended; the second one is a series of its own).
 */
function renamed(w: World) {
  w.series(months('2026-08-04', 4), -1599, 'Streamly', 'subscriptions')
  w.add('2026-09-04', -1599, 'Strmly Video', 'subscriptions')
  w.close('2026-09-20')
  w.settle('2026-09-20')
  const [oldMissed] = w.alertsOf('missed')
  w.series(['2026-10-04', '2026-11-04', '2026-12-04'], -1599, 'Strmly Video', 'subscriptions')
  w.close('2026-12-10')
  const r = w.settle('2026-12-10')
  const a = w.merchant('Streamly')
  const b = w.merchant('Strmly Video')
  return { r, a, b, oldMissed }
}

/** No alert, whatever its status, names a series row that does not exist. */
function noDangling(w: World): void {
  const ids = new Set(w.recurring.list().map((s) => s.id))
  for (const alert of w.alerts.list()) {
    if (alert.kind === 'missed' || alert.kind === 'price-change') expect(ids.has(alert.recurringId)).toBe(true)
    if (alert.kind === 'low-balance' && alert.cause?.recurringId !== undefined) expect(ids.has(alert.cause.recurringId)).toBe(true)
  }
}

describe('after a merchant merge', () => {
  it('leaves one row for the one real series, and keeps old alerts pointing at it', () => {
    // Of two equally good stored rows the analysis keeps the one with the smaller key, which
    // holds the merchant id: pick a world where the first merchant's row is the one absorbed, so
    // its resolved alert has to be pointed at the other.
    let w = world()
    while (w.merchant('Streamly').id < w.merchant('Strmly Video').id) w = world()
    const { r: before, a, b, oldMissed } = renamed(w)
    const absorbed = before.recurring.find((s) => s.merchantId === a.id)
    expect(oldMissed).toMatchObject({ merchant: 'Streamly', expectedDate: '2026-09-04' })
    expect(w.alerts.get(oldMissed?.id as string)?.status).toBe('resolved')
    expect(before.recurring.map((s) => [s.merchantName, s.state, s.occurrences])).toEqual(
      expect.arrayContaining([
        ['Streamly', 'ended', 4],
        ['Strmly Video', 'active', 4],
      ]),
    )

    new MerchantService(w.db).merge(a.id, b.id, '2026-12-10T13:00:00.000Z')
    const r = w.settle('2026-12-10')
    expect(r.recurring).toHaveLength(1)
    expect(r.recurring[0]).toMatchObject({ merchantId: a.id, state: 'active', occurrences: 8, firstDate: '2026-05-04', lastDate: '2026-12-04' })
    expect(r.changes.recurring.absorbed).toEqual([absorbed?.id])
    expect(oldMissed?.kind === 'missed' && oldMissed.recurringId).toBe(absorbed?.id)
    expect(r.recurring[0]?.id).toBe(before.recurring.find((s) => s.merchantId === b.id)?.id)
    expect(r.changes.recurring.created).toEqual([])
    // The old missed alert, resolved long ago, still reads back and names the surviving row.
    expect(w.alerts.get(oldMissed?.id as string)).toMatchObject({ status: 'resolved', recurringId: r.recurring[0]?.id })
    noDangling(w)
  })

  it('keeps the series ignored when the user had ignored one side', () => {
    // A world where the row that carries on is the first merchant's, which was not ignored: the
    // ignore has to be carried over from the absorbed row.
    let w = world({ buffer: 10000 })
    while (w.merchant('Streamly').id > w.merchant('Strmly Video').id) w = world({ buffer: 10000 })
    const { r: before, a, b } = renamed(w)
    const second = before.recurring.find((s) => s.merchantId === b.id)
    new AlertService(w.db).ignoreSeries(second?.id as string, '2026-12-10T13:00:00.000Z')
    w.settle('2026-12-10')

    new MerchantService(w.db).merge(a.id, b.id, '2026-12-10T14:00:00.000Z')
    const r = w.settle('2026-12-10')
    expect(r.recurring).toMatchObject([{ merchantId: a.id, state: 'ignored', occurrences: 8 }])
    expect(r.recurring[0]?.id).toBe(before.recurring.find((s) => s.merchantId === a.id)?.id)
    expect(r.changes.recurring).toMatchObject({ absorbed: [second?.id], updated: [r.recurring[0]?.id] })
    expect(r.forecast?.points.flatMap((p) => p.events).filter((e) => e.recurringId !== undefined)).toEqual([])

    // Still one ignored row when January's payment is missed: no alert for it.
    w.close('2027-01-20')
    const later = w.settle('2027-01-20')
    expect(later.recurring).toMatchObject([{ state: 'ignored' }])
    expect(later.alerts.filter((x) => x.kind === 'missed')).toEqual([])
    noDangling(w)
  })

  it('keeps a dismissed missed payment dismissed, and a dismissed duplicate too', () => {
    const w = world()
    const { a, b } = renamed(w)
    const pair = [w.add('2026-12-12', -4200, 'Strmly Video', 'shopping'), w.add('2026-12-12', -4200, 'Strmly Video', 'shopping')]
    // January's payment does not come.
    w.close('2027-01-20')
    w.settle('2027-01-20')
    const [missed] = w.alertsOf('missed').filter((x) => x.status === 'open')
    const [dup] = w.alertsOf('duplicate')
    expect(missed).toMatchObject({ merchantId: b.id, expectedDate: '2027-01-04' })
    expect(dup?.transactionIds.sort()).toEqual(pair.map((t) => t.id).sort())
    const service = new AlertService(w.db)
    service.dismiss(missed?.id as string, '2027-01-20T13:00:00.000Z')
    service.dismiss(dup?.id as string, '2027-01-20T13:00:00.000Z')

    new MerchantService(w.db).merge(a.id, b.id, '2027-01-20T14:00:00.000Z')
    const r = w.settle('2027-01-20')
    expect(r.recurring).toHaveLength(1)
    expect(w.alertsOf('missed').filter((x) => x.status !== 'resolved')).toMatchObject([{ id: missed?.id, status: 'dismissed', recurringId: r.recurring[0]?.id }])
    expect(w.alertsOf('duplicate')).toMatchObject([{ id: dup?.id, status: 'dismissed' }])
    expect(r.changes.alerts).toEqual({ opened: [], refreshed: [], reopened: [], resolved: [] })
    noDangling(w)
  })
})
