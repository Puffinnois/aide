// Query keys for the money API. Every key starts with "money", then the area, so an event can
// invalidate an area with its prefix: ['money', 'transactions'] matches every page and filter.
import type { AlertParams, MerchantParams, Paging, RecurringParams, TransactionParams } from './core'

export const moneyKeys = {
  all: ['money'] as const,
  accounts: () => ['money', 'accounts'] as const,
  forecast: (accountId: string) => ['money', 'forecast', accountId] as const,
  estimate: (accountId: string) => ['money', 'estimate', accountId] as const,
  /** Every account together, in the display currency. Stale whenever any account's estimate is. */
  combinedEstimate: () => ['money', 'combined-estimate'] as const,
  anchors: (accountId: string) => ['money', 'anchors', accountId] as const,
  transactions: (params: TransactionParams = {}) => ['money', 'transactions', params] as const,
  alerts: (params: AlertParams = {}) => ['money', 'alerts', params] as const,
  recurring: (params: RecurringParams = {}) => ['money', 'recurring', params] as const,
  imports: (params: Paging = {}) => ['money', 'imports', params] as const,
  merchants: (params: MerchantParams = {}) => ['money', 'merchants', params] as const,
  bankProfiles: () => ['money', 'bank-profiles'] as const,
  watch: () => ['money', 'watch'] as const,
  importSettings: () => ['money', 'import-settings'] as const,
}

/**
 * The column check's previews. Outside "money" on purpose: an import or an event invalidates
 * money keys, and a file's bytes read with one profile give the same preview whatever changed.
 */
export const previewKeys = {
  csv: (source: string, request: unknown) => ['import-preview', source, request] as const,
}
