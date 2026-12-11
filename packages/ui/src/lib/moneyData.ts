// The Money view's data, from one place whatever the data mode: the core's answers on live data,
// the sample adapter's (./sampleMoney) otherwise, in the same shapes. Components read these hooks
// and never ask which mode they are in, except to show the "Sample data" label.
//
// Actions go through a backend with the same two faces: the core's mutations (./queries) or the
// sample overlay, kept in memory. Each action that can be undone shows a toast with Undo.
import { createContext, useContext, useLayoutEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { UseQueryResult } from '@tanstack/react-query'
import type {
  AccountList,
  AccountSummary,
  Alert,
  AlertList,
  Category,
  CombinedEstimateResponse,
  ForecastResponse,
  ManualBalance,
  MerchantPage,
  MerchantSummary,
  Recurring,
  RecurringList,
  TransactionListItem,
  TransactionPage,
} from '@aide/shared'
import type { MerchantParams, TransactionParams } from './core'
import { useCore } from './coreContext'
import {
  useAccounts,
  useAlerts,
  useCombinedEstimate,
  useDeleteAccount,
  useDetachMerchant,
  useForecast,
  useMergeMerchant,
  useMerchants,
  usePatchAccount,
  usePatchMerchant,
  useRecurring,
  useSetAlertStatus,
  useSetBalance,
  useSetRecurringIgnored,
  useSetTransactionCategory,
  useTransactions,
} from './queries'
import { EMPTY_OVERLAY, type SampleBank, type SampleOverlay } from './sampleMoney'
import { merchantCategoryUndo, transactionCategoryUndo } from './moneyModel'
import { withAccountLabels } from './accountLabel'
import { useStore } from './store'
import { showToast } from '../components/ui/toastStore'

/** A part of the view's data: its value once known, and whether it is still coming or failed. */
export interface Loadable<T> {
  data: T | undefined
  /** Nothing to show yet: draw the shape of the content. */
  loading: boolean
  /** The request failed and there is nothing to show (CoreProblem says why). */
  failed: boolean
  /** The previous answer is on screen while a new one loads (paging, filters). */
  stale: boolean
}

function fromQuery<T>(q: UseQueryResult<T>): Loadable<T> {
  return { data: q.data, loading: q.isPending && !q.isError, failed: q.isError && q.data === undefined, stale: q.isPlaceholderData }
}

const ready = <T,>(data: T): Loadable<T> => ({ data, loading: false, failed: false, stale: false })

// ---------- the sample overlay: what the user changed while exploring sample data ----------

let overlay: SampleOverlay = EMPTY_OVERLAY
const overlayListeners = new Set<() => void>()
/** The sample overlay's store: the provider reads it, the sample backend writes it. */
export const overlayStore = {
  get: () => overlay,
  subscribe: (l: () => void) => {
    overlayListeners.add(l)
    return () => overlayListeners.delete(l)
  },
  update: (fn: (o: SampleOverlay) => SampleOverlay) => {
    overlay = fn(overlay)
    for (const l of overlayListeners) l()
  },
}

const without = <V,>(record: Readonly<Record<string, V>>, key: string): Record<string, V> => {
  const { [key]: _gone, ...rest } = record
  return rest
}

// ---------- context ----------

export interface MoneySource {
  sample: boolean
  /** The day the figures are for: the core's, or this device's in sample mode. */
  today: string
  bank: SampleBank | null
}

/** Filled by MoneyProvider (components/money/MoneyProvider.tsx). */
export const MoneyContext = createContext<MoneySource | null>(null)

export function useMoneySource(): MoneySource {
  const v = useContext(MoneyContext)
  if (!v) throw new Error('useMoneySource outside MoneyProvider')
  return v
}

// ---------- data hooks ----------

/** The account list with each account's name as the interface shows it (lib/accountLabel). */
export function useLabelledAccounts(list: AccountList | undefined): AccountList | undefined {
  const { t } = useTranslation()
  return useMemo(() => list && { ...list, items: withAccountLabels(list.items, t) }, [list, t])
}

export function useMoneyAccounts(): Loadable<AccountList> {
  const { bank } = useMoneySource()
  const q = useAccounts()
  const base = bank ? ready(bank.accounts) : fromQuery(q)
  const data = useLabelledAccounts(base.data)
  return { ...base, data }
}

export function useMoneyEstimate(): Loadable<CombinedEstimateResponse> {
  const { bank } = useMoneySource()
  const q = useCombinedEstimate()
  return bank ? ready(bank.estimate) : fromQuery(q)
}

/** The alerts Money lists (open and dismissed); the nav badge reads the same cached answer. */
export const MONEY_ALERT_PARAMS = { status: ['open', 'dismissed'] as ('open' | 'dismissed')[] }

export function useMoneyAlerts(): Loadable<AlertList> {
  const { bank } = useMoneySource()
  const q = useAlerts(MONEY_ALERT_PARAMS)
  return bank ? ready(bank.alerts) : fromQuery(q)
}

export function useMoneyRecurring(): Loadable<RecurringList> {
  const { bank } = useMoneySource()
  const q = useRecurring()
  return bank ? ready(bank.recurring) : fromQuery(q)
}

export function useMoneyForecast(accountId: string | undefined): Loadable<ForecastResponse> {
  const { bank } = useMoneySource()
  const q = useForecast(bank ? undefined : accountId)
  if (bank) return accountId ? ready(bank.forecast(accountId)) : { data: undefined, loading: true, failed: false, stale: false }
  if (accountId === undefined) return { data: undefined, loading: true, failed: false, stale: false }
  return fromQuery(q)
}

export function useMoneyTransactions(params: TransactionParams): Loadable<TransactionPage> {
  const { bank } = useMoneySource()
  const q = useTransactions(params)
  return bank ? ready(bank.transactions(params)) : fromQuery(q)
}

export function useMoneyMerchants(params: MerchantParams): Loadable<MerchantPage> {
  const { bank } = useMoneySource()
  const q = useMerchants(params)
  return bank ? ready(bank.merchants(params)) : fromQuery(q)
}

// ---------- actions ----------

interface Backend {
  setAlertStatus: (id: string, status: 'open' | 'dismissed') => Promise<unknown>
  setRecurringIgnored: (id: string, ignored: boolean) => Promise<unknown>
  setTransactionCategory: (id: string, category: Category | null) => Promise<unknown>
  getMerchant: (id: string) => Promise<MerchantSummary>
  setMerchantCategory: (id: string, category: Category | null) => Promise<unknown>
  merge: (keptId: string, mergedId: string) => Promise<unknown>
  detach: (keptId: string, key: string) => Promise<unknown>
  setBalance: (accountId: string, balance: ManualBalance) => Promise<unknown>
  /** null: back to the default label. */
  renameAccount: (accountId: string, name: string | null) => Promise<unknown>
  deleteAccount: (accountId: string) => Promise<unknown>
}

export interface MoneyActions {
  dismissAlert: (alert: Alert, title: string) => void
  reopenAlert: (alert: Alert) => void
  setRecurringIgnored: (series: Recurring, ignored: boolean) => void
  setTransactionCategory: (tx: TransactionListItem, category: Category | null) => void
  setMerchantCategory: (merchantId: string, merchantName: string, category: Category) => void
  mergeMerchant: (kept: { id: string; name: string }, merged: { id: string; name: string }) => void
  /** Resolves once saved, so the dialog can close; rejects when the core refused it. */
  setBalance: (accountId: string, accountName: string, balance: ManualBalance) => Promise<void>
  /**
   * A new name, or null for the default label; with Undo. `account` is as listed (its `name` the
   * label shown), so the undo knows whether the old name was the user's or the default.
   */
  renameAccount: (account: AccountSummary, name: string | null, newLabel: string) => void
  /** Removes the account and everything in it: no undo, the caller has confirmed. Rejects on failure. */
  removeAccount: (account: AccountSummary) => Promise<void>
}

export function useMoneyActions(): MoneyActions {
  const { bank } = useMoneySource()
  const { client, problems } = useCore()
  const store = useStore()
  const { t } = useTranslation()
  const alertStatus = useSetAlertStatus()
  const recurringIgnored = useSetRecurringIgnored()
  const txCategory = useSetTransactionCategory()
  const patchMerchant = usePatchMerchant()
  const merge = useMergeMerchant()
  const detach = useDetachMerchant()
  const balance = useSetBalance()
  const patchAccount = usePatchAccount()
  const deleteAccount = useDeleteAccount()

  // The latest bank, store and mutations, for undo callbacks that run several renders later.
  const latest = useRef({ bank, store, alertStatus, recurringIgnored, txCategory, patchMerchant, merge, detach, balance, patchAccount, deleteAccount })
  useLayoutEffect(() => {
    latest.current = { bank, store, alertStatus, recurringIgnored, txCategory, patchMerchant, merge, detach, balance, patchAccount, deleteAccount }
  })
  const sample = bank !== null

  const backend = useMemo<Backend>(() => {
    const m = () => latest.current
    if (!sample) {
      return {
        setAlertStatus: (id, status) => m().alertStatus.mutateAsync({ id, status }),
        setRecurringIgnored: (id, ignored) => m().recurringIgnored.mutateAsync({ id, ignored }),
        setTransactionCategory: (id, category) => m().txCategory.mutateAsync({ id, category }),
        getMerchant: async (id) => {
          if (!client) throw new Error('No core client')
          return client.getMerchant(id)
        },
        setMerchantCategory: (id, category) => m().patchMerchant.mutateAsync({ id, patch: { category } }),
        merge: (id, mergedId) => m().merge.mutateAsync({ id, mergedId }),
        detach: (id, key) => m().detach.mutateAsync({ id, key }),
        setBalance: (id, b) => m().balance.mutateAsync({ id, balance: b }),
        renameAccount: (id, name) => m().patchAccount.mutateAsync({ id, patch: { name } }),
        deleteAccount: (id) => m().deleteAccount.mutateAsync(id),
      }
    }
    const done = Promise.resolve()
    return {
      setAlertStatus: (id, status) => {
        const sampleId = latest.current.bank?.sampleAlertId(id)
        if (sampleId) (status === 'dismissed' ? latest.current.store.dismissAlert : latest.current.store.restoreAlert)(sampleId)
        return done
      },
      setRecurringIgnored: (id, ignored) => {
        overlayStore.update((o) => ({ ...o, ignored: ignored ? [...o.ignored.filter((x) => x !== id), id] : o.ignored.filter((x) => x !== id) }))
        return done
      },
      setTransactionCategory: (id, category) => {
        overlayStore.update((o) => ({ ...o, txCategory: category === null ? without(o.txCategory, id) : { ...o.txCategory, [id]: category } }))
        return done
      },
      getMerchant: async (id) => {
        const m = latest.current.bank?.merchant(id)
        if (!m) throw new Error(`No sample merchant ${id}`)
        return m
      },
      setMerchantCategory: (id, category) => {
        overlayStore.update((o) => ({
          ...o,
          merchantCategory: category === null ? without(o.merchantCategory, id) : { ...o.merchantCategory, [id]: category },
        }))
        return done
      },
      merge: (keptId, mergedId) => {
        overlayStore.update((o) => ({ ...o, merges: { ...o.merges, [mergedId]: keptId } }))
        return done
      },
      detach: (_keptId, key) => {
        const id = latest.current.bank?.idForKey(key)
        if (id) overlayStore.update((o) => ({ ...o, merges: without(o.merges, id) }))
        return done
      },
      setBalance: (id, b) => {
        overlayStore.update((o) => ({ ...o, balances: { ...o.balances, [id]: b } }))
        return done
      },
      renameAccount: (id, name) => {
        overlayStore.update((o) => ({ ...o, names: name === null ? without(o.names, id) : { ...o.names, [id]: name } }))
        return done
      },
      // The sample household has one account and it stays: the Accounts view offers no removal there.
      deleteAccount: () => Promise.reject(new Error('Sample accounts cannot be removed')),
    }
  }, [sample, client])

  return useMemo<MoneyActions>(() => {
    // Failures are already reported by the query client (CoreProblem); the action just stops.
    const quiet = (p: Promise<unknown>) => void p.catch(() => undefined)
    const category = (c: Category) => t(`category.${c}`)
    return {
      dismissAlert: (alert, title) => {
        quiet(
          backend.setAlertStatus(alert.id, 'dismissed').then(() =>
            showToast({ message: t('money.alerts.dismissed', { title }), undo: () => quiet(backend.setAlertStatus(alert.id, 'open')) }),
          ),
        )
      },
      reopenAlert: (alert) => quiet(backend.setAlertStatus(alert.id, 'open')),
      setRecurringIgnored: (series, ignored) => {
        quiet(
          backend.setRecurringIgnored(series.id, ignored).then(() =>
            showToast({
              message: t(ignored ? 'money.recurring.ignoredToast' : 'money.recurring.unignoredToast', { name: series.merchantName }),
              undo: () => quiet(backend.setRecurringIgnored(series.id, !ignored)),
            }),
          ),
        )
      },
      setTransactionCategory: (tx, next) => {
        const back = transactionCategoryUndo(tx)
        const merchant = tx.merchantName ?? tx.description
        quiet(
          backend.setTransactionCategory(tx.id, next).then(() =>
            showToast({
              message: next === null ? t('money.category.withdrawnToast', { merchant }) : t('money.category.txToast', { category: category(next) }),
              undo: () => quiet(backend.setTransactionCategory(tx.id, back)),
            }),
          ),
        )
      },
      setMerchantCategory: (merchantId, merchantName, next) => {
        quiet(
          backend
            .getMerchant(merchantId)
            .catch((err: unknown) => {
              problems.report(err)
              throw err
            })
            .then(async (before) => {
              await backend.setMerchantCategory(merchantId, next)
              showToast({
                message: t('money.category.merchantToast', { merchant: merchantName, category: category(next) }),
                undo: () => quiet(backend.setMerchantCategory(merchantId, merchantCategoryUndo(before))),
              })
            }),
        )
      },
      mergeMerchant: (kept, merged) => {
        quiet(
          backend
            .getMerchant(merged.id)
            .catch((err: unknown) => {
              problems.report(err)
              throw err
            })
            .then(async (before) => {
              await backend.merge(kept.id, merged.id)
              showToast({
                message: t('money.merge.toast', { merged: merged.name, kept: kept.name }),
                // Splits the merged merchant's own key back out; its aliases, if it had any, stay.
                undo: () => quiet(backend.detach(kept.id, before.key)),
              })
            }),
        )
      },
      setBalance: async (accountId, accountName, b) => {
        await backend.setBalance(accountId, b)
        showToast({ message: t('money.balance.saved', { account: accountName }) })
      },
      renameAccount: (account, name, newLabel) => {
        const back = account.nameIsDefault ? null : account.name
        quiet(
          backend.renameAccount(account.id, name).then(() =>
            showToast({
              message: t('accounts.renamed', { name: newLabel }),
              undo: () => quiet(backend.renameAccount(account.id, back)),
            }),
          ),
        )
      },
      removeAccount: async (account) => {
        await backend.deleteAccount(account.id)
        showToast({ message: t('accounts.removed', { name: account.name }) })
      },
    }
  }, [backend, t, problems])
}
