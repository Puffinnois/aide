// Every threshold the analysis uses, in one place, each with the reason for its value. Amounts in
// "major units" are scaled to the account's currency with its exponent (100 for EUR, 1 for JPY).
import type { Cadence, Category } from '@aide/shared'

export interface CadenceRule {
  cadence: Cadence
  /** Calendar months per period (0 for the week-based cadences). */
  months: number
  /** Days per period, for the week-based cadences. */
  days: number
  /** Days between two consecutive occurrences that count as one period. */
  gap: readonly [number, number]
  /** Days that count as one skipped occurrence (two periods); null where a skip is not accepted. */
  skipGap: readonly [number, number] | null
  /** Fewest occurrences that make a series. */
  minOccurrences: number
  /** Days past the expected date before a payment counts as missed, at least... */
  graceDays: number
  /** ...and at most, however irregular the series has been. */
  maxGraceDays: number
  /** Occurrences per month as a fraction, for the monthly estimate: 52/12 for weekly. */
  perMonth: readonly [number, number]
  /**
   * How far, per period, the whole series may drift from the cadence on average (plus the
   * maximum grace once, for a late last occurrence). Single gaps may stray to the edges of
   * `gap`, but a payment every 5 days is not weekly.
   */
  driftPerPeriod: number
}

/**
 * Ordered shortest period first: when two cadences fit equally well, the shorter wins. The
 * one-period ranges do not overlap, so a weekly series is never also a biweekly one; a weekly
 * series with every other week missing fits biweekly with no skip and weekly with all skips, and
 * the fewest skips wins.
 *
 * - Weekly 5-9 days, biweekly 11-17: a payment moved by a weekend or a holiday by up to 2-3 days.
 * - Monthly 24-38: the prototype's 24-37, widened by one day so a 31st shifted to the following
 *   Monday after a 28-day February still fits; months of 28 to 31 days are inside.
 * - Quarterly 80-102 (89-92 days, plus shifts and month ends); yearly 350-380 (365-366, plus
 *   two weeks either way, as annual bills are less punctual).
 * - Minimum occurrences: two monthly charges are never a series (spec boundary); weekly needs 4
 *   because a habit (a coffee every Monday) produces three in a row by chance. Yearly accepts 2
 *   only in the case YEARLY_PAIR describes; otherwise 3. Payments picked out of a merchant's
 *   other payments by amount need one occurrence more than these (recurring.ts).
 * - Grace: Saturday to Monday is 2 days, a holiday Monday adds 1. Longer periods drift more.
 */
export const CADENCE_RULES: readonly CadenceRule[] = [
  { cadence: 'weekly', months: 0, days: 7, gap: [5, 9], skipGap: [12, 16], minOccurrences: 4, graceDays: 2, maxGraceDays: 3, perMonth: [52, 12], driftPerPeriod: 1 },
  { cadence: 'biweekly', months: 0, days: 14, gap: [11, 17], skipGap: [25, 31], minOccurrences: 3, graceDays: 2, maxGraceDays: 4, perMonth: [26, 12], driftPerPeriod: 1 },
  { cadence: 'monthly', months: 1, days: 0, gap: [24, 38], skipGap: [52, 69], minOccurrences: 3, graceDays: 3, maxGraceDays: 7, perMonth: [1, 1], driftPerPeriod: 2 },
  { cadence: 'quarterly', months: 3, days: 0, gap: [80, 102], skipGap: [170, 195], minOccurrences: 3, graceDays: 5, maxGraceDays: 10, perMonth: [1, 3], driftPerPeriod: 4 },
  { cadence: 'yearly', months: 12, days: 0, gap: [350, 380], skipGap: null, minOccurrences: 3, graceDays: 10, maxGraceDays: 21, perMonth: [1, 12], driftPerPeriod: 7 },
]

export const CADENCE_RULE: Readonly<Record<Cadence, CadenceRule>> = Object.fromEntries(CADENCE_RULES.map((r) => [r.cadence, r])) as Record<Cadence, CadenceRule>

/**
 * Two yearly occurrences 350-380 days apart within 1% of each other are a series when they are a
 * named merchant's whole history in that direction (an annual subscription or insurance).
 */
export const YEARLY_PAIR = 2

/**
 * Skipped occurrences accepted inside a series: none until it has 2 regular gaps, then 1, plus 1
 * per 6 further regular gaps. A bank that failed one direct debit in a year should not break
 * the series; a sporadic payee whose gaps are half "skips" is not a series.
 */
export const SKIP_MIN_REGULAR_GAPS = 2
export const REGULAR_GAPS_PER_EXTRA_SKIP = 6

/**
 * Two amounts are the same when they differ by at most 3% of the larger, or by less than half a
 * major unit. 3% absorbs a currency-converted subscription and rounding; the absolute floor keeps
 * 0.99 to 1.09 from being a "price change".
 */
export const SAME_AMOUNT_PERCENT = 3
/** Half a major unit, as a fraction of one: [numerator, denominator]. */
export const SAME_AMOUNT_FLOOR_MAJOR: readonly [number, number] = [1, 2]

