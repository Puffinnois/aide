// Query and mutation hooks for the money API, over the typed client (./core), whose responses are
// checked against the shared zod schemas. Queries run only on live data (useLiveData): in sample
// mode the views read the sample store and these stay idle. Core events keep them fresh (./events).
import {
  keepPreviousData,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type QueryKey,
} from '@tanstack/react-query'
import type {
  AccountList,
  AccountPatch,
  AlertList,
  CsvPreviewRequest,
  ImportSettingsPatch,
  ManualBalance,
  MerchantPatch,
  RecurringList,
  Category,
  TransactionPage,
} from '@aide/shared'
import type { AlertParams, CoreClient, MerchantParams, Paging, RecurringParams, TransactionParams } from './core'
import { useCore, useLiveData } from './coreContext'
import type { ImportSource } from './importFlow'
import { moneyKeys, previewKeys } from './queryKeys'

export { moneyKeys, previewKeys }

/** The client, for hooks that only run on live data (so a client exists). */
function useClient(): { client: CoreClient | null; enabled: boolean } {
  const { client } = useCore()
  const live = useLiveData()
  return { client, enabled: live && client !== null }
}

function need(client: CoreClient | null): CoreClient {
  if (!client) throw new Error('No core client: queries run only on live data')
  return client
}

// ---------- queries ----------

export function useAccounts() {
  const { client, enabled } = useClient()
  return useQuery({ queryKey: moneyKeys.accounts(), queryFn: () => need(client).listAccounts(), enabled })
}

export function useForecast(accountId: string | undefined) {
  const { client, enabled } = useClient()
  return useQuery({
    queryKey: moneyKeys.forecast(accountId ?? ''),
    queryFn: () => need(client).getForecast(accountId ?? ''),
    enabled: enabled && accountId !== undefined,
  })
}

export function useEstimate(accountId: string | undefined) {
  const { client, enabled } = useClient()
  return useQuery({
    queryKey: moneyKeys.estimate(accountId ?? ''),
    queryFn: () => need(client).getEstimate(accountId ?? ''),
    enabled: enabled && accountId !== undefined,
  })
}

/** "Committed each month" and "day to day" across accounts, in the display currency. */
export function useCombinedEstimate() {
  const { client, enabled } = useClient()
  return useQuery({ queryKey: moneyKeys.combinedEstimate(), queryFn: () => need(client).getCombinedEstimate(), enabled })
}

export function useAnchors(accountId: string | undefined) {
  const { client, enabled } = useClient()
  return useQuery({
    queryKey: moneyKeys.anchors(accountId ?? ''),
    queryFn: () => need(client).getAnchors(accountId ?? ''),
    enabled: enabled && accountId !== undefined,
  })
}

/** One page of transactions. The previous page stays on screen while the next one loads. */
export function useTransactions(params: TransactionParams = {}) {
  const { client, enabled } = useClient()
  return useQuery({
    queryKey: moneyKeys.transactions(params),
    queryFn: () => need(client).listTransactions(params),
    enabled,
    placeholderData: keepPreviousData,
  })
}

export function useAlerts(params: AlertParams = {}) {
  const { client, enabled } = useClient()
  return useQuery({ queryKey: moneyKeys.alerts(params), queryFn: () => need(client).listAlerts(params), enabled })
}

export function useRecurring(params: RecurringParams = {}) {
  const { client, enabled } = useClient()
  return useQuery({ queryKey: moneyKeys.recurring(params), queryFn: () => need(client).listRecurring(params), enabled })
}

export function useImports(params: Paging = {}) {
  const { client, enabled } = useClient()
  return useQuery({
    queryKey: moneyKeys.imports(params),
    queryFn: () => need(client).listImports(params),
    enabled,
    placeholderData: keepPreviousData,
  })
}

export function useMerchants(params: MerchantParams = {}) {
  const { client, enabled } = useClient()
  return useQuery({
    queryKey: moneyKeys.merchants(params),
    queryFn: () => need(client).listMerchants(params),
    enabled,
    placeholderData: keepPreviousData,
  })
}

/**
 * Saved and shipped CSV profiles. Like the watched folder, the import flow needs them before the
 * first account exists (to name the profiles a file looks like), so this runs whenever a core does.
 */
export function useBankProfiles() {
  const { client, connection } = useCore()
  return useQuery({
    queryKey: moneyKeys.bankProfiles(),
    queryFn: () => need(client).listBankProfiles(),
    enabled: client !== null && connection.kind === 'connected',
  })
}

