// Query keys for the money and mail APIs. Every key starts with "money" or "mail", then the area,
// so an event can invalidate an area with its prefix: ['money', 'transactions'] matches every page
// and filter.
import type { AlertParams, EmailParams, MerchantParams, Paging, RecurringParams, TransactionParams } from './core'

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

export const mailKeys = {
  all: ['mail'] as const,
  overview: () => ['mail', 'overview'] as const,
  mailboxes: () => ['mail', 'mailboxes'] as const,
  presets: () => ['mail', 'presets'] as const,
  settings: () => ['mail', 'settings'] as const,
  importance: () => ['mail', 'importance'] as const,
  /** A list with every page read so far; the cursor is the page's, not the key's. */
  emails: (params: EmailParams = {}) => ['mail', 'emails', params] as const,
  email: (emailId: string) => ['mail', 'email', emailId] as const,
  contacts: (all = false) => ['mail', 'contacts', { all }] as const,
}

/**
 * The column check's previews. Outside "money" on purpose: an import or an event invalidates
 * money keys, and a file's bytes read with one profile give the same preview whatever changed.
 */
export const previewKeys = {
  csv: (source: string, request: unknown) => ['import-preview', source, request] as const,
}
