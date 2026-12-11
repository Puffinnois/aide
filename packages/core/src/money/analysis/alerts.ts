// Alerts (spec §7.7), as data. Each alert's key is derived from what it is about, never from
// `today` or a run counter: the same condition found on two runs has the same key, and the same
// kind of problem happening again later (next month's payment missed too) has a different one.
//
// A key is also what a dismissal sticks to (alerts/lifecycle.ts): the stored alert keeps its
// status as long as each run finds its key again. So a key must not move while what a person
// would call "the same problem" goes on, even when the figures around it move. Keys:
//   missed:<transaction id>          the series' last payment, after which nothing came. It moves
//                                    only when a new payment of the series arrives, which is
//                                    when this miss is over; an older export, a re-fit that
//                                    shifts the expected date by a day, or a new series key after
//                                    a merchant merge leave it alone
//   price-change:<transaction id>    the first charge at the new amount
//   duplicate:<transaction id>       the first charge of the cluster (survives a merchant merge)
//   unfamiliar:<transaction id>
//   low-balance                      one per account: the episode lasts while the projection stays
//                                    under the buffer, whatever payment or day it bottoms out on
//   stale                            one per account: the episode lasts until fresh data arrives
//   balance-gap:<difference>[:<n>]   see balanceGapAlerts
import { addDays, diffDays } from '@aide/shared'
import { findBalanceGaps } from '../balances.js'
import { percentileSorted } from './arith.js'
import {
  DUPLICATE_EXCLUDED,
  DUPLICATE_HABIT_DAYS,
  DUPLICATE_MIN_MAJOR,
  DUPLICATE_REFUND_DAYS,
  DUPLICATE_WINDOW_DAYS,
  RECENT_DAYS,
  STALE_FLOOR_DAYS,
  STALE_MIN_SPACINGS,
  STALE_MULTIPLIER,
  STALE_SPACING_PERCENTILE,
  STALE_SPACING_WINDOW_DAYS,
  UNFAMILIAR_EXCLUDED,
  UNFAMILIAR_FLOOR_MAJOR,
  UNFAMILIAR_LOOKBACK_DAYS,
  UNFAMILIAR_MIN_HISTORY_DAYS,
  UNFAMILIAR_MIN_SAMPLES,
  UNFAMILIAR_NEW_AFTER_DAYS,
  UNFAMILIAR_PERCENTILE,
  UNFAMILIAR_RATIO,
} from './constants.js'
import { windowStart, type Context, type Txn } from './context.js'
import type { ForecastBuild, ScheduledEvent } from './forecast.js'
import type { SeriesModel } from './recurring.js'
import type { AlertDraft } from './types.js'

const live = (m: SeriesModel): boolean => m.series.state === 'active' || m.series.state === 'overdue'

/**
 * An overdue series: its expected occurrence is past its grace period (which scales with the
 * cadence and the series' own punctuality) as of the last day the account has data for. A
 * missed charge is a warning; missed income is info, since it costs nothing by itself and the
 * low-balance alert covers what it leads to.
 */
export function missedAlerts(ctx: Context, models: readonly SeriesModel[]): AlertDraft[] {
  return models
    .filter((m) => m.series.state === 'overdue')
    .map(({ series: s }) => ({
      kind: 'missed' as const,
      accountId: ctx.accountId,
      key: `missed:${s.transactionIds[s.transactionIds.length - 1] as string}`,
      severity: s.usualAmountMinor < 0 ? ('warning' as const) : ('info' as const),
      transactionIds: s.transactionIds.slice(-1),
      suggestDueInDays: 1,
      merchantId: s.merchantId,
      merchant: s.merchantName,
      recurringKey: s.key,
      ...(s.id !== null ? { recurringId: s.id } : {}),
      amountMinor: s.usualAmountMinor,
      currency: ctx.currency,
      expectedDate: s.nextExpectedDate,
      occurrences: s.occurrences,
    }))
}

/**
 * A fixed-amount charge whose latest one or two charges differ from the price before (see
 * recurring.ts for the thresholds). A variable bill never raises one: a utility that moves 20%
 * from month to month has no "price". Income is not reported (the prototype did not either).
 */
