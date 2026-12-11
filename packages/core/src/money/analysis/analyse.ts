// One account's analysis, in order: series first (the other steps leave their transactions out
// of averages and checks), then the spend window, forecast, estimate and alerts. Pure: the same
// input always gives the same output, whatever the order of its transactions.
import type { NewAlert } from '../stores/index.js'
import { duplicateAlerts, balanceGapAlerts, lowBalanceAlert, missedAlerts, priceChangeAlerts, staleAlert, unfamiliarAlerts } from './alerts.js'
import { SHORT_HISTORY_DAYS } from './constants.js'
import { createContext } from './context.js'
import { monthlyEstimate } from './estimate.js'
import { buildForecast } from './forecast.js'
import { detectRecurring } from './recurring.js'
import { spendWindow } from './spend.js'
import type { AlertDraft, AnalysisInput, AnalysisNote, AnalysisResult } from './types.js'

const SEVERITY_ORDER = { critical: 0, warning: 1, info: 2 } as const

export function analyseAccount(input: AnalysisInput): AnalysisResult {
  const ctx = createContext(input)
  const notes: AnalysisNote[] = []
  if (ctx.txns.length === 0) notes.push({ code: 'no-transactions' })

  const models = detectRecurring(ctx)
  // Transactions of a series the user ignored are ordinary spending again.
  const inSeries = new Set<string>()
  for (const m of models) if (m.series.state !== 'ignored') for (const t of m.members) inSeries.add(t.id)

  const window = spendWindow(ctx, inSeries)
  if (window !== undefined && window.days < SHORT_HISTORY_DAYS) notes.push({ code: 'short-history' })

  const build = buildForecast(ctx, models, window)
  if (typeof build === 'string') notes.push({ code: build })
  const estimate = monthlyEstimate(ctx, models, window)

  const unfamiliar = unfamiliarAlerts(ctx, inSeries)
  if (unfamiliar.skipped && ctx.txns.length > 0) notes.push({ code: 'unfamiliar-skipped' })
  const alerts = [
    ...(typeof build === 'string' ? [] : lowBalanceAlert(ctx, build)),
    ...missedAlerts(ctx, models),
    ...priceChangeAlerts(ctx, models),
    ...duplicateAlerts(ctx, models),
    ...unfamiliar.alerts,
    ...staleAlert(ctx),
    ...balanceGapAlerts(ctx),
  ].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))

  return {
    recurring: models.map((m) => m.series),
    alerts,
    forecast: typeof build === 'string' ? null : build.forecast,
    estimate,
    notes,
  }
}

/**
 * Drafts to alerts the store takes, once the runner has stored the series: `recurringIds` maps
 * each series key to its stored id. Throws if an alert names a series that was not stored, which
 * would be a runner bug.
 */
export function bindAlerts(drafts: readonly AlertDraft[], recurringIds: ReadonlyMap<string, string>): NewAlert[] {
  const idOf = (key: string, known: string | undefined): string => {
    const id = known ?? recurringIds.get(key)
    if (id === undefined) throw new Error(`No stored series for key ${key}`)
    return id
  }
  return drafts.map((d): NewAlert => {
    if (d.kind === 'missed' || d.kind === 'price-change') {
      const { recurringKey, recurringId, ...rest } = d
      return { ...rest, recurringId: idOf(recurringKey, recurringId) }
    }
    if (d.kind === 'low-balance') {
      const { causeRecurringKey, ...rest } = d
      if (rest.cause === undefined || causeRecurringKey === undefined || rest.cause.recurringId !== undefined) return rest
      const id = recurringIds.get(causeRecurringKey)
      return id === undefined ? rest : { ...rest, cause: { ...rest.cause, recurringId: id } }
    }
    return d
  })
}
