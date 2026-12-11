import { describe, expect, it } from 'vitest'
import { AlertService } from '../../../src/money/alerts/index.js'
import { months, world } from './helpers.js'

const NOBODY = '00000000-0000-4000-8000-000000000000'

/** An account with a missed payment and a duplicate, analysed on 20 October. */
function withAlerts() {
  const w = world()
  w.series(months('2026-09-10', 6), -3000, 'Assur Exemple', 'insurance')
  w.add('2026-10-18', -5490, 'Maison Sora', 'dining')
  w.add('2026-10-18', -5490, 'Maison Sora', 'dining')
  w.close('2026-10-20', w.account.id, 10_000_000)
  w.settle('2026-10-20')
  const missed = w.alertsOf('missed')[0]
  const dup = w.alertsOf('duplicate')[0]
  if (missed === undefined || dup === undefined) throw new Error('scenario lost its alerts')
  return { w, service: new AlertService(w.db), missed, dup }
}

describe('AlertService', () => {
  it('dismisses and reopens, saying whether anything changed', () => {
    const { service, missed } = withAlerts()
    const dismissed = service.dismiss(missed.id, '2026-10-20T13:00:00.000Z')
    expect(dismissed).toMatchObject({ ok: true, changed: true, record: { status: 'dismissed', dismissedAt: '2026-10-20T13:00:00.000Z' } })
    expect(service.dismiss(missed.id, '2026-10-20T14:00:00.000Z')).toMatchObject({ ok: true, changed: false, record: { dismissedAt: '2026-10-20T13:00:00.000Z' } })
    expect(service.reopen(missed.id, '2026-10-20T15:00:00.000Z')).toMatchObject({ ok: true, changed: true, record: { status: 'open', dismissedAt: null } })
    expect(service.reopen(missed.id, '2026-10-20T16:00:00.000Z')).toMatchObject({ ok: true, changed: false })
  })

  it('refuses to dismiss or reopen a resolved alert, and reports an unknown one', () => {
    const { w, service, missed } = withAlerts()
    w.add('2026-10-21', -3000, 'Assur Exemple', 'insurance')
    w.close('2026-10-22')
    w.settle('2026-10-22')
    expect(service.dismiss(missed.id, '2026-10-22T13:00:00.000Z')).toMatchObject({ ok: false, reason: 'not-allowed', record: { status: 'resolved' } })
    expect(service.reopen(missed.id, '2026-10-22T13:00:00.000Z')).toMatchObject({ ok: false, reason: 'not-allowed' })
    expect(service.dismiss(NOBODY, '2026-10-22T13:00:00.000Z')).toEqual({ ok: false, reason: 'not-found' })
    expect(service.reopen(NOBODY, '2026-10-22T13:00:00.000Z')).toEqual({ ok: false, reason: 'not-found' })
    expect(service.ignoreSeries(NOBODY, '2026-10-22T13:00:00.000Z')).toEqual({ ok: false, reason: 'not-found' })
    expect(service.unignoreSeries(NOBODY, '2026-10-22T13:00:00.000Z')).toEqual({ ok: false, reason: 'not-found' })
  })

  it('lets a reopened alert whose condition has gone be resolved by the next run', () => {
    const { w, service, missed } = withAlerts()
    service.dismiss(missed.id, '2026-10-20T13:00:00.000Z')
    // The payment is recorded, but the analysis has not run since.
    w.add('2026-10-21', -3000, 'Assur Exemple', 'insurance')
    expect(service.reopen(missed.id, '2026-10-22T09:00:00.000Z')).toMatchObject({ ok: true, changed: true })
    w.close('2026-10-22')
    expect(w.settle('2026-10-22').changes.alerts.resolved).toContain(missed.id)
  })

  it('lists by status, account and kind', () => {
    const { w, service, missed, dup } = withAlerts()
    service.dismiss(dup.id, '2026-10-20T13:00:00.000Z')
    expect(service.list({ statuses: ['open'] }).map((a) => a.id)).toEqual([missed.id])
    expect(service.list({ statuses: ['dismissed'] }).map((a) => a.id)).toEqual([dup.id])
    expect(service.list({ kinds: ['duplicate'] }).map((a) => a.id)).toEqual([dup.id])
    expect(service.list({ kinds: [] })).toEqual([])
    expect(service.list({ accountId: w.account.id }).map((a) => a.id).sort()).toEqual([missed.id, dup.id].sort())
    expect(service.list({ accountId: NOBODY })).toEqual([])
    expect(service.get(missed.id)?.id).toBe(missed.id)
    expect(service.listSeries({ accountId: w.account.id, states: ['overdue'] })).toHaveLength(1)
  })

  it('ignores and stops ignoring a series idempotently', () => {
    const { w, service } = withAlerts()
    const [series] = service.listSeries({ accountId: w.account.id })
    expect(service.unignoreSeries(series?.id as string, '2026-10-20T13:00:00.000Z')).toMatchObject({ ok: true, changed: false })
    expect(service.ignoreSeries(series?.id as string, '2026-10-20T13:00:00.000Z')).toMatchObject({ ok: true, changed: true, record: { state: 'ignored' } })
    expect(service.ignoreSeries(series?.id as string, '2026-10-20T14:00:00.000Z')).toMatchObject({ ok: true, changed: false })
    expect(service.unignoreSeries(series?.id as string, '2026-10-20T15:00:00.000Z')).toMatchObject({ ok: true, changed: true, record: { state: 'active' } })
    // The next run gives it its real state.
    expect(w.settle('2026-10-20').recurring[0]?.state).toBe('overdue')
  })
})
