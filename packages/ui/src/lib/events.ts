// What each core event makes stale. Money events carry ids, not data (shared/contract.ts), so the
// interface refetches; the two that carry the new state (watch, import settings) are written in.
import type { QueryClient, QueryKey } from '@tanstack/react-query'
import type { CoreEvent } from '@aide/shared'
import { moneyKeys } from './queryKeys'

type Area = 'accounts' | 'transactions' | 'alerts' | 'recurring' | 'imports' | 'merchants' | 'bank-profiles'
/** Per-account answers: refetched only for the accounts an event names (all when it names none). */
type AccountArea = 'forecast' | 'estimate' | 'anchors'

const PER_ACCOUNT: AccountArea[] = ['forecast', 'estimate', 'anchors']

/** Marks the queries an event affects as stale; the ones on screen refetch at once. */
export function applyEvent(client: QueryClient, event: CoreEvent): void {
  const invalidate = (queryKey: QueryKey) => void client.invalidateQueries({ queryKey })
  const run = (areas: Area[], perAccount: AccountArea[] = [], accountIds: string[] = []) => {
    for (const area of areas) invalidate([...moneyKeys.all, area])
    for (const area of perAccount) {
      if (accountIds.length === 0) invalidate([...moneyKeys.all, area])
      else for (const id of accountIds) invalidate([...moneyKeys.all, area, id])
    }
    // The estimate of every account together moves with any one of them.
    if (perAccount.includes('estimate')) invalidate(moneyKeys.combinedEstimate())
  }

  switch (event.type) {
    // A (re)connection or a change of data mode: anything may have changed while we were away.
    case 'hello':
    case 'status.changed':
      invalidate(moneyKeys.all)
      return
    case 'settings.changed':
      // The settings themselves are held by SettingsProvider. The safety buffer and the display
      // currency feed the forecast, and the core sends no money event when only its notes change.
      // The display currency is also what the combined total and the transaction sums are in.
      run(['accounts', 'transactions'], ['forecast', 'estimate'])
      return
    case 'rates.changed':
      // Only the figures converted to the display currency.
      run(['accounts', 'transactions'])
      invalidate(moneyKeys.combinedEstimate())
      return
    case 'import-settings.changed':
      client.setQueryData(moneyKeys.importSettings(), event.importSettings)
      return
    case 'watch.changed':
      client.setQueryData(moneyKeys.watch(), event.watch)
      return
    case 'import.finished':
      run(['accounts', 'transactions', 'alerts', 'recurring', 'imports', 'merchants'], PER_ACCOUNT, event.import.accountIds)
      return
    case 'accounts.changed':
      run(['accounts'], PER_ACCOUNT, event.accountIds)
      return
    case 'transactions.changed':
      run(['transactions', 'merchants'], ['forecast', 'estimate'], event.accountIds)
      return
    case 'alerts.changed':
      run(['alerts'])
      return
    case 'recurring.changed':
      run(['recurring'], ['forecast', 'estimate'], event.accountIds)
      return
    case 'merchants.changed':
      // Transactions and series show the merchant's name.
      run(['merchants', 'transactions', 'recurring'])
      return
    case 'bank-profiles.changed':
      run(['bank-profiles'])
      return
    case 'day.changed':
      run(['accounts', 'alerts', 'recurring'], ['forecast', 'estimate'])
      return
  }
}
