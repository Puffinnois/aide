import type { Db } from '../../db/open.js'
import { AccountStore } from './accounts.js'
import { AlertStore } from './alerts.js'
import { BalanceAnchorStore } from './balance-anchors.js'
import { BankProfileStore } from './bank-profiles.js'
import { ImportRunStore } from './import-runs.js'
import { MerchantStore } from './merchants.js'
import { RecurringStore } from './recurring.js'
import { TransactionStore } from './transactions.js'

export { AccountStore, type AccountPatch, type NewAccount } from './accounts.js'
export { AlertStore, type NewAlert } from './alerts.js'
export { BalanceAnchorStore, type NewBalanceAnchor } from './balance-anchors.js'
export { BankProfileStore, type BankProfileInput } from './bank-profiles.js'
export { ImportRunStore, type ImportOutcome, type NewImportRun } from './import-runs.js'
export { MerchantStore, type NewMerchant } from './merchants.js'
export { RecurringStore, type RecurringInput } from './recurring.js'
export { TransactionStore, type AnalysisRow, type DedupRow, type NewTransaction, type TransactionFilter } from './transactions.js'

export interface MoneyStores {
  accounts: AccountStore
  alerts: AlertStore
  anchors: BalanceAnchorStore
  bankProfiles: BankProfileStore
  importRuns: ImportRunStore
  merchants: MerchantStore
  recurring: RecurringStore
  transactions: TransactionStore
}

/** Every money store over one database. The database must be migrated. */
export function createMoneyStores(db: Db): MoneyStores {
  return {
    accounts: new AccountStore(db),
    alerts: new AlertStore(db),
    anchors: new BalanceAnchorStore(db),
    bankProfiles: new BankProfileStore(db),
    importRuns: new ImportRunStore(db),
    merchants: new MerchantStore(db),
    recurring: new RecurringStore(db),
    transactions: new TransactionStore(db),
  }
}
