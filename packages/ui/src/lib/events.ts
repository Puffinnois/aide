// What each core event makes stale. Money events carry ids, not data (shared/contract.ts), so the
// interface refetches; those that carry the new state (watch, import settings, a mailbox's status)
// are written in.
import type { QueryClient, QueryKey } from '@tanstack/react-query'
import type { CoreEvent, MailboxList, MailboxStatus } from '@aide/shared'
import { mailKeys, moneyKeys } from './queryKeys'

type Area = 'accounts' | 'transactions' | 'alerts' | 'recurring' | 'imports' | 'merchants' | 'bank-profiles'
/** Per-account answers: refetched only for the accounts an event names (all when it names none). */
type AccountArea = 'forecast' | 'estimate' | 'anchors'

const PER_ACCOUNT: AccountArea[] = ['forecast', 'estimate', 'anchors']

type MailArea = 'overview' | 'mailboxes' | 'emails' | 'email' | 'contacts'

/**
 * Writes a mailbox's new status into the cached list, or takes a removed mailbox out of it. During
 * a first read there is one such event per batch: only one that changes the state, not just the
 * progress, makes the overview stale.
 */
function applyMailboxStatus(client: QueryClient, mailboxId: string, status: MailboxStatus | null): void {
  const key = mailKeys.mailboxes()
  const list = client.getQueryData<MailboxList>(key)
  const before = list?.items.find((m) => m.id === mailboxId)
  if (client.isFetching({ queryKey: key }) > 0) {
    // The answer on its way may be older than this event. A first read is not restarted by an
    // invalidation alone, so it is given up first.
    void client.cancelQueries({ queryKey: key }).then(() => client.invalidateQueries({ queryKey: key }))
  } else if (status !== null && !before) {
    // Just added.
    void client.invalidateQueries({ queryKey: key })
  }
  if (list && before) {
    const items = status === null ? list.items.filter((m) => m !== before) : list.items.map((m) => (m === before ? { ...m, status } : m))
    client.setQueryData<MailboxList>(key, { ...list, items })
  }
  if (!before || before.status.state !== status?.state) void client.invalidateQueries({ queryKey: mailKeys.overview() })
}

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
  const mail = (...areas: MailArea[]) => {
    for (const area of areas) invalidate([...mailKeys.all, area])
  }

  switch (event.type) {
    // A (re)connection or a change of data mode: anything may have changed while we were away.
    case 'hello':
      invalidate(moneyKeys.all)
      invalidate(mailKeys.all)
      return
    // The data mode is money's; mail has its own, in its overview.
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
      // "Filtered out, last 30 days" starts a day later.
      mail('overview')
      return
    case 'mail.synced':
      // The mailbox's own count and newest email too.
      mail('overview', 'mailboxes', 'emails')
      return
    case 'mail.changed':
      mail('overview', 'emails', 'email')
      return
    case 'mailbox.status':
      applyMailboxStatus(client, event.mailboxId, event.status)
      if (event.status === null) {
        mail('emails', 'email')
        // Its statements' imports no longer name an email.
        run(['imports'])
      }
      return
    case 'contacts.changed':
      // An open email shows the rules of its sender. Emails that moved come with `mail.changed`.
      mail('contacts', 'email')
      return
  }
}
