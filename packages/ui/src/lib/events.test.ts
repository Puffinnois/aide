import { describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryObserver, type QueryKey } from '@tanstack/react-query'
import { EventSchema, MailboxListSchema, type CoreEvent, type ImportSettings, type MailboxList, type MailboxStatus, type WatchStatus } from '@aide/shared'
import { applyEvent } from './events'
import { mailKeys, moneyKeys } from './queryKeys'
import { mailRecorded } from './testdata/mailRecorded'

const A = '00000000-0000-4000-8000-00000000000a'
const B = '00000000-0000-4000-8000-00000000000b'

const KEYS: Record<string, QueryKey> = {
  accounts: moneyKeys.accounts(),
  forecastA: moneyKeys.forecast(A),
  forecastB: moneyKeys.forecast(B),
  estimateA: moneyKeys.estimate(A),
  anchorsA: moneyKeys.anchors(A),
  transactions: moneyKeys.transactions({ accountId: A, offset: 25 }),
  alerts: moneyKeys.alerts({ status: ['open'] }),
  recurring: moneyKeys.recurring(),
  imports: moneyKeys.imports(),
  merchants: moneyKeys.merchants({ q: 'mono' }),
  bankProfiles: moneyKeys.bankProfiles(),
  watch: moneyKeys.watch(),
  importSettings: moneyKeys.importSettings(),
}

/** Fills every key, applies the event, returns the names of the keys it made stale. */
function staleAfter(event: CoreEvent): string[] {
  const qc = new QueryClient()
  for (const key of Object.values(KEYS)) qc.setQueryData(key, { cached: true })
  applyEvent(qc, event)
  return Object.entries(KEYS)
    .filter(([, key]) => qc.getQueryState(key)?.isInvalidated)
    .map(([name]) => name)
    .sort()
}

const status = {
  name: 'aide-core' as const,
  version: '0.1.0',
  apiVersion: 'v1' as const,
  schemaVersion: 3,
  dataMode: 'live' as const,
  agent: false,
  startedAt: '2026-12-11T09:00:00.000Z',
}

