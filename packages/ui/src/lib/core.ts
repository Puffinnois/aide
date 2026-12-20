// Typed client for the local core service. Every response is checked against
// the shared zod schemas, so a mismatched core fails loudly instead of
// feeding the interface malformed data.
import {
  AccountAnchorsSchema,
  AccountDeletedSchema,
  AccountListSchema,
  AccountSummarySchema,
  AlertListSchema,
  AlertSchema,
  AUTH_SCHEME,
  BankProfileListSchema,
  CombinedEstimateResponseSchema,
  CsvPreviewResultSchema,
  ErrorSchema,
  EstimateResponseSchema,
  EventSchema,
  ForecastResponseSchema,
  IMPORT_OPTIONS_HEADER,
  ImportResultSchema,
  ImportRunPageSchema,
  ImportRunSchema,
  ImportSettingsSchema,
  ManualBalanceResultSchema,
  MerchantDetachedSchema,
  MerchantPageSchema,
  MerchantSummarySchema,
  RecurringListSchema,
  RecurringSchema,
  ROUTES,
  routePath,
  SettingsSchema,
  StatusSchema,
  TransactionPageSchema,
  TransactionSchema,
  WatchStatusSchema,
  type AccountCreate,
  type AccountPatch,
  type AideBridge,
  type AlertKind,
  type AlertPatch,
  type AlertStatus,
  type BankProfileOrigin,
  type Category,
  type CoreEvent,
  type CsvPreviewRequest,
  type ImportAnswers,
  type ImportSettingsPatch,
  type ImportUploadOptions,
  type ManualBalance,
  type MerchantPatch,
  type RecurringPatch,
  type RecurringState,
  type Settings,
  type SettingsPatch,
  type Status,
  type TransactionPatch,
} from '@aide/shared'

declare global {
  interface Window {
    aide?: AideBridge
  }
}

export interface CoreEndpoint {
  apiBase: string
  token: string
}

/** The desktop preload wins; `VITE_AIDE_API`/`VITE_AIDE_TOKEN` serve browser development. */
export function resolveEndpoint(
  bridge: AideBridge | undefined = globalThis.window?.aide,
  env: { VITE_AIDE_API?: string; VITE_AIDE_TOKEN?: string } = import.meta.env,
): CoreEndpoint | null {
  if (bridge) return { apiBase: bridge.apiBase, token: bridge.token }
  if (env.VITE_AIDE_API && env.VITE_AIDE_TOKEN) return { apiBase: env.VITE_AIDE_API, token: env.VITE_AIDE_TOKEN }
  return null
}

export class CoreError extends Error {
  readonly code: string
  constructor(code: string, message: string) {
    super(message)
    this.name = 'CoreError'
    this.code = code
  }
}

interface Parser<T> {
  safeParse(data: unknown): { success: true; data: T } | { success: false; error: { message: string } }
}

// Query parameters as the interface holds them. The core's schemas read strings
// (TransactionQuerySchema and the others); `toQuery` writes them.
export interface Paging {
  limit?: number
  offset?: number
}
export interface TransactionParams extends Paging {
  accountId?: string
  from?: string
  to?: string
  merchantId?: string
  category?: Category
  importRunId?: string
  q?: string
  minAmount?: number
  maxAmount?: number
}
export interface AlertParams {
  accountId?: string
  status?: AlertStatus[]
  kind?: AlertKind[]
}
export interface RecurringParams {
  accountId?: string
  state?: RecurringState[]
}
export interface MerchantParams extends Paging {
  q?: string
  category?: Category
  uncategorised?: boolean
  accountId?: string
}

type QueryValue = string | number | boolean | readonly string[] | undefined

/** "?a=1&b=x,y", skipping empty values; "" when nothing is left. */
export function toQuery(params: Record<string, QueryValue> = {}): string {
  const q = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === '') continue
    if (Array.isArray(value)) {
      if (value.length > 0) q.set(key, value.join(','))
    } else q.set(key, String(value))
  }
  const text = q.toString()
  return text ? `?${text}` : ''
}

export type SocketState = 'connecting' | 'open' | 'closed'

export interface SubscribeOptions {
  onEvent: (event: CoreEvent) => void
  onState?: (state: SocketState) => void
}

export interface CoreClientOptions {
  fetch?: typeof fetch
  WebSocket?: typeof WebSocket
  /** Reconnect delays grow from `minDelay` and double up to `maxDelay`, in ms. */
  minDelay?: number
  maxDelay?: number
}

