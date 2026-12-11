// Day-to-day spending, as the forecast and the monthly estimate average it: the transactions
// that are not part of a recurring series, over a window that adapts to how much data exists,
// without one-off outliers.
import { diffDays, NON_SPEND_CATEGORIES } from '@aide/shared'
import { percentile } from './arith.js'
import { AVERAGE_WINDOW_DAYS, OUTLIER_MIN_SAMPLES, OUTLIER_PERCENTILE, OUTLIER_RATIO } from './constants.js'
import { isSpend, windowStart, type Context, type Txn } from './context.js'

export interface SpendWindow {
  from: string
  to: string
  days: number
  /** Spending transactions in the window that are not in a series, outliers left out. */
  txns: Txn[]
  /** Money in during the window that is not in a series and not a transfer: income and refunds. */
  inflowMinor: number
}

/**
 * The window ends at the account's last transaction, not at `today`: days after the data ends
 * are days we know nothing about, not days without spending. It reaches back 90 days, or to the
 * first transaction when there is less: five weeks of data are divided by five weeks.
 */
export function spendWindow(ctx: Context, inSeries: ReadonlySet<string>): SpendWindow | undefined {
  if (ctx.firstDate === undefined || ctx.lastTxnDate === undefined) return undefined
  const to = ctx.lastTxnDate
  const start = windowStart(to, AVERAGE_WINDOW_DAYS)
  const from = ctx.firstDate > start ? ctx.firstDate : start
  const recent = ctx.txns.filter((t) => t.date >= from && !inSeries.has(t.id))
  const candidates = recent.filter((t) => isSpend(t.category))
  let inflowMinor = 0
  for (const t of recent) if (t.amountMinor > 0 && !NON_SPEND_CATEGORIES.includes(t.category)) inflowMinor += t.amountMinor
  const outflows = candidates.filter((t) => t.amountMinor < 0).map((t) => -t.amountMinor)
  const limit = outflows.length >= OUTLIER_MIN_SAMPLES ? percentile(outflows, OUTLIER_PERCENTILE) * OUTLIER_RATIO : Infinity
  return {
    from,
    to,
    days: diffDays(to, from) + 1,
    txns: candidates.filter((t) => -t.amountMinor <= limit),
    inflowMinor,
  }
}
