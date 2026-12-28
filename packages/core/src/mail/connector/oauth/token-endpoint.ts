// The requests to Microsoft's token endpoint: with the mail server's connection, the only thing
// the mail code sends to the network. A form is posted, a small JSON document comes back. Neither
// is ever logged or put in an error: both hold tokens.
import { z } from 'zod'
import { readLimited } from '../../../read-limited.js'

/** The part of `fetch` used here, so a test can pass a plain function. */
export type TokenFetch = (
  url: string,
  init: { method: 'POST'; body: string; headers: Record<string, string>; signal: AbortSignal; redirect: 'error' },
) => Promise<Response>

export const TOKEN_TIMEOUT_MS = 30_000
/** A real answer is a few KB. */
export const MAX_TOKEN_ANSWER_BYTES = 64 * 1024

/** Tokens are opaque, but they go in a header or a protocol line: visible ASCII, of a size the secrets store takes. */
const Token = z.string().max(16 * 1024).regex(/^[\x21-\x7e]+$/)
/** Fields not listed are ignored, as the protocol wants. */
const GrantSchema = z.object({
  token_type: z.string().regex(/^bearer$/i),
  access_token: Token,
  expires_in: z.number().int().positive(),
  /** Absent from a refresh: the one in use stays good. */
  refresh_token: Token.optional(),
})
const RefusalSchema = z.object({ error: z.string() })

export interface Grant {
  accessToken: string
  expiresInSeconds: number
  refreshToken: string | undefined
}

export type TokenFailure =
  | 'network'
  | 'timeout'
  /** Microsoft is down or wants less traffic: worth another try. */
  | 'busy'
  /** The code or the refresh token is no longer good, or the user must sign in again. */
  | 'grant-refused'
  | 'client-refused'
  | 'request-refused'
  | 'bad-answer'
  | 'too-large'

export type TokenResult = { ok: true; grant: Grant } | { ok: false; failure: TokenFailure }

const REFUSALS = new Map<string, TokenFailure>([
  ['invalid_grant', 'grant-refused'],
  ['interaction_required', 'grant-refused'],
  ['consent_required', 'grant-refused'],
  ['login_required', 'grant-refused'],
  ['invalid_client', 'client-refused'],
  ['unauthorized_client', 'client-refused'],
  ['temporarily_unavailable', 'busy'],
  ['server_error', 'busy'],
])

export interface TokenRequestOptions {
  fetch: TokenFetch
  endpoint: string
  log: (line: string) => void
  signal?: AbortSignal
  timeoutMs?: number
}

/** One request, never repeated. Rejects only with the signal's reason, when the caller aborts. */
export async function requestToken(form: Record<string, string>, options: TokenRequestOptions): Promise<TokenResult> {
  const result = await send(form, options)
  options.signal?.throwIfAborted()
  options.log(`microsoft sign-in: token request ${result.ok ? 'answered' : `failed (${result.failure})`}`)
  return result
}

async function send(form: Record<string, string>, { fetch, endpoint, signal, timeoutMs = TOKEN_TIMEOUT_MS }: TokenRequestOptions): Promise<TokenResult> {
  const failed = (failure: TokenFailure): TokenResult => ({ ok: false, failure })
  const controller = new AbortController()
  const stop = () => controller.abort()
  const timer = setTimeout(stop, timeoutMs)
  signal?.addEventListener('abort', stop, { once: true })
  if (signal?.aborted) stop()
  const lost = () => failed(controller.signal.aborted ? 'timeout' : 'network')
  try {
    let res: Response
    try {
      res = await fetch(endpoint, {
        method: 'POST',
        body: new URLSearchParams(form).toString(),
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        signal: controller.signal,
        // A redirect would hand the code or the token to an address nobody approved.
        redirect: 'error',
      })
    } catch {
      return lost()
    }
    const text = await readLimited(res, MAX_TOKEN_ANSWER_BYTES)
    if (text === undefined) return lost()
    if (res.status === 429 || res.status >= 500) return failed('busy')
    if (text === 'too-large') return failed('too-large')
    let body: unknown
    try {
      body = JSON.parse(text)
    } catch {
      return failed('bad-answer')
    }
    if (!res.ok) {
      const refusal = RefusalSchema.safeParse(body)
      return failed(refusal.success ? (REFUSALS.get(refusal.data.error) ?? 'request-refused') : 'bad-answer')
    }
    const grant = GrantSchema.safeParse(body)
    if (!grant.success) return failed('bad-answer')
    const { access_token, expires_in, refresh_token } = grant.data
    return { ok: true, grant: { accessToken: access_token, expiresInSeconds: expires_in, refreshToken: refresh_token } }
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', stop)
  }
}
