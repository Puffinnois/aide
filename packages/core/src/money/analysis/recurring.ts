// Recurring detection (spec §7.7): series of payments or income at one merchant on a regular
// cadence. Ported from the prototype's detectRecurring (monthly only, 3+ charges 24-37 days
// apart) and extended to every cadence, to amounts that vary, to several series at one merchant,
// to skipped occurrences and to series that stopped.
//
// How a series is found, per merchant and direction (money in and money out are separate):
// 1. The merchant's whole history is tried as one series. This covers the common case and keeps
//    a subscription whose price changed, or a utility whose amount moves, as one series.
// 2. Otherwise its payments are split by amount: first exact amounts, then amounts within 3% of
//    each other, and each group is tried. Two phone lines at one operator become two series; a
//    subscription among one-off purchases at the same shop is found. For money in, what is left
//    is then split by half of the month and tried again: pay on the 15th and the last day (twice
//    a month, a cadence the schema does not have) becomes two monthly series.
// 3. A series found in step 2 then takes, one period at a time, a later payment of the merchant
//    that sits where its next occurrence was due and is within 50% of its amount, as long as the
//    series stays at a fixed amount: its new price.
//
// Generic merchants ("card payment", "transfer", "cheque") group unrelated payees, so they never
// form a series by merchant alone: only payments of exactly the same amount are grouped (rent or
// pay by an unnamed transfer). A price change there starts a new series and the old one ends.
// Cash withdrawals never form a series: drawing the same sum regularly is a habit, not a bill.
//
// Identical payments of the same amount within 2 days are read as one occurrence (the rest are
// duplicates, reported separately), so a double charge does not break its series.
import { addDays, diffDays } from '@aide/shared'
import { median } from './arith.js'
import { anchorDay, fitCadence, graceDays, nextOccurrence } from './cadence.js'
import {
  DISCRETIONARY,
  DUPLICATE_WINDOW_DAYS,
  ENDED_AFTER_MISSED,
  FIXED_PERCENT,
  FIXED_SAME_PAIRS,
  PRICE_CHANGE_RECENT_CHARGES,
  VARIABLE_USUAL_WINDOW,
  YEARLY_PAIR,
  type CadenceRule,
} from './constants.js'
import type { Context, Txn } from './context.js'
import type { DetectedSeries, ExistingSeries } from './types.js'

/** A detected series with what the forecast needs to schedule it. */
export interface SeriesModel {
  series: DetectedSeries
  rule: CadenceRule
  /** Day of month the series falls on (0 for week-based cadences). */
  day: number
  members: Txn[]
}

interface Fit {
  rule: CadenceRule
  occurrences: Txn[]
  fixed: boolean
}

const CASH_KEY = 'cash withdrawal'

/** Occurrences, with identical payments a couple of days apart read as one. */
function collapse(txns: readonly Txn[], ctx: Context): Txn[] {
  const out: Txn[] = []
  for (const t of txns) {
    const last = out[out.length - 1]
    if (last !== undefined && diffDays(t.date, last.date) <= DUPLICATE_WINDOW_DAYS && ctx.sameAmount(t.amountMinor, last.amountMinor)) continue
    out.push(t)
  }
  return out
}

function isFixed(occurrences: readonly Txn[], ctx: Context): boolean {
  let same = 0
  for (let i = 1; i < occurrences.length; i++) {
    if (ctx.sameAmount((occurrences[i] as Txn).amountMinor, (occurrences[i - 1] as Txn).amountMinor, FIXED_PERCENT)) same++
  }
  return same * FIXED_SAME_PAIRS[1] >= (occurrences.length - 1) * FIXED_SAME_PAIRS[0]
}

/**
 * Whether these payments, oldest first, form a series; undefined when they do not. Payments
 * picked out of a merchant's other payments by amount (not `whole`) need one occurrence more
 * than the cadence's minimum, and a yearly pair is accepted only as a named merchant's whole
 * history: in a busy shop's payments, a few similar amounts at a regular interval happen by
 * chance.
 */
