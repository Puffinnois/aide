// What the Money view shows, worked out from the API's answers. Pure functions over the shared
// response shapes, so the same code serves the core's data and the sample adapter's, and the
// tests run without a browser. Nothing here formats text: the components do, through i18n.
import {
  addDays,
  addMonths,
  NON_SPEND_CATEGORIES,
  type AccountSummary,
  type Alert,
  type AnalysisNoteInfo,
  type Category,
  type CategorySource,
  type CombinedTotal,
  type Forecast,
  type ForecastEvent,
  type ForecastPoint,
  type MonthlyEstimateLine,
  type Recurring,
  type TransactionPage,
} from '@aide/shared'

/**
 * The account the summary and the forecast open on: a current account in the display currency
 * with a balance, else any account with a balance that is not a card, else the first one.
 */
export function primaryAccount(items: readonly AccountSummary[], displayCurrency: string): AccountSummary | undefined {
  const usable = items.filter((a) => a.balance !== null && a.type !== 'credit-card')
  return (
    usable.find((a) => a.type === 'checking' && a.currency === displayCurrency) ??
    usable.find((a) => a.currency === displayCurrency) ??
    usable.find((a) => a.type === 'checking') ??
    usable[0] ??
    items[0]
  )
}

/** Today's point of a forecast: the balance the projection starts from. */
export function todayPoint(forecast: Forecast): ForecastPoint | undefined {
  return forecast.points.find((p) => p.date === forecast.today) ?? forecast.points.filter((p) => !p.projected).at(-1)
}

/** Today and the days after it: what the card draws ("Next 30 days"). History stays in the core's answer. */
export function upcomingPoints(forecast: Forecast): ForecastPoint[] {
  return forecast.points.filter((p) => p.date >= forecast.today)
}

/**
 * Why the balance is lowest when it is: the largest payment out between today and the low point,
 * preferring a recurring one (rent, a loan) over the spread day-to-day spending.
 */
export function lowestCause(forecast: Forecast): ForecastEvent | undefined {
  const low = forecast.lowest
  if (!low) return undefined
  const events = forecast.points
    .filter((p) => p.projected && p.date <= low.date)
    .flatMap((p) => p.events)
    .filter((e) => e.amountMinor < 0)
  const pick = (list: ForecastEvent[]) => list.reduce<ForecastEvent | undefined>((m, e) => (!m || e.amountMinor < m.amountMinor ? e : m), undefined)
  return pick(events.filter((e) => e.recurringId !== undefined)) ?? pick(events)
}

/** What stops a forecast from being drawn, the most useful explanation first. */
export type ForecastBlock = 'credit-card' | 'no-balance' | 'no-transactions'

export function forecastBlock(notes: readonly AnalysisNoteInfo[]): ForecastBlock | null {
  const codes = new Set(notes.map((n) => n.code))
  if (codes.has('credit-card')) return 'credit-card'
  if (codes.has('no-balance')) return 'no-balance'
  if (codes.has('no-transactions')) return 'no-transactions'
  return null
}

export const hasShortHistory = (notes: readonly AnalysisNoteInfo[]) => notes.some((n) => n.code === 'short-history')

/** An account left out of the combined total, with its name for the sentence that says so. */
export interface LeftOut {
  accountId: string
  name: string
  currency: string
  reason: 'no-balance' | 'no-rate'
}

export function leftOutAccounts(total: CombinedTotal, items: readonly AccountSummary[]): LeftOut[] {
  return total.leftOut.map((l) => ({ ...l, name: items.find((a) => a.id === l.accountId)?.name ?? l.currency }))
}

/** Currencies converted for the total, for "CAD at the ECB rate of Dec 11". */
/** One sentence of Money's summary, as a translation key under `money.summary` and its values. */
export interface SummaryPart {
  key: 'total' | 'noneNoBalance' | 'noneCounted' | 'leftNoBalance' | 'leftNoRate'
  count: number
}

/**
 * What the opening sentence says about the combined total: the figure and how many accounts it
 * covers, then how many are left out and why. With nothing counted there is no figure to give
 * ("€0.00 across 0 of 1 accounts" said nothing true), only the reason.
 */
export function totalSummary(total: Pick<CombinedTotal, 'accounts' | 'leftOut'>): SummaryPart[] {
  const counted = total.accounts.length
  const noBalance = total.leftOut.filter((l) => l.reason === 'no-balance').length
  const noRate = total.leftOut.length - noBalance
  if (counted === 0) {
    const count = total.leftOut.length
    if (count === 0) return []
    return [{ key: noRate === 0 ? 'noneNoBalance' : 'noneCounted', count }]
  }
  const parts: SummaryPart[] = [{ key: 'total', count: counted }]
  if (noBalance > 0) parts.push({ key: 'leftNoBalance', count: noBalance })
  if (noRate > 0) parts.push({ key: 'leftNoRate', count: noRate })
  return parts
}

export function convertedCurrencies(total: CombinedTotal): string[] {
  return [...new Set(total.accounts.filter((a) => a.converted).map((a) => a.currency))].sort()
}

/** The display-currency equivalent of one account's balance, when the total converted it. */
export function convertedBalance(total: CombinedTotal, accountId: string): number | undefined {
  const a = total.accounts.find((x) => x.accountId === accountId)
  return a?.converted ? a.amountMinor : undefined
}