export function priceChangeAlerts(ctx: Context, models: readonly SeriesModel[]): AlertDraft[] {
  const out: AlertDraft[] = []
  for (const m of models) {
    const s = m.series
    if (!live(m) || s.previousAmountMinor === null || s.priceChangeDate === null || s.usualAmountMinor >= 0) continue
    const changed = m.members.filter((t) => t.date >= (s.priceChangeDate as string)).map((t) => t.id)
    out.push({
      kind: 'price-change',
      accountId: ctx.accountId,
      key: `price-change:${changed[0] as string}`,
      severity: 'info',
      transactionIds: changed,
      merchantId: s.merchantId,
      merchant: s.merchantName,
      recurringKey: s.key,
      ...(s.id !== null ? { recurringId: s.id } : {}),
      amountMinor: s.usualAmountMinor,
      previousMinor: s.previousAmountMinor,
      currency: ctx.currency,
      date: s.priceChangeDate,
    })
  }
  return out
}

/**
 * Identical payments close together: the same named merchant and amount within 2 days, in the
 * last 45 days. Left out: amounts under 10 major units, categories where repeats are normal
 * (transport, cash, fees, transfers), generic merchants (one "card payment" is not one payee),
 * occurrences of weekly or biweekly series, a pair the user has made before at the same
 * merchant and amount within a year (a habit), and a pair one of whose charges was refunded
 * within 14 days.
 */
export function duplicateAlerts(ctx: Context, models: readonly SeriesModel[]): AlertDraft[] {
  const frequent = new Set<string>()
  for (const m of models) if (m.rule.months === 0) for (const t of m.members) frequent.add(t.id)
  const min = ctx.major(DUPLICATE_MIN_MAJOR)
  const charges = new Map<string, Txn[]>()
  const refunds = new Map<string, Txn[]>()
  for (const t of ctx.txns) {
    if (t.generic || t.merchant === undefined) continue
    const key = `${t.merchant.id}:${Math.abs(t.amountMinor)}`
    if (t.amountMinor > 0) {
      const list = refunds.get(key)
      if (list === undefined) refunds.set(key, [t])
      else list.push(t)
      continue
    }
    if (-t.amountMinor < min || DUPLICATE_EXCLUDED.has(t.category) || frequent.has(t.id)) continue
    const list = charges.get(key)
    if (list === undefined) charges.set(key, [t])
    else list.push(t)
  }
  const since = addDays(ctx.today, -RECENT_DAYS)
  const out: AlertDraft[] = []
  for (const [key, list] of charges) {
    if (list.length < 2 || (list[list.length - 1] as Txn).date < since) continue
    // Clusters of payments within the window of the cluster's first one.
    const clusters: Txn[][] = []
    for (const t of list) {
      const current = clusters[clusters.length - 1]
      if (current !== undefined && diffDays(t.date, (current[0] as Txn).date) <= DUPLICATE_WINDOW_DAYS) current.push(t)
      else clusters.push([t])
    }
    const back = refunds.get(key) ?? []
    let lastPair: string | undefined
    for (const c of clusters) {
      if (c.length < 2) continue
      const first = (c[0] as Txn).date
      const habit = lastPair !== undefined && diffDays(first, lastPair) <= DUPLICATE_HABIT_DAYS
      lastPair = first
      if (habit || first < since) continue
      const last = (c[c.length - 1] as Txn).date
      const refunded = back.filter((r) => r.date >= first && diffDays(r.date, last) <= DUPLICATE_REFUND_DAYS).length
      if (c.length - refunded < 2) continue
      const t = c[0] as Txn
      const merchant = t.merchant as NonNullable<Txn['merchant']>
      out.push({
        kind: 'duplicate',
        accountId: ctx.accountId,
        key: `duplicate:${t.id}`,
        severity: 'warning',
        transactionIds: c.map((x) => x.id),
        suggestDueInDays: 2,
        merchantId: merchant.id,
        merchant: merchant.name,
        amountMinor: t.amountMinor,
        currency: ctx.currency,
        date: first,
        count: c.length - refunded,
      })
    }
  }
  return out
}

/** Payment kinds a "usual single payment" is measured from: card and debit payments. */
const SINGLE_PAYMENT_KINDS = new Set(['card', 'direct-debit', 'bill-payment', 'unknown'])

