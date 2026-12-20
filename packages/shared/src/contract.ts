// The contract between the core service and the interface.
// Core validates with these schemas; the interface derives its types from them.
import { z } from 'zod'
import { IsoDateSchema } from './dates.js'
import { IdSchema } from './finance.js'
import { CurrencySchema } from './money.js'
import { RateSourceSchema } from './rates.js'
import { ImportSettingsSchema, ImportSummarySchema, WatchStatusSchema } from './watch.js'

export const API_VERSION = 'v1'
export const API_PREFIX = `/${API_VERSION}`

/** Every HTTP request carries `Authorization: Bearer <token>`. The WebSocket passes it as `?token=`. */
export const AUTH_SCHEME = 'Bearer'

export const LocaleSchema = z.enum(['en', 'fr'])
export type Locale = z.infer<typeof LocaleSchema>

export const ThemeSchema = z.enum(['dark', 'light', 'system'])
export type Theme = z.infer<typeof ThemeSchema>

export const SettingsSchema = z.object({
  locale: LocaleSchema,
  theme: ThemeSchema,
  displayCurrency: CurrencySchema,
  /** Warn when a projected balance drops below this amount, in minor units of displayCurrency. */
  safetyBufferMinor: z.number().int().nonnegative(),
})
export type Settings = z.infer<typeof SettingsSchema>

export const SettingsPatchSchema = SettingsSchema.partial()
export type SettingsPatch = z.infer<typeof SettingsPatchSchema>

export const DEFAULT_SETTINGS: Settings = {
  locale: 'en',
  theme: 'dark',
  displayCurrency: 'EUR',
  safetyBufferMinor: 25_000,
}

export const StatusSchema = z.object({
  name: z.literal('aide-core'),
  version: z.string(),
  apiVersion: z.literal(API_VERSION),
  /** Number of the last database migration applied. */
  schemaVersion: z.number().int().nonnegative(),
  /** "sample" until a real mailbox or account is connected: "live" once an account exists. */
  dataMode: z.enum(['sample', 'live']),
  /** Whether a model provider is configured. */
  agent: z.boolean(),
  startedAt: z.string(),
})
export type Status = z.infer<typeof StatusSchema>

export const ErrorSchema = z.object({
  error: z.object({ code: z.string(), message: z.string() }),
})
export type ApiError = z.infer<typeof ErrorSchema>

/**
 * The error codes the API answers with. Stable: the interface may switch on them. Messages are
 * plain sentences for a log, never file contents or file-system paths.
 */
export const API_ERROR_CODES = {
  /** 400: the body, query or an id does not match the contract. */
  BAD_REQUEST: 400,
  /** 400: a destructive request without its `confirm=true`. */
  CONFIRMATION_REQUIRED: 400,
  /** 401: missing or wrong token. */
  UNAUTHORIZED: 401,
  /** 403: the Host header is not the core's own address. */
  BAD_HOST: 403,
  NOT_FOUND: 404,
  /** 409: the record is in a state the action does not apply to (a resolved alert, a shipped profile). */
  CONFLICT: 409,
  /** 413: the body is over its route's limit. */
  TOO_LARGE: 413,
  INTERNAL: 500,
  // The refusals of PATCH /v1/import-settings, one per reason a folder is refused (FOLDER_ERROR_CODES).
  /** 400: a folder setting is not an absolute path. */
  FOLDER_NOT_ABSOLUTE: 400,
  /** 400: a folder setting is the root of a drive, or a link to one. */
  FOLDER_IS_ROOT: 400,
  /** 400: a folder setting is the user's home folder itself. */
  FOLDER_IS_HOME: 400,
  /** 400: a folder setting is Aide's data folder, or inside or around it. */
  FOLDER_IS_DATA: 400,
  /** 400: the import folder and the second folder are the same folder. */
  FOLDER_SAME: 400,
  /** 400: the second folder is inside the import folder. */
  FOLDER_INSIDE_IMPORT: 400,
  /** 400: the import folder would contain the second folder. */
  FOLDER_CONTAINS_EXTRA: 400,
  /** 400: the path exists and is a file, not a folder. */
  FOLDER_NOT_A_FOLDER: 400,
  /** 400: the second folder does not exist (the import folder is created instead). */
  FOLDER_MISSING: 400,
  /** 400: the import folder does not exist and could not be created. */
  FOLDER_CANNOT_CREATE: 400,
} as const
export type ApiErrorCode = keyof typeof API_ERROR_CODES

/** The refusals of `PATCH /v1/import-settings`, one per reason a folder is refused. */
export const FOLDER_ERROR_CODES = [
  'FOLDER_NOT_ABSOLUTE',
  'FOLDER_IS_ROOT',
  'FOLDER_IS_HOME',
  'FOLDER_IS_DATA',
  'FOLDER_SAME',
  'FOLDER_INSIDE_IMPORT',
  'FOLDER_CONTAINS_EXTRA',
  'FOLDER_NOT_A_FOLDER',
  'FOLDER_MISSING',
  'FOLDER_CANNOT_CREATE',
] as const satisfies readonly ApiErrorCode[]
export type FolderErrorCode = (typeof FOLDER_ERROR_CODES)[number]