function fit(txns: readonly Txn[], generic: boolean, whole: boolean, ctx: Context): Fit | undefined {
  const occurrences = collapse(txns, ctx)
  if (occurrences.length < 2) return undefined
  const fixed = generic || isFixed(occurrences, ctx)
  const last = occurrences[occurrences.length - 1] as Txn
  const income = last.amountMinor > 0
  const found = fitCadence(
    occurrences.map((t) => t.date),
    (rule) => (!whole ? rule.minOccurrences + 1 : rule.cadence === 'yearly' && fixed && !generic ? YEARLY_PAIR : rule.minOccurrences),
    fixed,
  )
  if (found === undefined) return undefined
  // A variable amount is a bill (monthly or longer, not discretionary spending) or income.
  if (!fixed && !income && (found.rule.months === 0 || DISCRETIONARY.has(last.category))) return undefined
  return { rule: found.rule, occurrences, fixed }
}

/** Payments grouped by amount: exact amounts, or amounts chained within the same-amount tolerance. */
function amountGroups(txns: readonly Txn[], ctx: Context, exact: boolean): Txn[][] {
  const sorted = [...txns].sort((a, b) => Math.abs(a.amountMinor) - Math.abs(b.amountMinor) || (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1))
  const groups: Txn[][] = []
  let current: Txn[] = []
  for (const t of sorted) {
    const prev = current[current.length - 1]
    const joins = prev !== undefined && (exact ? prev.amountMinor === t.amountMinor : ctx.sameAmount(prev.amountMinor, t.amountMinor))
    if (!joins && current.length > 0) {
      groups.push(current)
      current = []
    }
    current.push(t)
  }
  if (current.length > 0) groups.push(current)
  return groups.map((g) => g.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1)))
}

/** Step 3: later payments where the series' next occurrence was due, within 50% of its amount. */
function extend(f: Fit, leftovers: Set<Txn>, ordered: readonly Txn[], ctx: Context): Fit {
  const occurrences = [...f.occurrences]
  for (;;) {
    const last = occurrences[occurrences.length - 1] as Txn
    const from = addDays(last.date, f.rule.gap[0])
    const to = addDays(last.date, f.rule.gap[1])
    const candidates = ordered.filter(
      (t) => leftovers.has(t) && t.date >= from && t.date <= to && Math.abs(t.amountMinor - last.amountMinor) * 2 <= Math.abs(last.amountMinor),
    )
    if (candidates.length !== 1) break
    const next = candidates[0] as Txn
    // A new price, not a run of different amounts: the series must stay fixed.
    if (!isFixed([...occurrences, next], ctx)) break
    leftovers.delete(next)
    occurrences.push(next)
  }
  return occurrences.length === f.occurrences.length ? f : { ...f, occurrences }
}

const dayOfMonth = (date: string): number => Number(date.slice(8, 10))

function findSeries(group: readonly Txn[], generic: boolean, ctx: Context): Fit[] {
  const whole = fit(group, generic, true, ctx)
  if (whole !== undefined) return [whole]
  if (generic) return []
  const fits: Fit[] = []
  const leftovers = new Set(group)
  const tryGroups = (txns: readonly Txn[]): void => {
    for (const exact of [true, false]) {
      for (const g of amountGroups(txns.filter((t) => leftovers.has(t)), ctx, exact)) {
        if (g.length < 2) continue
        const f = fit(g, false, false, ctx)
        if (f === undefined) continue
        for (const t of g) leftovers.delete(t)
        fits.push(f)
      }
    }
  }
  tryGroups(group)
  // Pay twice a month (the 15th and the last day): two monthly series, one per half. Income
  // only: tried on a shop's payments, the split finds chance series.
  if ((group[0] as Txn).amountMinor > 0) {
    tryGroups(group.filter((t) => dayOfMonth(t.date) <= 15))
    tryGroups(group.filter((t) => dayOfMonth(t.date) > 15))
  }
  return fits.map((f) => (f.fixed ? extend(f, leftovers, group, ctx) : f))
}

interface Figures {
  usual: number
  previous: number | null
  priceChangeDate: string | null
}

