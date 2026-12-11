// Cadence arithmetic: which cadence a run of dates fits, and when the next occurrence is due.
import { addDays, addMonths, daysInMonth, diffDays, parseIsoDate, toIsoDate } from '@aide/shared'
import {
  ANCHOR_WINDOW,
  CADENCE_RULES,
  REGULAR_GAPS_PER_EXTRA_SKIP,
  SKIP_MIN_REGULAR_GAPS,
  type CadenceRule,
} from './constants.js'

export interface CadenceFit {
  rule: CadenceRule
  /** Gaps of one period. */
  regular: number
  /** Gaps of two periods: an occurrence skipped inside the series. */
  skips: number
}

const within = (n: number, [lo, hi]: readonly [number, number]): boolean => n >= lo && n <= hi

/** Skipped occurrences a series with this many regular gaps may contain. */
export function skipAllowance(regular: number): number {
  return regular < SKIP_MIN_REGULAR_GAPS ? 0 : 1 + Math.floor((regular - SKIP_MIN_REGULAR_GAPS) / REGULAR_GAPS_PER_EXTRA_SKIP)
}

/**
 * The cadence a run of dates (oldest first, at least two) fits, by evidence rather than first
 * match: every gap must be one period or, sparingly, an irregularity. A skipped occurrence (a gap
 * of two periods) is accepted in any series. In a fixed-amount series (`offSchedule`), where the
 * amount is evidence enough, so is one occurrence paid late or early with the next back on
 * schedule, or the latest occurrence paid late, by up to the cadence's maximum grace. All of
 * them count against one allowance (skipAllowance), and only gaps of one period count as the
 * evidence that earns it. Over the whole run, the dates may not drift from the cadence by more
 * than `driftPerPeriod` a period on average. Among the cadences that fit, the one with the
 * fewest irregularities wins, then the shorter period. `minOccurrences` says how many dates
 * each cadence needs.
 */
export function fitCadence(dates: readonly string[], minOccurrences: (rule: CadenceRule) => number, offSchedule = false): CadenceFit | undefined {
  const gaps: number[] = []
  for (let i = 1; i < dates.length; i++) gaps.push(diffDays(dates[i] as string, dates[i - 1] as string))
  let best: CadenceFit | undefined
  for (const rule of CADENCE_RULES) {
    if (dates.length < minOccurrences(rule)) continue
    const [lo, hi] = rule.gap
    const slack = rule.maxGraceDays
    let regular = 0
    let skips = 0
    let periods = 0
    let fits = true
    for (let i = 0; i < gaps.length; i++) {
      const g = gaps[i] as number
      const next = gaps[i + 1]
      if (within(g, rule.gap)) {
        regular++
        periods++
      } else if (rule.skipGap !== null && within(g, rule.skipGap)) {
        skips++
        periods += 2
      } else if (offSchedule && next !== undefined && within(g, [lo - slack, hi + slack]) && within(g + next, [2 * lo, 2 * hi])) {
        // One occurrence off schedule, the next one back on it.
        skips++
        periods += 2
        i++
      } else if (offSchedule && next === undefined && g > hi && g <= hi + slack) {
        // The latest occurrence came late.
        skips++
        periods++
      } else {
        fits = false
        break
      }
    }
    if (!fits || regular === 0 || skips > skipAllowance(regular)) continue
    const first = dates[0] as string
    const expectedSpan = rule.months === 0 ? rule.days * periods : diffDays(addMonths(first, rule.months * periods), first)
    const span = diffDays(dates[dates.length - 1] as string, first)
    if (Math.abs(span - expectedSpan) > periods * rule.driftPerPeriod + rule.maxGraceDays) continue
    if (best === undefined || skips < best.skips) best = { rule, regular, skips }
  }
  return best
}

/**
 * The day of the month a month-based series falls on: the upper median of the days of its latest
 * occurrences. A 31st series reads 31 even with a February 28th among them, so its next date
 * after February is the 31st again.
 */
export function anchorDay(rule: CadenceRule, dates: readonly string[]): number {
  if (rule.months === 0) return 0
  const days = dates
    .slice(-ANCHOR_WINDOW)
    .map((d) => (parseIsoDate(d) as { day: number }).day)
    .sort((a, b) => a - b)
  return days[days.length >> 1] as number
}

/**
 * The occurrence after `from`. Week-based: `from` plus the period. Month-based: the series' day
 * (clamped to the month's length) in the month closest to `from` plus the period, so a payment
 * moved to the 30th of the month before still leads to the right month.
 */
export function nextOccurrence(rule: CadenceRule, from: string, day: number): string {
  if (rule.months === 0) return addDays(from, rule.days)
  const target = addMonths(from, rule.months)
  const { year, month } = parseIsoDate(target) as { year: number; month: number }
  let best: string | undefined
  let bestDistance = Infinity
  for (const delta of [-1, 0, 1]) {
    const index = year * 12 + (month - 1) + delta
    const y = Math.floor(index / 12)
    const m = index - y * 12 + 1
    const candidate = toIsoDate(y, m, Math.min(day, daysInMonth(y, m)))
    if (candidate <= from) continue
    const distance = Math.abs(diffDays(candidate, target))
    if (distance < bestDistance) {
      best = candidate
      bestDistance = distance
    }
  }
  return best ?? target
}

/**
 * The most a series' recent occurrences strayed from where they were expected, in days: how
 * much grace a late payment gets beyond the cadence's base.
 */
export function jitter(rule: CadenceRule, dates: readonly string[], day: number): number {
  let most = 0
  const recent = dates.slice(-(ANCHOR_WINDOW + 1))
  for (let i = 1; i < recent.length; i++) {
    const prev = recent[i - 1] as string
    const cur = recent[i] as string
    let expected = nextOccurrence(rule, prev, day)
    // A skipped occurrence: compare with the one after.
    if (rule.skipGap !== null && within(diffDays(cur, prev), rule.skipGap)) expected = nextOccurrence(rule, expected, day)
    most = Math.max(most, Math.abs(diffDays(cur, expected)))
  }
  return most
}

export function graceDays(rule: CadenceRule, dates: readonly string[], day: number): number {
  return Math.min(Math.max(rule.graceDays, jitter(rule, dates, day)), rule.maxGraceDays)
}