const AccountIds = z.array(IdSchema)

/** Messages the core pushes over the WebSocket at `${API_PREFIX}/events`. */
// Money events say what changed, with ids, not the new data: the interface refetches the lists it
// shows. Each is sent once per action, and only when something did change.
export const EventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), status: StatusSchema }),
  /** dataMode changed (the first account was created, or the last one deleted). */
  z.object({ type: z.literal('status.changed'), status: StatusSchema }),
  z.object({ type: z.literal('settings.changed'), settings: SettingsSchema }),
  z.object({ type: z.literal('import-settings.changed'), importSettings: ImportSettingsSchema }),
  /** After every import, uploaded or from a watched folder, whatever its outcome. */
  z.object({ type: z.literal('import.finished'), import: ImportSummarySchema }),
  /** Accounts created, renamed, deleted, or whose balance, dates or counts changed. */
  z.object({ type: z.literal('accounts.changed'), accountIds: AccountIds }),
  /** Transactions added, recategorised or deleted in these accounts. */
  z.object({ type: z.literal('transactions.changed'), accountIds: AccountIds }),
  /** Alerts opened, refreshed, reopened, resolved, dismissed or deleted in these accounts. */
  z.object({ type: z.literal('alerts.changed'), accountIds: AccountIds }),
  /** Recurring series created, updated, ended, ignored or deleted in these accounts. */
  z.object({ type: z.literal('recurring.changed'), accountIds: AccountIds }),
  /** Merchants renamed, recategorised, merged or detached. */
  z.object({ type: z.literal('merchants.changed'), merchantIds: z.array(IdSchema) }),
  /** User bank profiles saved or deleted. */
  z.object({ type: z.literal('bank-profiles.changed'), profileIds: z.array(z.string().min(1)) }),
  /** The watcher's state, folders or waiting files changed. */
  z.object({ type: z.literal('watch.changed'), watch: WatchStatusSchema }),
  /** The local date changed: forecasts moved by a day even where no stored record did. */
  z.object({ type: z.literal('day.changed'), today: IsoDateSchema }),
  /** New exchange rates were stored: combined figures in the display currency changed. */
  z.object({ type: z.literal('rates.changed'), source: RateSourceSchema, date: IsoDateSchema }),
])
export type CoreEvent = z.infer<typeof EventSchema>

/**
 * Routes. Paths with `:name` take a parameter; build them with `routePath`. Every route is under
 * `/v1`, needs the token, and answers errors as ErrorSchema.
 *
 *   GET    /v1/status                         -> Status
 *   GET    /v1/settings                       -> Settings
 *   PATCH  /v1/settings                       (SettingsPatch) -> Settings
 *   GET    /v1/settings/import                -> ImportSettings
 *   PATCH  /v1/settings/import                (ImportSettingsPatch) -> ImportSettings
 *   WS     /v1/events                         -> CoreEvent stream
 *
 *   GET    /v1/accounts                       -> AccountList (with the combined total)
 *   POST   /v1/accounts                       (AccountCreate) -> 201 AccountSummary
 *   GET    /v1/accounts/:id                   -> AccountSummary
 *   PATCH  /v1/accounts/:id                   (AccountPatch) -> AccountSummary
 *   DELETE /v1/accounts/:id?confirm=true      -> AccountDeleted
 *   GET    /v1/accounts/:id/anchors           -> AccountAnchors
 *   POST   /v1/accounts/:id/balance           (ManualBalance) -> ManualBalanceResult
 *   GET    /v1/accounts/:id/forecast          -> ForecastResponse
 *   GET    /v1/accounts/:id/estimate          -> EstimateResponse
 *   GET    /v1/estimate                       -> CombinedEstimateResponse (every account, display currency)
 *
 *   GET    /v1/transactions                   (TransactionQuery) -> TransactionPage
 *   PATCH  /v1/transactions/:id               (TransactionPatch) -> Transaction
 *
 *   POST   /v1/imports                        (file bytes; ImportUploadOptions header) -> ImportResult
 *   POST   /v1/imports/preview                (file bytes; CsvPreviewRequest header) -> CsvPreviewResult (writes nothing)
 *   GET    /v1/imports                        (PagingQuery) -> ImportRunPage
 *   GET    /v1/imports/:id                    -> ImportRun
 *
 *   GET    /v1/bank-profiles                  (BankProfileQuery) -> BankProfileList
 *   GET    /v1/bank-profiles/:id              -> BankProfile
 *   DELETE /v1/bank-profiles/:id              -> 204 (user profiles only)
 *
 *   GET    /v1/merchants                      (MerchantQuery) -> MerchantPage
 *   GET    /v1/merchants/:id                  -> MerchantSummary
 *   PATCH  /v1/merchants/:id                  (MerchantPatch) -> MerchantSummary
 *   POST   /v1/merchants/:id/merge            (MerchantMerge) -> MerchantSummary
 *   POST   /v1/merchants/:id/detach           (MerchantDetach) -> MerchantDetached
 *
 *   GET    /v1/recurring                      (RecurringQuery) -> RecurringList
 *   PATCH  /v1/recurring/:id                  (RecurringPatch) -> Recurring
 *
 *   GET    /v1/alerts                         (AlertQuery) -> AlertList
 *   PATCH  /v1/alerts/:id                     (AlertPatch) -> Alert
 *
 *   GET    /v1/watch                          -> WatchStatus
 *   POST   /v1/watch/retry                    -> WatchStatus
 *   POST   /v1/watch/waiting/:id/import       (ImportAnswers) -> ImportResult
 *   POST   /v1/watch/waiting/:id/preview      (CsvPreviewRequest) -> CsvPreviewResult (writes nothing)
 */
