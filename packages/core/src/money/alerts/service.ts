// What the user can do to alerts and recurring series (spec §7.7, §11), for the API to call.
// Each action is the user's own: nothing here runs on its own, and nothing moves money. Actions
// return a result rather than throw, so a route can map "not found" and "not allowed" to its
// answers; `changed` says whether anything was written, so an event is sent only when it was.
//
// Decisions:
// - Dismissing a dismissed alert, or reopening an open one, is not an error: it changes nothing.
// - A resolved alert cannot be dismissed or reopened: its condition is over, and the lifecycle
//   opens a new alert if it comes back.
// - Reopening a dismissed alert whose condition has gone since the last run is allowed: the
//   alert does not know that yet, and the next run resolves it. The API runs the analysis after
//   any change to an account's data, so that window is short.
// - Stop ignoring a series: its state becomes `active` until the next run, which gives it its
//   real state (or ends it, if it is no longer found). The caller runs the analysis after either
//   series action, so the forecast and alerts follow at once.
import type { Alert, AlertKind, AlertStatus, Recurring, RecurringState } from '@aide/shared'
import type { Db } from '../../db/open.js'
import { createMoneyStores, type MoneyStores } from '../stores/index.js'

export type ActionResult<T> =
  | { ok: true; record: T; changed: boolean }
  | { ok: false; reason: 'not-found' }
  /** The record is in a state the action does not apply to; it is returned as it is. */
  | { ok: false; reason: 'not-allowed'; record: T }

export interface AlertFilter {
  accountId?: string
  statuses?: readonly AlertStatus[]
  kinds?: readonly AlertKind[]
}

export interface SeriesFilter {
  accountId?: string
  states?: readonly RecurringState[]
}

export class AlertService {
  private readonly stores: Pick<MoneyStores, 'alerts' | 'recurring'>

  constructor(db: Db, stores?: Pick<MoneyStores, 'alerts' | 'recurring'>) {
    this.stores = stores ?? createMoneyStores(db)
  }

  get(id: string): Alert | undefined {
    return this.stores.alerts.get(id)
  }

  /** Most severe first, then newest. With no filter, every alert of every account. */
  list(filter: AlertFilter = {}): Alert[] {
    return this.stores.alerts.list(filter)
  }

  /** "I know, leave it": the alert stays dismissed while its condition holds. */
  dismiss(id: string, now: string): ActionResult<Alert> {
    const alert = this.stores.alerts.get(id)
    if (alert === undefined) return { ok: false, reason: 'not-found' }
    if (alert.status === 'resolved') return { ok: false, reason: 'not-allowed', record: alert }
    if (alert.status === 'dismissed') return { ok: true, record: alert, changed: false }
    return { ok: true, record: this.stores.alerts.dismiss(id, now) as Alert, changed: true }
  }

  reopen(id: string, now: string): ActionResult<Alert> {
    const alert = this.stores.alerts.get(id)
    if (alert === undefined) return { ok: false, reason: 'not-found' }
    if (alert.status === 'resolved') return { ok: false, reason: 'not-allowed', record: alert }
    if (alert.status === 'open') return { ok: true, record: alert, changed: false }
    return { ok: true, record: this.stores.alerts.reopen(id, now) as Alert, changed: true }
  }

  getSeries(id: string): Recurring | undefined {
    return this.stores.recurring.get(id)
  }

  /** Soonest expected first. */
  listSeries(filter: SeriesFilter = {}): Recurring[] {
    return this.stores.recurring.list(filter)
  }

  /**
   * "This is not a recurring payment": the series raises no alert and is left out of the
   * forecast and estimate from the next run on, and its payments count as ordinary spending.
   * Kept through later runs, including when the series is no longer found.
   */
  ignoreSeries(id: string, now: string): ActionResult<Recurring> {
    const series = this.stores.recurring.get(id)
    if (series === undefined) return { ok: false, reason: 'not-found' }
    if (series.state === 'ignored') return { ok: true, record: series, changed: false }
    return { ok: true, record: this.stores.recurring.setState(id, 'ignored', now) as Recurring, changed: true }
  }

  /** Gives the series back to the analysis; the next run sets its state. */
  unignoreSeries(id: string, now: string): ActionResult<Recurring> {
    const series = this.stores.recurring.get(id)
    if (series === undefined) return { ok: false, reason: 'not-found' }
    if (series.state !== 'ignored') return { ok: true, record: series, changed: false }
    return { ok: true, record: this.stores.recurring.setState(id, 'active', now) as Recurring, changed: true }
  }
}