/**
 * A series is at a fixed amount when at least two thirds of consecutive occurrences are within 1%
 * of each other (or less than half a major unit apart): one price change, or one odd month,
 * leaves a subscription fixed; a utility that moves a few percent every month is variable, so it
 * never raises a price change. Stricter than SAME_AMOUNT_PERCENT, which only groups payments.
 */
export const FIXED_PERCENT = 1
export const FIXED_SAME_PAIRS: readonly [number, number] = [2, 3]

/** The usual amount of a variable series: the median of its latest occurrences. */
export const VARIABLE_USUAL_WINDOW = 6

/** Day of month (or of week) a series is anchored to: from its latest occurrences. */
export const ANCHOR_WINDOW = 6

/**
 * Spending a person chooses each time. A run of variable amounts there is a habit (the weekly
 * shop), not a bill: it does not form a series, and a missed week would be a false alarm.
 * Fixed amounts in these categories (a transit pass) still form series.
 */
export const DISCRETIONARY: ReadonlySet<Category> = new Set(['groceries', 'dining', 'shopping', 'transport', 'cash'])

/**
 * A price change is reported while the new amount has been charged at most this many times: long
 * enough to be seen after one import, short enough that the alert resolves once the new price is
 * simply the price.
 */
export const PRICE_CHANGE_RECENT_CHARGES = 2

/**
 * Series state: past the expected date plus grace, a series is overdue (a missed payment). When
 * the following expected date has passed too, it has stopped: `ended`, no alert.
 */
export const ENDED_AFTER_MISSED = 2

// Alerts

/** Duplicates and unfamiliar payments are looked for in the last 45 days: a monthly import still sees all of the previous statement, and a card dispute is still possible. */
export const RECENT_DAYS = 45

/** Same merchant and amount within 2 days: a card payment that posts twice usually does so the same or the next business day. */
export const DUPLICATE_WINDOW_DAYS = 2
/** Below 10 major units identical payments are mostly legitimate repeats (coffee, a fare, a snack) and cost little. */
export const DUPLICATE_MIN_MAJOR = 10
/** Categories where identical payments close together are normal: fares, parking, tolls, cash, bank fees, own transfers. */
export const DUPLICATE_EXCLUDED: ReadonlySet<Category> = new Set(['transport', 'cash', 'fees', 'transfers'])
/** If the same merchant and amount came in a pair before within a year, the pair is a habit, not a mistake. */
export const DUPLICATE_HABIT_DAYS = 365
/** A refund of the same amount within this many days after the pair cancels one of its charges. */
export const DUPLICATE_REFUND_DAYS = 14

/** Unfamiliar payments need this much history: on day one every merchant is new. */
export const UNFAMILIAR_MIN_HISTORY_DAYS = 60
/** A merchant is new only if it first appears at least this long after the account's first transaction. */
export const UNFAMILIAR_NEW_AFTER_DAYS = 60
/** Fewest past single payments to measure "usual" from. */
export const UNFAMILIAR_MIN_SAMPLES = 30
/** Usual single payment: the 95th percentile of the past year's card and debit payments. */
export const UNFAMILIAR_PERCENTILE = 95
export const UNFAMILIAR_LOOKBACK_DAYS = 365
/** "Well above": more than 1.5 times that percentile... */
export const UNFAMILIAR_RATIO: readonly [number, number] = [3, 2]
/** ...and at least 100 major units, so a small first purchase at a new shop is never flagged. */
export const UNFAMILIAR_FLOOR_MAJOR = 100
/** Payments that are never "unfamiliar": own transfers, rent, taxes, cash, bank fees. */
export const UNFAMILIAR_EXCLUDED: ReadonlySet<Category> = new Set(['transfers', 'rent', 'taxes', 'cash', 'fees'])

/** Stale: no new data for 3 times the account's usual spacing between transaction days... */
export const STALE_MULTIPLIER = 3
/** ...the 90th percentile of that spacing over the last 180 days of data... */
export const STALE_SPACING_PERCENTILE = 90
export const STALE_SPACING_WINDOW_DAYS = 180
/** ...measured on at least 4 spacings, and never less than 21 days, so a quiet account or a monthly import habit does not nag. */
export const STALE_MIN_SPACINGS = 4
export const STALE_FLOOR_DAYS = 21

// Forecast and estimate

export const FORECAST_PAST_DAYS = 30
export const FORECAST_FUTURE_DAYS = 30

/** Day-to-day spend and the monthly estimate average over up to 90 days of data, fewer when there is less. */
export const AVERAGE_WINDOW_DAYS = 90
/** Below 28 days of data the averages are reported with a `short-history` note. */
export const SHORT_HISTORY_DAYS = 28
/**
 * One-off outliers left out of averages: a payment above twice the 95th percentile of the
 * window's payments, measured once there are 20 of them. One laptop should not raise 30 days of
 * projected spending.
 */
export const OUTLIER_PERCENTILE = 95
export const OUTLIER_RATIO = 2
export const OUTLIER_MIN_SAMPLES = 20