/** First index in `txns` (sorted by date) dated on or after `date`. */
function firstOnOrAfter(txns: readonly Txn[], date: string): number {
  let lo = 0
  let hi = txns.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if ((txns[mid] as Txn).date < date) lo = mid + 1
    else hi = mid
  }
  return lo
}

/**
 * A payment in the last 45 days to a new merchant, well above what the user usually pays at
 * once. New: the merchant first appeared at most 45 days before the payment, and at least 60
 * days after the account's first transaction, so on the first import of a few months, when every
 * merchant is "new", none is unfamiliar. Usual: the 95th percentile of the user's card and debit
 * payments over the year before that payment (other merchants only, at least 30 of them);
 * "well above" is more than 1.5 times it, and at least 100 major units. Everything is measured
 * from the data, not from `today`, which only decides what is recent enough to report: the same
 * payment is flagged on every run until it is older than 45 days. Never for generic merchants,
 * own transfers, rent, taxes, cash or fees, nor for a payment that belongs to a series.
 */
export function unfamiliarAlerts(ctx: Context, inSeries: ReadonlySet<string>): { alerts: AlertDraft[]; skipped: boolean } {
  const { firstDate, dataThrough, today } = ctx
  const singles = ctx.txns.filter(
    (t) => t.amountMinor < 0 && !inSeries.has(t.id) && !UNFAMILIAR_EXCLUDED.has(t.category) && SINGLE_PAYMENT_KINDS.has(ctx.kindOf(t)),
  )
  if (
    firstDate === undefined ||
    dataThrough === undefined ||
    diffDays(dataThrough, firstDate) < UNFAMILIAR_MIN_HISTORY_DAYS ||
    singles.length < UNFAMILIAR_MIN_SAMPLES
  ) {
    return { alerts: [], skipped: true }
  }
  const firstSeen = new Map<string, string>()
  for (const t of ctx.txns) if (t.merchant !== undefined && !firstSeen.has(t.merchant.id)) firstSeen.set(t.merchant.id, t.date)
  const since = addDays(today, -RECENT_DAYS)
  const newAfter = addDays(firstDate, UNFAMILIAR_NEW_AFTER_DAYS)
  const floor = ctx.major(UNFAMILIAR_FLOOR_MAJOR)
  const alerts: AlertDraft[] = []
  for (let i = firstOnOrAfter(ctx.txns, since); i < ctx.txns.length; i++) {
    const t = ctx.txns[i] as Txn
    const merchant = t.merchant
    if (t.amountMinor >= 0 || t.generic || merchant === undefined || -t.amountMinor < floor) continue
    if (UNFAMILIAR_EXCLUDED.has(t.category) || inSeries.has(t.id)) continue
    const seen = firstSeen.get(merchant.id) as string
    if (seen < newAfter || diffDays(t.date, seen) > RECENT_DAYS) continue
    const before = singles
      .slice(firstOnOrAfter(singles, windowStart(t.date, UNFAMILIAR_LOOKBACK_DAYS)), firstOnOrAfter(singles, t.date))
      .filter((u) => u.merchant?.id !== merchant.id)
      .map((u) => -u.amountMinor)
      .sort((a, b) => a - b)
    if (before.length < UNFAMILIAR_MIN_SAMPLES) continue
    const p = percentileSorted(before, UNFAMILIAR_PERCENTILE)
    if (-t.amountMinor * UNFAMILIAR_RATIO[1] <= p * UNFAMILIAR_RATIO[0]) continue
    alerts.push({
      kind: 'unfamiliar',
      accountId: ctx.accountId,
      key: `unfamiliar:${t.id}`,
      severity: 'critical',
      transactionIds: [t.id],
      suggestDueInDays: 0,
      merchantId: merchant.id,
      merchant: merchant.name,
      amountMinor: t.amountMinor,
      currency: ctx.currency,
      date: t.date,
      usualMinor: -p,
    })
  }
  return { alerts, skipped: false }
}

/**
 * The projection's lowest point under the safety buffer: critical below zero, a warning above.
 * The cause is the largest payment projected up to that day. The key is the kind alone: the low
 * point's date and its cause move as days pass and estimates change (this month's rent, then
 * next month's), and an account has one projection, so one low-balance problem at a time.
 */