/** "1–25 of 312": the rows on screen, counted from 1. */
export function pageRange(page: Pick<TransactionPage, 'offset' | 'total' | 'items'>): { from: number; to: number; total: number } {
  if (page.total === 0 || page.items.length === 0) return { from: 0, to: 0, total: page.total }
  return { from: page.offset + 1, to: page.offset + page.items.length, total: page.total }
}

export function hasPrevious(page: Pick<TransactionPage, 'offset'>): boolean {
  return page.offset > 0
}

export function hasNext(page: Pick<TransactionPage, 'offset' | 'items' | 'total'>): boolean {
  return page.offset + page.items.length < page.total
}

/** One bar of the monthly estimate: committed and day-to-day parts as shares of the longest bar. */
export interface EstimateBar {
  category: Category
  monthlyMinor: number
  fixedMinor: number
  dayToDayMinor: number
  /** 0–100, of the largest category. */
  fixedPercent: number
  dayToDayPercent: number
}

export function estimateBars(lines: readonly MonthlyEstimateLine[]): EstimateBar[] {
  const spend = lines.filter((l) => l.monthlyMinor > 0 && !NON_SPEND_CATEGORIES.includes(l.category) && l.category !== 'income')
  const max = Math.max(1, ...spend.map((l) => l.monthlyMinor))
  return [...spend]
    .sort((a, b) => b.monthlyMinor - a.monthlyMinor)
    .map((l) => ({
      category: l.category,
      monthlyMinor: l.monthlyMinor,
      fixedMinor: l.fixedMinor,
      dayToDayMinor: l.monthlyMinor - l.fixedMinor,
      fixedPercent: (l.fixedMinor / max) * 100,
      dayToDayPercent: ((l.monthlyMinor - l.fixedMinor) / max) * 100,
    }))
}

/** "Average of the last 3 months" from about 85 days on, else in days. */
export function averagePeriod(days: number | null): { unit: 'months' | 'days'; count: number } | null {
  if (days === null) return null
  return days >= 85 ? { unit: 'months', count: Math.round(days / 30) } : { unit: 'days', count: days }
}

const STATE_ORDER: Record<Recurring['state'], number> = { overdue: 0, active: 1, ignored: 2, ended: 3 }

/**
 * Recurring series as the card lists them: late ones first, then by the next date, then the
 * ignored ones (still shown, so the user can give them back), then ended ones.
 */
export function recurringRows(items: readonly Recurring[]): Recurring[] {
  return [...items].sort(
    (a, b) =>
      STATE_ORDER[a.state] - STATE_ORDER[b.state] ||
      a.nextExpectedDate.localeCompare(b.nextExpectedDate) ||
      a.merchantName.localeCompare(b.merchantName),
  )
}

/** The rows the card shows before "All N recurring items": the live series, at most `limit`. */
export function recurringPreview(items: readonly Recurring[], limit = 5): Recurring[] {
  return recurringRows(items)
    .filter((r) => r.state === 'active' || r.state === 'overdue')
    .slice(0, limit)
}

/** Open alerts, most severe first; dismissed ones apart, so they can be reopened. Resolved ones are history. */
export function splitAlerts(items: readonly Alert[]): { open: Alert[]; dismissed: Alert[] } {
  const order = { critical: 0, warning: 1, info: 2 }
  const sorted = [...items].sort((a, b) => order[a.severity] - order[b.severity] || b.createdAt.localeCompare(a.createdAt))
  return { open: sorted.filter((a) => a.status === 'open'), dismissed: sorted.filter((a) => a.status === 'dismissed') }
}

/**
 * When the safety buffer is projected to be crossed: the earliest open low-balance alert of an
 * account in the display currency (the core checks the buffer only for those).
 */
export function bufferCrossing(alerts: readonly Alert[], displayCurrency: string): string | null {
  const dates = alerts
    .filter((a): a is Extract<Alert, { kind: 'low-balance' }> => a.kind === 'low-balance' && a.status === 'open')
    .filter((a) => a.currency === displayCurrency)
    .map((a) => a.date)
    .sort()
  return dates[0] ?? null
}

// ---------- undo ----------

/**
 * What puts a transaction's category back: its earlier own choice, or null (withdraw) when it
 * had none and followed its merchant.
 */
export function transactionCategoryUndo(before: { category: Category; categoryByUser: boolean }): Category | null {
  return before.categoryByUser ? before.category : null
}

/**
 * What puts a merchant's category back: the user's earlier choice, or null, which gives the
 * choice back to the built-in rules (the only other source before stage 4).
 */
export function merchantCategoryUndo(before: { category: Category | null; categorySource: CategorySource | null }): Category | null {
  return before.categorySource === 'user' ? before.category : null
}

// ---------- transaction filters ----------

export const DATE_RANGES = ['30d', '90d', '12m', 'all'] as const
export type DateRange = (typeof DATE_RANGES)[number]

/** Inclusive dates for a preset, counted back from `today`. */
export function rangeDates(range: DateRange, today: string): { from?: string; to?: string } {
  switch (range) {
    case '30d':
      return { from: addDays(today, -29), to: today }
    case '90d':
      return { from: addDays(today, -89), to: today }
    case '12m':
      return { from: addDays(addMonths(today, -12), 1), to: today }
    case 'all':
      return {}
  }
}

export const PAGE_SIZE = 25
