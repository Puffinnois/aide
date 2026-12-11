// Monthly estimate (spec §7.7): committed recurring payments, normalised to a month, plus the
// rolling average of everything else, by category. Ported from the prototype's monthlyBudget.
//
// - Committed: series that are active or overdue (not ended, not ignored), at their usual
//   amount times their occurrences per month (52/12 for weekly, 1/3 for quarterly...).
// - The rest: the spend window (spend.ts) scaled to a month of 365/12 days. Within a category a
//   refund nets against the spending; a category that nets to money in counts as zero.
// - Income: recurring income series only. Irregular money in is not something to plan on.
// - Transfers between one's own accounts are left out of both.
import { NON_SPEND_CATEGORIES, type Category, type MonthlyEstimate, type MonthlyEstimateLine } from '@aide/shared'
import { mulDivRound } from './arith.js'
import { isSpend, type Context } from './context.js'
import type { SeriesModel } from './recurring.js'
import type { SpendWindow } from './spend.js'

/** A series' usual amount over one month, rounded half away from zero. */
export function perMonth(m: SeriesModel): number {
  return mulDivRound(m.series.usualAmountMinor, m.rule.perMonth[0], m.rule.perMonth[1])
}

export function monthlyEstimate(ctx: Context, models: readonly SeriesModel[], window: SpendWindow | undefined): MonthlyEstimate {
  const lines = new Map<Category, MonthlyEstimateLine>()
  const line = (category: Category): MonthlyEstimateLine => {
    let l = lines.get(category)
    if (l === undefined) lines.set(category, (l = { category, monthlyMinor: 0, fixedMinor: 0 }))
    return l
  }
  let incomeMinor = 0
  let committedCount = 0
  for (const m of models) {
    const { state, category, usualAmountMinor } = m.series
    if (state !== 'active' && state !== 'overdue') continue
    if (usualAmountMinor > 0) {
      if (!NON_SPEND_CATEGORIES.includes(category)) incomeMinor += perMonth(m)
    } else if (isSpend(category)) {
      const l = line(category)
      l.monthlyMinor -= perMonth(m)
      l.fixedMinor -= perMonth(m)
      committedCount++
    }
  }
  if (window !== undefined) {
    const net = new Map<Category, number>()
    for (const t of window.txns) net.set(t.category, (net.get(t.category) ?? 0) + t.amountMinor)
    for (const [category, sum] of net) {
      if (sum >= 0) continue
      // A month is 365/12 days: total * 365 / (12 * days).
      const monthly = mulDivRound(-sum, 365, 12 * window.days)
      if (monthly > 0) line(category).monthlyMinor += monthly
    }
  }
  const sorted = [...lines.values()]
    .filter((l) => l.monthlyMinor > 0)
    .sort((a, b) => b.monthlyMinor - a.monthlyMinor || (a.category < b.category ? -1 : 1))
  return {
    accountId: ctx.accountId,
    currency: ctx.currency,
    incomeMinor,
    spendMinor: sorted.reduce((s, l) => s + l.monthlyMinor, 0),
    lines: sorted,
    committedCount,
    averageDays: window?.days ?? null,
  }
}