export function lowBalanceAlert(ctx: Context, build: ForecastBuild): AlertDraft[] {
  const low = build.forecast.lowest
  const buffer = ctx.input.settings.safetyBufferMinor
  if (low === null || low.balanceMinor >= buffer) return []
  let cause: ScheduledEvent | undefined
  for (const day of build.projected) {
    if (day.date > low.date) break
    for (const e of day.events) {
      if (e.event.amountMinor < 0 && (cause === undefined || e.event.amountMinor < cause.event.amountMinor)) cause = e
    }
  }
  const days = diffDays(low.date, ctx.today)
  const alert: AlertDraft = {
    kind: 'low-balance',
    accountId: ctx.accountId,
    key: 'low-balance',
    severity: low.balanceMinor < 0 ? 'critical' : 'warning',
    transactionIds: [],
    suggestDueInDays: Math.max(0, days - 1),
    date: low.date,
    balanceMinor: low.balanceMinor,
    bufferMinor: buffer,
    currency: ctx.currency,
  }
  if (cause !== undefined) {
    alert.cause = cause.event
    alert.causeRecurringKey = cause.recurringKey
  }
  return [alert]
}

/**
 * No new data for longer than the account's rhythm: three times the 90th percentile of the days
 * between its transaction dates over the last 180 days of data, and at least 21 days. The last
 * data is the latest transaction or balance anchor, so a quiet savings account whose statements
 * still arrive is not stale. With fewer than 4 spacings to measure, the floor alone applies.
 */
export function staleAlert(ctx: Context): AlertDraft[] {
  const { dataThrough, today } = ctx
  if (dataThrough === undefined) return []
  const from = windowStart(ctx.lastTxnDate ?? dataThrough, STALE_SPACING_WINDOW_DAYS)
  const dates: string[] = []
  for (const t of ctx.txns) if (t.date >= from && dates[dates.length - 1] !== t.date) dates.push(t.date)
  const spacings: number[] = []
  for (let i = 1; i < dates.length; i++) spacings.push(diffDays(dates[i] as string, dates[i - 1] as string))
  spacings.sort((a, b) => a - b)
  const rhythm = spacings.length >= STALE_MIN_SPACINGS ? Math.max(1, percentileSorted(spacings, STALE_SPACING_PERCENTILE)) : undefined
  const threshold = Math.max(STALE_FLOOR_DAYS, rhythm === undefined ? 0 : STALE_MULTIPLIER * rhythm)
  if (diffDays(today, dataThrough) <= threshold) return []
  return [
    {
      kind: 'stale',
      accountId: ctx.accountId,
      key: 'stale',
      severity: 'info',
      transactionIds: [],
      lastDate: dataThrough,
      rhythmDays: rhythm ?? STALE_FLOOR_DAYS,
    },
  ]
}

/**
 * Two anchors the transactions between them do not explain (findBalanceGaps). The key is the
 * difference, not the anchors' dates: a new anchor landing between the two splits the pair, and
 * the part that holds the missing transactions keeps the same difference while one of its dates
 * changes. Two gaps of exactly the same difference are told apart by their order, oldest first.
 * The key changes only if a new anchor falls inside the missing period itself, or when some of
 * the missing transactions arrive, and then the condition really is a different one.
 */
export function balanceGapAlerts(ctx: Context): AlertDraft[] {
  const all = ctx.input.transactions
  const gaps = findBalanceGaps(ctx.input.anchors, all, ctx.input.balanceOptions)
  const seen = new Map<number, number>()
  return gaps.map((g) => {
    const n = (seen.get(g.differenceMinor) ?? 0) + 1
    seen.set(g.differenceMinor, n)
    const alert: AlertDraft = {
      kind: 'balance-gap',
      accountId: ctx.accountId,
      key: n === 1 ? `balance-gap:${g.differenceMinor}` : `balance-gap:${g.differenceMinor}:${n}`,
      severity: 'warning',
      transactionIds: [],
      fromDate: g.fromDate,
      toDate: g.toDate,
      differenceMinor: g.differenceMinor,
      currency: ctx.currency,
    }
    if (g.missingDays !== undefined && g.missingDays > 0) alert.missingDays = g.missingDays
    return alert
  })
}