/**
 * Usual amount. Fixed: the current price, the median of the trailing run of same amounts; while
 * that run is at most two charges long and differs from what came before, the price before it is
 * `previous` (a price change). "Before" is the run just before when it is at least two charges
 * long, otherwise the median of the latest charges before the run, so one odd month in the
 * middle is neither a price change nor, when the price comes back, a change back. Variable: the
 * median of the latest six, and never a price change.
 */
function figures(f: Fit, ctx: Context): Figures {
  const amounts = f.occurrences.map((t) => t.amountMinor)
  if (!f.fixed) return { usual: median(amounts.slice(-VARIABLE_USUAL_WINDOW)), previous: null, priceChangeDate: null }
  let start = amounts.length - 1
  while (start > 0 && ctx.sameAmount(amounts[start - 1] as number, amounts[amounts.length - 1] as number)) start--
  const run = amounts.slice(start)
  const usual = median(run)
  if (start === 0 || run.length > PRICE_CHANGE_RECENT_CHARGES) return { usual, previous: null, priceChangeDate: null }
  let prevStart = start - 1
  while (prevStart > 0 && ctx.sameAmount(amounts[prevStart - 1] as number, amounts[start - 1] as number)) prevStart--
  const before = start - prevStart >= 2 ? amounts.slice(prevStart, start) : amounts.slice(Math.max(0, start - VARIABLE_USUAL_WINDOW), start)
  const previous = median(before)
  if (ctx.sameAmount(previous, usual)) return { usual, previous: null, priceChangeDate: null }
  return { usual, previous, priceChangeDate: (f.occurrences[start] as Txn).date }
}

function stateOf(rule: CadenceRule, next: string, grace: number, day: number, asOf: string): DetectedSeries['state'] {
  if (diffDays(asOf, next) <= grace) return 'active'
  let expected = next
  for (let missed = 1; missed < ENDED_AFTER_MISSED; missed++) expected = nextOccurrence(rule, expected, day)
  return diffDays(asOf, expected) > grace ? 'ended' : 'overdue'
}

const direction = (amount: number): 'in' | 'out' => (amount > 0 ? 'in' : 'out')

/**
 * Series keys. A key must survive new occurrences and price changes, so it never contains an
 * amount for a named merchant: the first series at a merchant and direction is
 * `m:<merchantId>:<in|out>`, any further one adds its first date. Once stored, a series keeps its
 * key: a detected series is matched to the stored series of its merchant and direction (the one
 * whose last charge it contains, else the same cadence and last amount, else the same usual
 * amount; a single one of each always matches), and takes its key, id and `ignored` state. A
 * generic merchant's series is defined by its amount: `g:<merchantId>:<amount>`.
 */
function assignKeys(
  groupKey: string,
  merchantId: string,
  dir: 'in' | 'out',
  fits: readonly (Fit & Figures)[],
  existing: readonly ExistingSeries[],
  taken: Set<string>,
  ctx: Context,
): { key: string; match: ExistingSeries | undefined }[] {
  const out: { key: string; match: ExistingSeries | undefined }[] = fits.map(() => ({ key: '', match: undefined }))
  if (groupKey.startsWith('g:')) {
    return fits.map(() => ({ key: groupKey, match: existing.find((e) => e.key === groupKey) }))
  }
  const candidates = existing.filter((e) => e.merchantId === merchantId && direction(e.usualAmountMinor) === dir && !e.key.startsWith('g:'))
  const pairs: { score: number; fit: number; existing: ExistingSeries }[] = []
  fits.forEach((f, i) => {
    const last = f.occurrences[f.occurrences.length - 1] as Txn
    for (const e of candidates) {
      const score = f.occurrences.some((t) => t.date === e.lastDate && t.amountMinor === e.lastAmountMinor)
        ? 3
        : e.cadence === f.rule.cadence && ctx.sameAmount(e.lastAmountMinor, last.amountMinor)
          ? 2
          : ctx.sameAmount(e.usualAmountMinor, f.usual)
            ? 1
            : fits.length === 1 && candidates.length === 1
              ? 0.5
              : 0
      if (score > 0) pairs.push({ score, fit: i, existing: e })
    }
  })
  pairs.sort((a, b) => b.score - a.score || a.fit - b.fit || (a.existing.key < b.existing.key ? -1 : 1))
  const used = new Set<string>()
  for (const p of pairs) {
    const slot = out[p.fit] as { key: string; match: ExistingSeries | undefined }
    if (slot.match !== undefined || used.has(p.existing.key)) continue
    slot.match = p.existing
    slot.key = p.existing.key
    used.add(p.existing.key)
    taken.add(p.existing.key)
  }
  const base = `m:${merchantId}:${dir}`
  const order = fits
    .map((f, i) => ({ f, i }))
    .filter(({ i }) => (out[i] as { match: unknown }).match === undefined)
    .sort((a, b) => {
      const fa = (a.f.occurrences[0] as Txn).date
      const fb = (b.f.occurrences[0] as Txn).date
      return fa < fb ? -1 : fa > fb ? 1 : Math.abs(b.f.usual) - Math.abs(a.f.usual) || a.i - b.i
    })
  for (const { f, i } of order) {
    let key = taken.has(base) ? `${base}:${(f.occurrences[0] as Txn).date}` : base
    for (let n = 2; taken.has(key); n++) key = `${base}:${(f.occurrences[0] as Txn).date}:${n}`
    taken.add(key)
    ;(out[i] as { key: string }).key = key
  }
  return out
}

