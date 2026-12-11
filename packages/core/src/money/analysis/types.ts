// What the analysis takes and returns. Plain data both ways: the runner (task 7) loads it from
// the stores and writes the results back; nothing here touches the database or the clock.
import type { Account, Category, Forecast, ForecastEvent, MonthlyEstimate, Recurring } from '@aide/shared'
import type { AnchorInput, BalanceOptions } from '../balances.js'
import type { NewAlert, RecurringInput } from '../stores/index.js'
import type { DistributiveOmit } from '../stores/rows.js'

/** One transaction of the account, as the analysis reads it. */
export interface AnalysisTransaction {
  id: string
  date: string
  amountMinor: number
  description: string
  merchantId: string | null
  category: Category
}

export interface AnalysisMerchant {
  id: string
  /** The normalised key: tells a generic merchant ("card payment", "transfer") from a named one. */
  key: string
  name: string
}

/** A series already stored for the account: its identity, and the user's `ignored` choice. */
export type ExistingSeries = Pick<Recurring, 'id' | 'key' | 'merchantId' | 'state' | 'cadence' | 'usualAmountMinor' | 'lastAmountMinor' | 'lastDate'>

export interface AnalysisSettings {
  /** The balance the user wants to stay above, in the account's minor units. */
  safetyBufferMinor: number
  forecastPastDays?: number
  forecastFutureDays?: number
}

export interface AnalysisInput {
  account: Pick<Account, 'id' | 'currency' | 'type'>
  /** Every transaction of the account. Any order: they are sorted by date, then id. */
  transactions: readonly AnalysisTransaction[]
  anchors: readonly AnchorInput[]
  /** How to read the account's statement anchors (a card whose bank writes the debt as positive). */
  balanceOptions?: BalanceOptions
  /** At least the merchants the transactions refer to. */
  merchants: readonly AnalysisMerchant[]
  existingRecurring?: readonly ExistingSeries[]
  settings: AnalysisSettings
  /** The calendar date the analysis is run for. Transactions after it are not analysed. */
  today: string
}

/** A detected series: what the store takes, plus what alerts and the interface use. */
export interface DetectedSeries extends RecurringInput {
  /** The stored series' id, when this series was already stored under its key. */
  id: string | null
  merchantName: string
  /** `variable`: a bill whose amount moves (utilities); it never raises a price change. */
  amountKind: 'fixed' | 'variable'
  /** Days past `nextExpectedDate` before the payment counts as missed. */
  graceDays: number
  /** Occurrences, oldest first. */
  transactionIds: string[]
  /** First charge at the current amount, when it differs from the previous one (a price change). */
  priceChangeDate: string | null
}

type RecurringLinked = Extract<NewAlert, { kind: 'missed' | 'price-change' }>
type LowBalance = Extract<NewAlert, { kind: 'low-balance' }>

/**
 * An alert as the analysis finds it. A series' id only exists once the series is stored, so an
 * alert about a series names it by key; `bindAlerts` turns drafts into `NewAlert`s once the
 * runner has stored the series.
 */
export type AlertDraft =
  | Exclude<NewAlert, RecurringLinked | LowBalance>
  | (DistributiveOmit<RecurringLinked, 'recurringId'> & { recurringKey: string; recurringId?: string })
  | (LowBalance & { causeRecurringKey?: string })

export type AnalysisNoteCode =
  /** No balance anchor: no forecast, no low-balance check. The interface can ask for a balance. */
  | 'no-balance'
  /** A credit-card account has no forecast or low-balance check: its balance is a debt. */
  | 'credit-card'
  | 'no-transactions'
  /** The averages (forecast spend, monthly estimate) rest on less than 28 days of data. */
  | 'short-history'
  /** Too little history to say what is unusual: the unfamiliar-payment check did not run. */
  | 'unfamiliar-skipped'

export interface AnalysisNote {
  code: AnalysisNoteCode
}

export interface AnalysisResult {
  recurring: DetectedSeries[]
  alerts: AlertDraft[]
  /** Null when there is no balance to project from, or for a credit card: see `notes`. */
  forecast: Forecast | null
  estimate: MonthlyEstimate
  notes: AnalysisNote[]
}

export type { ForecastEvent }
