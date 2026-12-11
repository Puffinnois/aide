// Money analysis (spec §7.7): pure functions over one account's data, and the runner (run.ts)
// that loads the data and stores the results.
export { analyseAccount, bindAlerts } from './analyse.js'
export { balanceGapAlerts, duplicateAlerts, lowBalanceAlert, missedAlerts, priceChangeAlerts, staleAlert, unfamiliarAlerts } from './alerts.js'
export { anchorDay, fitCadence, graceDays, nextOccurrence, type CadenceFit } from './cadence.js'
export * as thresholds from './constants.js'
export { createContext, type Context, type Txn } from './context.js'
export { monthlyEstimate, perMonth } from './estimate.js'
export { buildForecast, schedule, type ForecastBuild, type ForecastSkip, type ProjectedDay, type ScheduledEvent } from './forecast.js'
export { detectRecurring, type SeriesModel } from './recurring.js'
export {
  accountsToAnalyse,
  bufferFor,
  runAnalysis,
  runAnalysisForAccounts,
  runAnalysisForAll,
  type AccountAnalysis,
  type RunChanges,
  type RunDeps,
  type RunOptions,
} from './run.js'
export { spendWindow, type SpendWindow } from './spend.js'
export type {
  AlertDraft,
  AnalysisInput,
  AnalysisMerchant,
  AnalysisNote,
  AnalysisNoteCode,
  AnalysisResult,
  AnalysisSettings,
  AnalysisTransaction,
  DetectedSeries,
  ExistingSeries,
} from './types.js'
