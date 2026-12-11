import { describe, expect, it } from 'vitest'
import { QueryClient, type QueryKey } from '@tanstack/react-query'
import type { CoreEvent, ImportSettings, WatchStatus } from '@aide/shared'
import { applyEvent } from './events'
import { moneyKeys } from './queryKeys'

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