// Each uploaded file's bytes get a number for the preview's query key: a Blob has no identity a
// key can hold, and the same bytes are sent with every preview of one file.
const blobKeys = new WeakMap<Blob, number>()
let nextBlobKey = 0
function sourceKey(source: ImportSource): string {
  if (source.kind === 'waiting') return `waiting:${source.id}`
  if (source.kind === 'email') return `email:${source.emailId}:${source.index}`
  let n = blobKeys.get(source.file)
  if (n === undefined) blobKeys.set(source.file, (n = ++nextBlobKey))
  return `upload:${n}`
}

/**
 * The core's reading of a file with the profile the column check is editing (null: nothing to
 * read). Kept for the file's life, as the bytes do not change; the previous answer stays shown
 * while the next is read, and a failure is not retried: the dialog falls back to its wording.
 */
export function useCsvPreview(source: ImportSource, request: CsvPreviewRequest | null) {
  const { client, connection } = useCore()
  return useQuery({
    queryKey: previewKeys.csv(sourceKey(source), request),
    queryFn: () => {
      const c = need(client)
      const body = request as CsvPreviewRequest
      if (source.kind === 'email') return c.previewStatement(source.emailId, source.index, body)
      return source.kind === 'upload' ? c.previewImport(source.file, body) : c.previewWaiting(source.id, body)
    },
    enabled: client !== null && connection.kind === 'connected' && request !== null,
    staleTime: Infinity,
    gcTime: 5 * 60_000,
    retry: false,
    placeholderData: keepPreviousData,
  })
}

/**
 * The watched folder and its waiting files. Unlike the money lists this is useful before the
 * first account exists (a waiting file may be the first statement), so it runs whenever a core does.
 */
export function useWatch() {
  const { client, connection } = useCore()
  return useQuery({
    queryKey: moneyKeys.watch(),
    queryFn: () => need(client).getWatch(),
    enabled: client !== null && connection.kind === 'connected',
  })
}

export function useImportSettings() {
  const { client, connection } = useCore()
  return useQuery({
    queryKey: moneyKeys.importSettings(),
    queryFn: () => need(client).getImportSettings(),
    enabled: client !== null && connection.kind === 'connected',
  })
}

// ---------- optimistic helpers ----------

type Snapshot = [QueryKey, unknown][]

/** Applies `fn` to every cached query under `prefix` and returns what to restore on failure. */
async function patchCached<T>(qc: QueryClient, prefix: QueryKey, fn: (data: T) => T): Promise<Snapshot> {
  await qc.cancelQueries({ queryKey: prefix })
  const snapshot = qc.getQueriesData<T>({ queryKey: prefix })
  for (const [key, data] of snapshot) if (data !== undefined) qc.setQueryData<T>(key, fn(data))
  return snapshot
}

function restore(qc: QueryClient, snapshot: Snapshot | undefined) {
  for (const [key, data] of snapshot ?? []) qc.setQueryData(key, data)
}

const area = (name: string): QueryKey => [...moneyKeys.all, name]

// ---------- mutations ----------
// Each one reports failures through the query client's mutation cache (one place, see
// problems.ts) and refetches what it touched; the core's events would too, but the user
// should not have to wait for them.

/** Dismiss or reopen an alert, at once on screen. */
export function useSetAlertStatus() {
  const qc = useQueryClient()
  const { client } = useCore()
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'open' | 'dismissed' }) => need(client).patchAlert(id, { status }),
    onMutate: async ({ id, status }) => ({
      snapshot: await patchCached<AlertList>(qc, area('alerts'), (list) => ({
        items: list.items.map((a) => (a.id === id ? { ...a, status } : a)),
      })),
    }),
    onError: (_err, _vars, ctx) => restore(qc, ctx?.snapshot),
    onSettled: () => qc.invalidateQueries({ queryKey: area('alerts') }),
  })
}

/** "This is not a recurring payment", or give it back to the analysis. */
export function useSetRecurringIgnored() {
  const qc = useQueryClient()
  const { client } = useCore()
  return useMutation({
    mutationFn: ({ id, ignored }: { id: string; ignored: boolean }) => need(client).patchRecurring(id, { ignored }),
    // Ignoring is known in advance; un-ignoring returns the state the analysis decides.
    onMutate: async ({ id, ignored }) =>
      ignored
        ? {
            snapshot: await patchCached<RecurringList>(qc, area('recurring'), (list) => ({
              items: list.items.map((r) => (r.id === id ? { ...r, state: 'ignored' as const } : r)),
            })),
          }
        : { snapshot: undefined },
    onError: (_err, _vars, ctx) => restore(qc, ctx?.snapshot),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: area('recurring') })
      void qc.invalidateQueries({ queryKey: area('forecast') })
      void qc.invalidateQueries({ queryKey: area('estimate') })
    },
  })
}

