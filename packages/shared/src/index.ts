// The contract between the core service and the interface.
// Core validates with these schemas; the interface derives its types from them.
import { z } from 'zod'

export const API_VERSION = 'v1'
export const API_PREFIX = `/${API_VERSION}`

/** Every HTTP request carries `Authorization: Bearer <token>`. The WebSocket passes it as `?token=`. */
export const AUTH_SCHEME = 'Bearer'

export const LocaleSchema = z.enum(['en', 'fr'])
export type Locale = z.infer<typeof LocaleSchema>

export const ThemeSchema = z.enum(['dark', 'light', 'system'])
export type Theme = z.infer<typeof ThemeSchema>

/** ISO 4217 code, e.g. "EUR". */
export const CurrencySchema = z.string().regex(/^[A-Z]{3}$/)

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
  /** "sample" until a real mailbox or account is connected. */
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

/** Messages the core pushes over the WebSocket at `${API_PREFIX}/events`. */
export const EventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('hello'), status: StatusSchema }),
  z.object({ type: z.literal('settings.changed'), settings: SettingsSchema }),
])
export type CoreEvent = z.infer<typeof EventSchema>

/**
 * Routes in stage 0:
 *   GET   /v1/status    -> Status
 *   GET   /v1/settings  -> Settings
 *   PATCH /v1/settings  (SettingsPatch) -> Settings
 *   WS    /v1/events    -> CoreEvent stream
 */
export const ROUTES = {
  status: `${API_PREFIX}/status`,
  settings: `${API_PREFIX}/settings`,
  events: `${API_PREFIX}/events`,
} as const

/** What the Electron preload exposes on `window.aide`. Absent in a plain browser. */
export interface AideBridge {
  apiBase: string // e.g. "http://127.0.0.1:51234"
  token: string
  platform: string
  appVersion: string
}