export type CoreClient = ReturnType<typeof createCoreClient>

export function createCoreClient(endpoint: CoreEndpoint, options: CoreClientOptions = {}) {
  const doFetch = options.fetch ?? globalThis.fetch.bind(globalThis)
  const Socket = options.WebSocket ?? globalThis.WebSocket
  const minDelay = options.minDelay ?? 500
  const maxDelay = options.maxDelay ?? 15_000
  const base = endpoint.apiBase.replace(/\/+$/, '')

  async function request<T>(path: string, schema: Parser<T>, init: RequestInit = {}): Promise<T> {
    let res: Response
    try {
      res = await doFetch(base + path, {
        ...init,
        headers: { ...init.headers, authorization: `${AUTH_SCHEME} ${endpoint.token}` },
      })
    } catch (err) {
      throw new CoreError('unreachable', err instanceof Error ? err.message : String(err))
    }
    const body: unknown = await res.json().catch(() => undefined)
    if (!res.ok) {
      const parsed = ErrorSchema.safeParse(body)
      if (parsed.success) throw new CoreError(parsed.data.error.code, parsed.data.error.message)
      throw new CoreError(`http_${res.status}`, res.statusText || `HTTP ${res.status}`)
    }
    const parsed = schema.safeParse(body)
    if (!parsed.success) throw new CoreError('invalid_response', `${path}: ${parsed.error.message}`)
    return parsed.data
  }

  const json = (method: string, body: unknown): RequestInit => ({
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const id = (route: string, value: string) => routePath(route, { id: value })

  return {
    getStatus: (): Promise<Status> => request(ROUTES.status, StatusSchema),
    getSettings: (): Promise<Settings> => request(ROUTES.settings, SettingsSchema),
    patchSettings: (patch: SettingsPatch): Promise<Settings> =>
      request(ROUTES.settings, SettingsSchema, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      }),
    getImportSettings: () => request(ROUTES.importSettings, ImportSettingsSchema),
    patchImportSettings: (patch: ImportSettingsPatch) => request(ROUTES.importSettings, ImportSettingsSchema, json('PATCH', patch)),

    // Accounts
    listAccounts: () => request(ROUTES.accounts, AccountListSchema),
    getAccount: (accountId: string) => request(id(ROUTES.account, accountId), AccountSummarySchema),
    createAccount: (body: AccountCreate) => request(ROUTES.accounts, AccountSummarySchema, json('POST', body)),
    patchAccount: (accountId: string, patch: AccountPatch) =>
      request(id(ROUTES.account, accountId), AccountSummarySchema, json('PATCH', patch)),
    /** Deletes the account and everything in it; the core has no undo, so the confirmation is explicit. */
    deleteAccount: (accountId: string) =>
      request(id(ROUTES.account, accountId) + toQuery({ confirm: 'true' }), AccountDeletedSchema, { method: 'DELETE' }),
    getAnchors: (accountId: string) => request(id(ROUTES.accountAnchors, accountId), AccountAnchorsSchema),
    setBalance: (accountId: string, body: ManualBalance) =>
      request(id(ROUTES.accountBalance, accountId), ManualBalanceResultSchema, json('POST', body)),
    getForecast: (accountId: string) => request(id(ROUTES.accountForecast, accountId), ForecastResponseSchema),
    getEstimate: (accountId: string) => request(id(ROUTES.accountEstimate, accountId), EstimateResponseSchema),
    /** Every account's monthly estimate together, in the display currency. */
    getCombinedEstimate: () => request(ROUTES.estimate, CombinedEstimateResponseSchema),

    // Transactions
    listTransactions: (params: TransactionParams = {}) =>
      request(ROUTES.transactions + toQuery({ ...params }), TransactionPageSchema),
    /** `{ category: null }` withdraws the user's own category (an undo). */
    patchTransaction: (transactionId: string, patch: TransactionPatch) =>
      request(id(ROUTES.transaction, transactionId), TransactionSchema, json('PATCH', patch)),

    // Imports
    uploadImport: (file: Blob, options: ImportUploadOptions = {}) =>
      request(ROUTES.imports, ImportResultSchema, {
        method: 'POST',
        headers: { [IMPORT_OPTIONS_HEADER]: encodeURIComponent(JSON.stringify(options)) },
        body: file,
      }),
    /** The column check's preview of an edited profile: the same bytes again. Writes nothing. */
    previewImport: (file: Blob, body: CsvPreviewRequest) =>
      request(ROUTES.importPreview, CsvPreviewResultSchema, {
        method: 'POST',
        headers: { [IMPORT_OPTIONS_HEADER]: encodeURIComponent(JSON.stringify(body)) },
        body: file,
      }),
    listImports: (params: Paging = {}) => request(ROUTES.imports + toQuery({ ...params }), ImportRunPageSchema),
    getImport: (runId: string) => request(id(ROUTES.importRun, runId), ImportRunSchema),
    listBankProfiles: (origin?: BankProfileOrigin) =>
      request(ROUTES.bankProfiles + toQuery({ origin }), BankProfileListSchema),

    // Merchants
    listMerchants: (params: MerchantParams = {}) => request(ROUTES.merchants + toQuery({ ...params }), MerchantPageSchema),
    /** One merchant as it is now: what an undo puts back. */
    getMerchant: (merchantId: string) => request(id(ROUTES.merchant, merchantId), MerchantSummarySchema),
    patchMerchant: (merchantId: string, patch: MerchantPatch) =>
      request(id(ROUTES.merchant, merchantId), MerchantSummarySchema, json('PATCH', patch)),
    /** Folds `mergedId` into `merchantId`. */
    mergeMerchant: (merchantId: string, mergedId: string) =>
      request(id(ROUTES.merchantMerge, merchantId), MerchantSummarySchema, json('POST', { mergedId })),
    detachMerchant: (merchantId: string, key: string) =>
      request(id(ROUTES.merchantDetach, merchantId), MerchantDetachedSchema, json('POST', { key })),

    // Recurring series and alerts
    listRecurring: (params: RecurringParams = {}) => request(ROUTES.recurring + toQuery({ ...params }), RecurringListSchema),
    patchRecurring: (seriesId: string, patch: RecurringPatch) =>
      request(id(ROUTES.recurringSeries, seriesId), RecurringSchema, json('PATCH', patch)),
    listAlerts: (params: AlertParams = {}) => request(ROUTES.alerts + toQuery({ ...params }), AlertListSchema),
    patchAlert: (alertId: string, patch: AlertPatch) => request(id(ROUTES.alert, alertId), AlertSchema, json('PATCH', patch)),

    // Watched folder
    getWatch: () => request(ROUTES.watch, WatchStatusSchema),
    retryWatch: () => request(ROUTES.watchRetry, WatchStatusSchema, { method: 'POST' }),
    importWaiting: (waitingId: string, answers: ImportAnswers) =>
      request(id(ROUTES.watchWaitingImport, waitingId), ImportResultSchema, json('POST', answers)),
    /** A waiting file read with an edited profile, for the column check. Nothing is imported or moved. */
    previewWaiting: (waitingId: string, body: CsvPreviewRequest) =>
      request(id(ROUTES.watchWaitingPreview, waitingId), CsvPreviewResultSchema, json('POST', body)),

    /** Keeps an event stream open, reconnecting with exponential backoff. Returns an unsubscribe function. */
    subscribe({ onEvent, onState }: SubscribeOptions): () => void {
      const url = `${base.replace(/^http/, 'ws')}${ROUTES.events}?token=${encodeURIComponent(endpoint.token)}`
      let socket: WebSocket | null = null
      let timer: ReturnType<typeof setTimeout> | undefined
      let delay = minDelay
      let stopped = false

      const connect = () => {
        onState?.('connecting')
        const ws = new Socket(url)
        socket = ws
        ws.onopen = () => {
          delay = minDelay
          onState?.('open')
        }
        ws.onmessage = (msg) => {
          let data: unknown
          try {
            data = JSON.parse(String(msg.data))
          } catch {
            return
          }
          const parsed = EventSchema.safeParse(data)
          if (parsed.success) onEvent(parsed.data)
          else console.warn('aide: ignored malformed core event', parsed.error.message)
        }
        ws.onclose = () => {
          if (stopped || socket !== ws) return
          onState?.('closed')
          timer = setTimeout(connect, delay)
          delay = Math.min(delay * 2, maxDelay)
        }
      }

      connect()
      return () => {
        stopped = true
        clearTimeout(timer)
        const ws = socket
        // Closing mid-handshake makes browsers log an error (React's dev double-mount does this every load).
        if (ws?.readyState === WebSocket.CONNECTING) ws.onopen = () => ws.close()
        else ws?.close()
      }
    },
  }
}