describe('applyEvent', () => {
  it('refetches everything on (re)connect and when the data mode changes', () => {
    const all = Object.keys(KEYS).sort()
    expect(staleAfter({ type: 'hello', status })).toEqual(all)
    expect(staleAfter({ type: 'status.changed', status })).toEqual(all)
  })

  it('refreshes forecasts, estimates and the figures in the display currency on a settings change', () => {
    expect(staleAfter({ type: 'settings.changed', settings: { locale: 'fr', theme: 'dark', displayCurrency: 'EUR', safetyBufferMinor: 0 } })).toEqual([
      'accounts',
      'estimateA',
      'forecastA',
      'forecastB',
      'transactions',
    ])
  })

  it('refreshes only the converted figures when new exchange rates arrive', () => {
    expect(staleAfter({ type: 'rates.changed', source: 'ecb', date: '2026-12-11' })).toEqual(['accounts', 'transactions'])
  })

  it('refreshes the estimate of every account together whenever one account’s estimate moves', () => {
    const combinedStale = (event: CoreEvent) => {
      const qc = new QueryClient()
      qc.setQueryData(moneyKeys.combinedEstimate(), { cached: true })
      applyEvent(qc, event)
      return qc.getQueryState(moneyKeys.combinedEstimate())?.isInvalidated === true
    }
    expect(combinedStale({ type: 'transactions.changed', accountIds: [B] })).toBe(true)
    expect(combinedStale({ type: 'recurring.changed', accountIds: [A] })).toBe(true)
    expect(combinedStale({ type: 'rates.changed', source: 'ecb', date: '2026-12-11' })).toBe(true)
    expect(combinedStale({ type: 'day.changed', today: '2026-12-12' })).toBe(true)
    expect(combinedStale({ type: 'alerts.changed', accountIds: [A] })).toBe(false)
  })

  it('refreshes the lists an import touches, and only the named accounts’ forecasts', () => {
    expect(
      staleAfter({
        type: 'import.finished',
        import: {
          source: 'upload',
          filename: 'statement.ofx',
          status: 'imported',
          runId: null,
          format: 'ofx',
          accountIds: [A],
          newCount: 3,
          knownCount: 0,
          conflictCount: 0,
          needs: [],
          errorCode: null,
        },
      }),
    ).toEqual(['accounts', 'alerts', 'anchorsA', 'estimateA', 'forecastA', 'imports', 'merchants', 'recurring', 'transactions'])
  })

  it('refreshes accounts and their analysis when accounts change', () => {
    expect(staleAfter({ type: 'accounts.changed', accountIds: [A] })).toEqual(['accounts', 'anchorsA', 'estimateA', 'forecastA'])
    // No ids: every account's analysis.
    expect(staleAfter({ type: 'accounts.changed', accountIds: [] })).toEqual(['accounts', 'anchorsA', 'estimateA', 'forecastA', 'forecastB'])
  })

  it('refreshes only alerts when alerts change', () => {
    expect(staleAfter({ type: 'alerts.changed', accountIds: [A] })).toEqual(['alerts'])
  })

  it('maps the other money events', () => {
    expect(staleAfter({ type: 'transactions.changed', accountIds: [B] })).toEqual(['forecastB', 'merchants', 'transactions'])
    expect(staleAfter({ type: 'recurring.changed', accountIds: [A] })).toEqual(['estimateA', 'forecastA', 'recurring'])
    expect(staleAfter({ type: 'merchants.changed', merchantIds: [A] })).toEqual(['merchants', 'recurring', 'transactions'])
    expect(staleAfter({ type: 'bank-profiles.changed', profileIds: ['fr/example-bank'] })).toEqual(['bankProfiles'])
    expect(staleAfter({ type: 'day.changed', today: '2026-12-12' })).toEqual(['accounts', 'alerts', 'estimateA', 'forecastA', 'forecastB', 'recurring'])
  })

  it('writes the state the watch and import-settings events carry', () => {
    const qc = new QueryClient()
    const watch: WatchStatus = { state: 'watching', folders: [], waiting: [] }
    const importSettings: ImportSettings = {
      folder: '/home/me/Aide/Import',
      folderIsDefault: true,
      watch: true,
      extraFolder: null,
      downloadsFolder: '/home/me/Downloads',
    }
    applyEvent(qc, { type: 'watch.changed', watch })
    applyEvent(qc, { type: 'import-settings.changed', importSettings })
    expect(qc.getQueryData(moneyKeys.watch())).toEqual(watch)
    expect(qc.getQueryData(moneyKeys.importSettings())).toEqual(importSettings)
  })
})

const MAIL_KEYS: Record<string, QueryKey> = {
  overview: mailKeys.overview(),
  mailboxes: mailKeys.mailboxes(),
  presets: mailKeys.presets(),
  settings: mailKeys.settings(),
  importance: mailKeys.importance(),
  emails: mailKeys.emails({ group: 'unsorted', status: 'open' }),
  email: mailKeys.email(A),
  contacts: mailKeys.contacts(),
  allContacts: mailKeys.contacts(true),
  accounts: moneyKeys.accounts(),
  imports: moneyKeys.imports(),
}

/** As staleAfter, with a real list of mailboxes in the cache, which it also returns. */
function mailAfter(event: CoreEvent, mailboxes: MailboxList | null = MailboxListSchema.parse(mailRecorded.mailboxes)) {
  const qc = new QueryClient()
  for (const key of Object.values(MAIL_KEYS)) qc.setQueryData(key, { cached: true })
  if (mailboxes) qc.setQueryData(mailKeys.mailboxes(), mailboxes)
  else qc.removeQueries({ queryKey: mailKeys.mailboxes() })
  applyEvent(qc, event)
  const stale = Object.entries(MAIL_KEYS)
    .filter(([, key]) => qc.getQueryState(key)?.isInvalidated)
    .map(([name]) => name)
    .sort()
  return { stale, list: qc.getQueryData<MailboxList>(mailKeys.mailboxes()) }
}