export const ROUTES = {
  status: `${API_PREFIX}/status`,
  settings: `${API_PREFIX}/settings`,
  importSettings: `${API_PREFIX}/settings/import`,
  events: `${API_PREFIX}/events`,
  accounts: `${API_PREFIX}/accounts`,
  account: `${API_PREFIX}/accounts/:id`,
  accountAnchors: `${API_PREFIX}/accounts/:id/anchors`,
  accountBalance: `${API_PREFIX}/accounts/:id/balance`,
  accountForecast: `${API_PREFIX}/accounts/:id/forecast`,
  accountEstimate: `${API_PREFIX}/accounts/:id/estimate`,
  estimate: `${API_PREFIX}/estimate`,
  transactions: `${API_PREFIX}/transactions`,
  transaction: `${API_PREFIX}/transactions/:id`,
  imports: `${API_PREFIX}/imports`,
  importPreview: `${API_PREFIX}/imports/preview`,
  importRun: `${API_PREFIX}/imports/:id`,
  bankProfiles: `${API_PREFIX}/bank-profiles`,
  /** A shipped profile's id holds a slash ("fr/example-bank"): it is passed as is, not encoded. */
  bankProfile: `${API_PREFIX}/bank-profiles/:id`,
  merchants: `${API_PREFIX}/merchants`,
  merchant: `${API_PREFIX}/merchants/:id`,
  merchantMerge: `${API_PREFIX}/merchants/:id/merge`,
  merchantDetach: `${API_PREFIX}/merchants/:id/detach`,
  recurring: `${API_PREFIX}/recurring`,
  recurringSeries: `${API_PREFIX}/recurring/:id`,
  alerts: `${API_PREFIX}/alerts`,
  alert: `${API_PREFIX}/alerts/:id`,
  watch: `${API_PREFIX}/watch`,
  watchRetry: `${API_PREFIX}/watch/retry`,
  watchWaitingImport: `${API_PREFIX}/watch/waiting/:id/import`,
  watchWaitingPreview: `${API_PREFIX}/watch/waiting/:id/preview`,
} as const

/** Fills a route's `:name` parameters: routePath(ROUTES.account, { id }). */
export function routePath(route: string, params: Record<string, string>): string {
  return route.replace(/:([A-Za-z]+)/g, (_, name: string) => {
    const value = params[name]
    if (value === undefined) throw new RangeError(`Missing route parameter ${name}`)
    // A bank profile id keeps its slash; everything else is encoded.
    return name === 'id' && /^[a-z]{2}\/[a-z0-9-]+$/.test(value) ? value : encodeURIComponent(value)
  })
}

/** What the shell tells the page about itself and the core, as plain data. */
export interface AideBridgeInfo {
  apiBase: string // e.g. "http://127.0.0.1:51234"
  token: string
  platform: string
  appVersion: string
}

/**
 * What the Electron preload exposes on `window.aide`. Absent in a plain browser. The methods are
 * the few shell actions a page may ask for; none takes a path, so the page cannot name one.
 */
export interface AideBridge extends AideBridgeInfo {
  /**
   * Opens the import folder the core is set to in the system's file manager. False when it could
   * not be opened (the core does not answer, or the folder is gone).
   */
  openImportFolder?: () => Promise<boolean>
  /**
   * The update state, unvalidated: parse it with UpdateStatusSchema. Only a downloaded and
   * checked update, or one being installed, is ever reported (spec §12.1).
   */
  updateStatus?: () => Promise<unknown>
  /** Calls the listener with each new update state (unvalidated, as above); returns the unsubscribe. */
  onUpdateStatus?: (listener: (status: unknown) => void) => () => void
  /**
   * "Update and restart": the shell stops the core, then runs the downloaded installer. False when
   * no update is ready. Takes no argument: the page cannot choose what is installed.
   */
  installUpdate?: () => Promise<boolean>
}