/** Every series in the account, soonest expected first. */
export function detectRecurring(ctx: Context): SeriesModel[] {
  const groups = new Map<string, { merchantId: string; generic: boolean; txns: Txn[] }>()
  for (const t of ctx.txns) {
    if (t.amountMinor === 0 || t.merchant === undefined || t.merchant.key === CASH_KEY) continue
    const key = t.generic ? `g:${t.merchant.id}:${t.amountMinor}` : `m:${t.merchant.id}:${direction(t.amountMinor)}`
    let g = groups.get(key)
    if (g === undefined) groups.set(key, (g = { merchantId: t.merchant.id, generic: t.generic, txns: [] }))
    g.txns.push(t)
  }

  const existing = [...(ctx.input.existingRecurring ?? [])].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
  const taken = new Set(existing.map((e) => e.key))
  const models: SeriesModel[] = []
  for (const [groupKey, g] of groups) {
    if (g.txns.length < 2) continue
    const fits = findSeries(g.txns, g.generic, ctx).map((f) => ({ ...f, ...figures(f, ctx) }))
    if (fits.length === 0) continue
    const dir = direction((g.txns[0] as Txn).amountMinor)
    const keys = assignKeys(groupKey, g.merchantId, dir, fits, existing, taken, ctx)
    fits.forEach((f, i) => {
      const { key, match } = keys[i] as { key: string; match: ExistingSeries | undefined }
      const dates = f.occurrences.map((t) => t.date)
      const day = anchorDay(f.rule, dates)
      const first = f.occurrences[0] as Txn
      const last = f.occurrences[f.occurrences.length - 1] as Txn
      const next = nextOccurrence(f.rule, last.date, day)
      const grace = graceDays(f.rule, dates, day)
      const merchant = last.merchant as NonNullable<Txn['merchant']>
      models.push({
        rule: f.rule,
        day,
        members: f.occurrences,
        series: {
          id: match?.id ?? null,
          accountId: ctx.accountId,
          key,
          merchantId: merchant.id,
          merchantName: merchant.name,
          category: last.category,
          cadence: f.rule.cadence,
          usualAmountMinor: f.usual,
          lastAmountMinor: last.amountMinor,
          previousAmountMinor: f.previous,
          firstDate: first.date,
          lastDate: last.date,
          nextExpectedDate: next,
          occurrences: f.occurrences.length,
          state: match?.state === 'ignored' ? 'ignored' : stateOf(f.rule, next, grace, day, ctx.asOf),
          amountKind: f.fixed ? 'fixed' : 'variable',
          graceDays: grace,
          transactionIds: f.occurrences.map((t) => t.id),
          priceChangeDate: f.priceChangeDate,
        },
      })
    })
  }
  return models.sort((a, b) =>
    a.series.nextExpectedDate < b.series.nextExpectedDate ? -1 : a.series.nextExpectedDate > b.series.nextExpectedDate ? 1 : a.series.key < b.series.key ? -1 : 1,
  )
}