describe('mail events', () => {
  const mailboxes = MailboxListSchema.parse(mailRecorded.mailboxes)
  const [first] = mailboxes.items

  it('are those the core sends', () => {
    for (const event of mailRecorded.events) expect(EventSchema.safeParse(event).success, event.type).toBe(true)
  })

  it('refetch everything on (re)connect; a change of money’s data mode is not mail’s', () => {
    expect(mailAfter({ type: 'hello', status }).stale).toEqual(Object.keys(MAIL_KEYS).sort())
    expect(mailAfter({ type: 'status.changed', status }).stale).toEqual(['accounts', 'imports'])
  })

  it('refetch the lists, the overview and the counts when mail arrives', () => {
    expect(mailAfter({ type: 'mail.synced', mailboxId: A, newCount: 3 }).stale).toEqual(['emails', 'mailboxes', 'overview'])
  })

  it('refetch the lists, the overview and the open email when emails change', () => {
    expect(mailAfter({ type: 'mail.changed', mailboxIds: [A] }).stale).toEqual(['email', 'emails', 'overview'])
  })

  it('refetch the rules, and the open email that shows its sender’s', () => {
    expect(mailAfter({ type: 'contacts.changed', contactIds: [A] }).stale).toEqual(['allContacts', 'contacts', 'email'])
  })

  it('refetch the overview when the day changes: its period moves', () => {
    expect(mailAfter({ type: 'day.changed', today: '2026-12-22' }).stale).toEqual(['accounts', 'overview'])
  })

  it('write a mailbox’s status in place, and refetch the overview only for a change of state', () => {
    const reading = (done: number): MailboxStatus => ({ state: 'syncing', lastSyncedAt: null, progress: { done, total: 870 } })
    const started = mailAfter({ type: 'mailbox.status', mailboxId: first.id, status: reading(50) })
    expect(started.stale).toEqual(['overview'])
    expect(started.list?.items).toEqual([{ ...first, status: reading(50) }, ...mailboxes.items.slice(1)])
    const further = mailAfter({ type: 'mailbox.status', mailboxId: first.id, status: reading(100) }, started.list)
    expect(further.stale).toEqual([])
    expect(further.list?.items[0].status).toEqual(reading(100))
  })

  it('refetch the list for a mailbox it does not know', () => {
    const status: MailboxStatus = { state: 'up-to-date', lastSyncedAt: null }
    expect(mailAfter({ type: 'mailbox.status', mailboxId: B, status }).stale).toEqual(['mailboxes', 'overview'])
    expect(mailAfter({ type: 'mailbox.status', mailboxId: B, status }, null).stale).toEqual(['overview'])
  })

  it('take a removed mailbox out, with its mail and its imports’ source', () => {
    const removed = mailAfter({ type: 'mailbox.status', mailboxId: first.id, status: null })
    expect(removed.list?.items).toEqual(mailboxes.items.slice(1))
    expect(removed.stale).toEqual(['email', 'emails', 'imports', 'overview'])
  })

  it('refetch a list that was being read when the status came: that answer may be older', async () => {
    const qc = new QueryClient()
    let reads = 0
    const later: MailboxList = { items: [{ ...first, status: { state: 'up-to-date', lastSyncedAt: null } }] }
    // The first answer never comes back before the event; the second is what the core has since.
    const queryFn = () => (reads++ === 0 ? new Promise<MailboxList>(() => {}) : Promise.resolve(later))
    const stop = new QueryObserver<MailboxList>(qc, { queryKey: mailKeys.mailboxes(), queryFn }).subscribe(() => {})
    applyEvent(qc, { type: 'mailbox.status', mailboxId: first.id, status: later.items[0].status })
    await vi.waitFor(() => expect(qc.getQueryData(mailKeys.mailboxes())).toEqual(later))
    expect(reads).toBe(2)
    stop()
  })
})
