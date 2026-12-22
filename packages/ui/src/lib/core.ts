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
  ContactListSchema,
  ContactSchema,
  CsvPreviewResultSchema,
  EmailDetailSchema,
  EmailPageSchema,
  EmailSummarySchema,
  ErrorSchema,
  EstimateResponseSchema,
  EventSchema,
  ForecastResponseSchema,
  ImportanceSettingsSchema,
  IMPORT_OPTIONS_HEADER,
  ImportHistoryItemSchema,
  ImportResultSchema,
  ImportRunPageSchema,
  ImportSettingsSchema,
  MailboxDeletedSchema,
  MailboxListSchema,
  MailboxSummarySchema,
  MailOverviewSchema,
  MailPresetListSchema,
  MailSettingsSchema,
  MailSignInSchema,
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
  type ContactPatch,
  type ContactPut,
  type CoreEvent,
  type CsvPreviewRequest,
  type EmailCorrection,
  type EmailStatementImport,
  type ImportanceSettingsPatch,
  type ImportAnswers,
  type ImportSettingsPatch,
  type ImportUploadOptions,
  type MailboxCreate,
  type MailboxPatch,
  type MailSettingsPatch,
  type MailSignInStart,
  type ManualBalance,
  type MerchantPatch,
  type RecurringPatch,
  type RecurringState,
  type Settings,
  type SettingsPatch,
  type Status,
  type TransactionPatch,
  type TriageGroup,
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

/** For the routes that answer 204. */
const Nothing: Parser<void> = {
  safeParse: (data) => (data === undefined ? { success: true, data: undefined } : { success: false, error: { message: 'Expected no content' } }),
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
export interface EmailParams {
  group?: TriageGroup
  status?: 'open' | 'handled'
  mailboxId?: string
  /** Received at this moment or later (MailOverview.filteredSince). */
  since?: string
  limit?: number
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

  /** The caller gave up (a dialog closed, "Cancel"): not a problem to report. */
  const aborted = (init: RequestInit) => new CoreError('aborted', `Given up: ${init.method ?? 'GET'}`)

  async function request<T>(path: string, schema: Parser<T>, init: RequestInit = {}): Promise<T> {
    let res: Response
    try {
      res = await doFetch(base + path, {
        ...init,
        headers: { ...init.headers, authorization: `${AUTH_SCHEME} ${endpoint.token}` },
      })
    } catch (err) {
      if (init.signal?.aborted) throw aborted(init)
      throw new CoreError('unreachable', err instanceof Error ? err.message : String(err))
    }
    const body: unknown = await res.json().catch(() => undefined)
    if (init.signal?.aborted) throw aborted(init)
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
  const attachment = (route: string, emailId: string, index: number) => routePath(route, { id: emailId, index: String(index) })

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
    getImport: (runId: string) => request(id(ROUTES.importRun, runId), ImportHistoryItemSchema),
    /** Deletes what an import added. The email it came from, if any, offers the file again. */
    undoImport: (runId: string) => request(id(ROUTES.importUndo, runId), ImportHistoryItemSchema, { method: 'POST' }),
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

    // Mail
    getMail: () => request(ROUTES.mail, MailOverviewSchema),
    /** "Sync now" for every mailbox. */
    syncMail: () => request(ROUTES.mailSync, Nothing, { method: 'POST' }),
    getMailSettings: () => request(ROUTES.mailSettings, MailSettingsSchema),
    patchMailSettings: (patch: MailSettingsPatch) => request(ROUTES.mailSettings, MailSettingsSchema, json('PATCH', patch)),
    getImportance: () => request(ROUTES.importanceSettings, ImportanceSettingsSchema),
    patchImportance: (patch: ImportanceSettingsPatch) => request(ROUTES.importanceSettings, ImportanceSettingsSchema, json('PATCH', patch)),

    // Mailboxes
    listMailPresets: () => request(ROUTES.mailPresets, MailPresetListSchema),
    listMailboxes: () => request(ROUTES.mailboxes, MailboxListSchema),
    /** Connects first, which can take 30 s. Aborted, it saves nothing. */
    addMailbox: (body: MailboxCreate, signal?: AbortSignal) => request(ROUTES.mailboxes, MailboxSummarySchema, { ...json('POST', body), signal }),
    /** With a password, connects first, as addMailbox does. */
    patchMailbox: (mailboxId: string, patch: MailboxPatch, signal?: AbortSignal) =>
      request(id(ROUTES.mailbox, mailboxId), MailboxSummarySchema, { ...json('PATCH', patch), signal }),
    /** Deletes the mailbox and the mail kept from it; the core has no undo, so the confirmation is explicit. */
    deleteMailbox: (mailboxId: string) =>
      request(id(ROUTES.mailbox, mailboxId) + toQuery({ confirm: 'true' }), MailboxDeletedSchema, { method: 'DELETE' }),
    syncMailbox: (mailboxId: string) => request(id(ROUTES.mailboxSync, mailboxId), Nothing, { method: 'POST' }),
    /** The Microsoft sign-in: start it, open its page in the browser, then ask for its state until it ends. */
    startMailSignIn: (body: MailSignInStart) => request(ROUTES.mailSignIns, MailSignInSchema, json('POST', body)),
    getMailSignIn: (signInId: string) => request(id(ROUTES.mailSignIn, signInId), MailSignInSchema),
    /** Answers with its state, which is not `cancelled` if it had just ended. */
    cancelMailSignIn: (signInId: string) => request(id(ROUTES.mailSignIn, signInId), MailSignInSchema, { method: 'DELETE' }),

    // Emails and their statements
    listEmails: (params: EmailParams & { cursor?: string } = {}) => request(ROUTES.emails + toQuery({ ...params }), EmailPageSchema),
    getEmail: (emailId: string) => request(id(ROUTES.email, emailId), EmailDetailSchema),
    setEmailHandled: (emailId: string, handled: boolean) => request(id(ROUTES.email, emailId), EmailSummarySchema, json('PATCH', { handled })),
    correctEmail: (emailId: string, action: EmailCorrection['action']) =>
      request(id(ROUTES.emailCorrection, emailId), EmailSummarySchema, json('POST', { action })),
    importStatement: (emailId: string, index: number, body: EmailStatementImport = {}) =>
      request(attachment(ROUTES.emailStatementImport, emailId, index), ImportResultSchema, json('POST', body)),
    /** Reads the statement with an edited profile, for the column check. Writes nothing. */
    previewStatement: (emailId: string, index: number, body: CsvPreviewRequest) =>
      request(attachment(ROUTES.emailStatementPreview, emailId, index), CsvPreviewResultSchema, json('POST', body)),
    dismissStatement: (emailId: string, index: number) =>
      request(attachment(ROUTES.emailStatementDismiss, emailId, index), EmailSummarySchema, { method: 'POST' }),

    // Senders and their rules
    /** The contacts with a rule, or every one. */
    listContacts: (all = false) => request(ROUTES.contacts + toQuery({ all: all || undefined }), ContactListSchema),
    putContact: (body: ContactPut) => request(ROUTES.contacts, ContactSchema, json('POST', body)),
    patchContact: (contactId: string, patch: ContactPatch) => request(id(ROUTES.contact, contactId), ContactSchema, json('PATCH', patch)),
    deleteContact: (contactId: string) => request(id(ROUTES.contact, contactId), Nothing, { method: 'DELETE' }),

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