/** The user's own category for one transaction; null withdraws it (the merchant's applies again). */
export function useSetTransactionCategory() {
  const qc = useQueryClient()
  const { client } = useCore()
  return useMutation({
    mutationFn: ({ id, category }: { id: string; category: Category | null }) => need(client).patchTransaction(id, { category }),
    onMutate: async ({ id, category }) => ({
      // A withdrawn category is only known once the core answers: the row keeps its figure till then.
      snapshot: await patchCached<TransactionPage>(qc, area('transactions'), (page) => ({
        ...page,
        items: page.items.map((t) => (t.id !== id ? t : category === null ? { ...t, categoryByUser: false } : { ...t, category, categoryByUser: true, uncategorised: false })),
      })),
    }),
    onError: (_err, _vars, ctx) => restore(qc, ctx?.snapshot),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: area('transactions') })
      void qc.invalidateQueries({ queryKey: area('estimate') })
    },
  })
}

/** Rename an account (or change its type or bank), at once on screen. */
export function usePatchAccount() {
  const qc = useQueryClient()
  const { client } = useCore()
  return useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: AccountPatch }) => need(client).patchAccount(id, patch),
    onMutate: async ({ id, patch }) => ({
      snapshot: await patchCached<AccountList>(qc, moneyKeys.accounts(), (list) => ({
        ...list,
        items: list.items.map((a) =>
          a.id === id
            ? {
                ...a,
                name: patch.name ?? a.name,
                nameIsDefault: patch.name === null ? true : patch.name !== undefined ? false : a.nameIsDefault,
                type: patch.type ?? a.type,
                institution: patch.institution === undefined ? a.institution : patch.institution,
              }
            : a,
        ),
      })),
    }),
    onError: (_err, _vars, ctx) => restore(qc, ctx?.snapshot),
    onSettled: () => qc.invalidateQueries({ queryKey: moneyKeys.accounts() }),
  })
}

/** A balance the user typed in: the forecast and the alerts depend on it. */
export function useSetBalance() {
  const qc = useQueryClient()
  const { client } = useCore()
  return useMutation({
    mutationFn: ({ id, balance }: { id: string; balance: ManualBalance }) => need(client).setBalance(id, balance),
    onSettled: (_data, _err, { id }) => {
      void qc.invalidateQueries({ queryKey: moneyKeys.accounts() })
      void qc.invalidateQueries({ queryKey: moneyKeys.forecast(id) })
      void qc.invalidateQueries({ queryKey: moneyKeys.estimate(id) })
      void qc.invalidateQueries({ queryKey: moneyKeys.anchors(id) })
      void qc.invalidateQueries({ queryKey: area('alerts') })
    },
  })
}

/** Removes an account and everything in it. The core has no undo: the interface confirms first. */
export function useDeleteAccount() {
  const qc = useQueryClient()
  const { client } = useCore()
  return useMutation({
    mutationFn: (id: string) => need(client).deleteAccount(id),
    onSettled: () => qc.invalidateQueries({ queryKey: moneyKeys.all }),
  })
}

function useMerchantMutation<V, R>(fn: (client: CoreClient, vars: V) => Promise<R>) {
  const qc = useQueryClient()
  const { client } = useCore()
  return useMutation({
    mutationFn: (vars: V) => fn(need(client), vars),
    onSettled: () => {
      for (const name of ['merchants', 'transactions', 'recurring', 'estimate']) void qc.invalidateQueries({ queryKey: area(name) })
    },
  })
}

/** Rename, note or recategorise a merchant; a new category applies to its past transactions. */
export const usePatchMerchant = () =>
  useMerchantMutation((c, { id, patch }: { id: string; patch: MerchantPatch }) => c.patchMerchant(id, patch))

/** "These two are the same": `mergedId` is folded into `id`. Undone with useDetachMerchant. */
export const useMergeMerchant = () =>
  useMerchantMutation((c, { id, mergedId }: { id: string; mergedId: string }) => c.mergeMerchant(id, mergedId))

export const useDetachMerchant = () =>
  useMerchantMutation((c, { id, key }: { id: string; key: string }) => c.detachMerchant(id, key))

/** The import folders. A refused folder is shown beside the field (meta.inline), not as a core problem. */
export function usePatchImportSettings() {
  const qc = useQueryClient()
  const { client } = useCore()
  return useMutation({
    meta: { inline: true },
    mutationFn: (patch: ImportSettingsPatch) => need(client).patchImportSettings(patch),
    onSuccess: (settings) => qc.setQueryData(moneyKeys.importSettings(), settings),
  })
}
