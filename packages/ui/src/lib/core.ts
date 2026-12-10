// Typed client for the local core service. Every response is checked against
// the shared zod schemas, so a mismatched core fails loudly instead of
// feeding the interface malformed data.
import {
  AUTH_SCHEME,
  ErrorSchema,
  EventSchema,
  ROUTES,
  SettingsSchema,
  StatusSchema,
  type AideBridge,
  type CoreEvent,
  type Settings,
  type SettingsPatch,
  type Status,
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

  return {
    getStatus: (): Promise<Status> => request(ROUTES.status, StatusSchema),
    getSettings: (): Promise<Settings> => request(ROUTES.settings, SettingsSchema),
    patchSettings: (patch: SettingsPatch): Promise<Settings> =>
      request(ROUTES.settings, SettingsSchema, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(patch),
      }),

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
