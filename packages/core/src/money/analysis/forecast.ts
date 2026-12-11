// Forecast (spec §7.7): the balance over the last days, rebuilt from the account's anchors and
// transactions, and projected from `today` with the recurring series on their expected dates
// plus the average day-to-day spending. Ported from the prototype's buildForecast.
//
// - No anchor, no forecast: the balance is unknown, and a projection from zero would look like
//   one. A credit card has none either: its balance is a debt, and a "lowest point" under a
//   safety buffer means nothing for it.
// - Series that have ended or that the user ignored are not projected. An overdue charge is
//   assumed to still come, tomorrow (a failed direct debit is usually retried, and assuming it
//   will not would make the projection optimistic); overdue income is not counted until it
//   arrives. Occurrences after that follow the series' schedule.
// - Day-to-day spending is the money out of the spend window (see spend.ts), spread evenly and
//   accumulated exactly: day k of the projection carries round(total * k / days). Money in that
//   is not a series (refunds, irregular income) is left out, which keeps the projection on the
//   cautious side, except when the account has no income series at all: then it is netted, as
//   the pay of a short history has not formed a series yet.
import { addDays, type Forecast, type ForecastEvent, type ForecastPoint } from '@aide/shared'
import { balanceAt } from '../balances.js'
import { mulDivRound } from './arith.js'
import { FORECAST_FUTURE_DAYS, FORECAST_PAST_DAYS } from './constants.js'
import type { Context, Txn } from './context.js'
import { nextOccurrence } from './cadence.js'
import type { SeriesModel } from './recurring.js'
import type { SpendWindow } from './spend.js'

/** A projected event and the series it comes from: the low-balance alert's key names it. */
export interface ScheduledEvent {
  event: ForecastEvent
  recurringKey: string
}

export interface ProjectedDay {
  date: string
  balanceMinor: number
  events: ScheduledEvent[]
}

export interface ForecastBuild {
  forecast: Forecast
  projected: ProjectedDay[]
}

export type ForecastSkip = 'no-balance' | 'credit-card'

function label(t: Txn): string {
  return t.merchant?.name ?? (t.description.trim() || '?')
}

function seriesEvent(m: SeriesModel): ScheduledEvent {
  const event: ForecastEvent = { label: m.series.merchantName, amountMinor: m.series.usualAmountMinor, merchantId: m.series.merchantId }
  if (m.series.id !== null) event.recurringId = m.series.id
  return { event, recurringKey: m.series.key }
}

/** Projected occurrences of every live series from tomorrow to `end`, by date. */
export function schedule(models: readonly SeriesModel[], today: string, end: string): Map<string, ScheduledEvent[]> {
  const byDate = new Map<string, ScheduledEvent[]>()
  const add = (date: string, e: ScheduledEvent): void => {
    const list = byDate.get(date)
    if (list === undefined) byDate.set(date, [e])
    else list.push(e)
  }
  const tomorrow = addDays(today, 1)
  for (const m of models) {
    const { state, usualAmountMinor } = m.series
    if (state !== 'active' && state !== 'overdue') continue
    let date = m.series.nextExpectedDate
    let pastDue = false
    while (date <= today) {
      pastDue = true
      date = nextOccurrence(m.rule, date, m.day)
    }
    if (pastDue && usualAmountMinor < 0 && tomorrow <= end) add(tomorrow, seriesEvent(m))
    for (; date <= end; date = nextOccurrence(m.rule, date, m.day)) add(date, seriesEvent(m))
  }
  return byDate
}

export function buildForecast(
  ctx: Context,
  models: readonly SeriesModel[],
  window: SpendWindow | undefined,
): ForecastBuild | ForecastSkip {
  if (ctx.input.account.type === 'credit-card') return 'credit-card'
  const { today, input } = ctx
  const options = input.balanceOptions ?? {}
  const current = balanceAt(input.anchors, ctx.ledger, today, options)
  if (current === undefined) return 'no-balance'
  const pastDays = input.settings.forecastPastDays ?? FORECAST_PAST_DAYS
  const futureDays = input.settings.forecastFutureDays ?? FORECAST_FUTURE_DAYS

  const byDate = new Map<string, Txn[]>()
  const from = addDays(today, -pastDays)
  for (const t of ctx.txns) {
    if (t.date < from) continue
    const list = byDate.get(t.date)
    if (list === undefined) byDate.set(t.date, [t])
    else list.push(t)
  }
  const points: ForecastPoint[] = []
  for (let d = pastDays; d >= 1; d--) {
    const date = addDays(today, -d)
    const balance = balanceAt(input.anchors, ctx.ledger, date, options) as { amountMinor: number }
    points.push({ date, balanceMinor: balance.amountMinor, projected: false, events: eventsOf(byDate.get(date)) })
  }
  points.push({ date: today, balanceMinor: current.amountMinor, projected: false, events: eventsOf(byDate.get(today)) })

  // Money out per day, net of irregular money in when no income series is known: with a few
  // weeks of history the pay has not yet formed a series, and projecting the spending without
  // it would show every account running dry.
  const income = models.some((m) => m.series.usualAmountMinor > 0 && (m.series.state === 'active' || m.series.state === 'overdue'))
  let total = income ? 0 : -(window?.inflowMinor ?? 0)
  for (const t of window?.txns ?? []) if (t.amountMinor < 0) total -= t.amountMinor
  const days = window?.days ?? 1
  const end = addDays(today, futureDays)
  const scheduled = schedule(models, today, end)
  const projected: ProjectedDay[] = []
  let events = 0
  let lowest: ForecastPoint | null = null
  for (let k = 1; k <= futureDays; k++) {
    const date = addDays(today, k)
    const day = scheduled.get(date) ?? []
    for (const e of day) events += e.event.amountMinor
    const balanceMinor = current.amountMinor + events - mulDivRound(total, k, days)
    const point: ForecastPoint = { date, balanceMinor, projected: true, events: day.map((e) => e.event) }
    points.push(point)
    projected.push({ date, balanceMinor, events: day })
    if (lowest === null || balanceMinor < lowest.balanceMinor) lowest = point
  }
  return { forecast: { accountId: ctx.accountId, currency: ctx.currency, today, points, lowest }, projected }
}

function eventsOf(txns: readonly Txn[] | undefined): ForecastEvent[] {
  return (txns ?? []).map((t) => {
    const e: ForecastEvent = { label: label(t), amountMinor: t.amountMinor }
    if (t.merchant !== undefined) e.merchantId = t.merchant.id
    return e
  })
}
