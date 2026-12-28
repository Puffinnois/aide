// The tokens of the mailboxes signed in with Microsoft. The refresh token is in the secrets store
// and leaves it only for Microsoft; access tokens stay in this object's memory.
import type { Clock } from '../../../clock.js'
import { CoreError } from '../../../errors.js'
import type { SecretStore } from '../../stores/secrets.js'
import { MailConnectorError } from '../errors.js'
import { MICROSOFT_SCOPES } from './config.js'
import { requestToken, type Grant, type TokenFailure, type TokenFetch } from './token-endpoint.js'

/** A token is replaced this long before it expires, or at half its life if that is later. */
export const REFRESH_AHEAD_MS = 5 * 60_000
const PURPOSE = 'oauth-refresh-token'

export interface AccessTokensDeps {
  fetch: TokenFetch
  endpoint: string
  /** The application id in use. */
  clientId: () => string
  secrets: SecretStore
  clock: Clock
  log: (line: string) => void
}

export interface AccessTokenOptions {
  /** The token the mail server just refused: it is not given again. */
  refused?: string
  /** Ends this caller's wait only: others may be waiting for the same request. */
  signal?: AbortSignal
}

const FAILURES: Record<TokenFailure, () => MailConnectorError> = {
  network: () => new MailConnectorError('unreachable', 'network'),
  timeout: () => new MailConnectorError('unreachable', 'timeout'),
  busy: () => new MailConnectorError('server-error', 'busy'),
  'grant-refused': () => new MailConnectorError('sign-in-expired', 'grant-refused'),
  'client-refused': () => new MailConnectorError('sign-in-expired', 'client-refused'),
  'request-refused': () => new MailConnectorError('server-error', 'command-refused'),
  'bad-answer': () => new MailConnectorError('server-error', 'bad-answer'),
  'too-large': () => new MailConnectorError('server-error', 'bad-answer'),
}

export class AccessTokens {
  // Private to the language, so that printing the object shows no token.
  readonly #deps: AccessTokensDeps
  readonly #current = new Map<string, { token: string; refreshAt: number }>()
  readonly #refreshing = new Map<string, Promise<string>>()
  readonly #stopping = new AbortController()

  constructor(deps: AccessTokensDeps) {
    this.#deps = deps
  }

  /**
   * An access token for the mailbox, refreshed when needed; callers at the same time share one
   * request. Rejects with a MailConnectorError: `sign-in-expired` when only a new sign-in helps,
   * `unreachable` or `server-error` when trying again later may. Or with the signal's reason.
   */
  async get(mailboxId: string, { refused, signal }: AccessTokenOptions = {}): Promise<string> {
    signal?.throwIfAborted()
    const now = Date.parse(this.#deps.clock.now())
    const current = this.#current.get(mailboxId)
    if (current !== undefined && current.token !== refused && now < current.refreshAt) return current.token
    let refresh = this.#refreshing.get(mailboxId)
    if (refresh === undefined) {
      refresh = this.#refresh(mailboxId).finally(() => this.#refreshing.delete(mailboxId))
      this.#refreshing.set(mailboxId, refresh)
    }
    if (signal === undefined) return refresh
    let onAbort = () => {}
    const aborted = new Promise<never>((_, reject) => {
      onAbort = () => reject(signal.reason)
      signal.addEventListener('abort', onAbort, { once: true })
    })
    return Promise.race([refresh, aborted]).finally(() => signal.removeEventListener('abort', onAbort))
  }

  /** Keeps what a sign-in gave. The mailbox must exist. */
  save(mailboxId: string, grant: Grant & { refreshToken: string }): void {
    this.#deps.secrets.save(mailboxId, PURPOSE, grant.refreshToken, this.#deps.clock.now())
    this.#remember(mailboxId, grant)
  }

  /** Forgets a mailbox's tokens, stored and in memory: it needs a new sign-in. */
  forget(mailboxId: string): void {
    this.#current.delete(mailboxId)
    this.#deps.secrets.delete(mailboxId, PURPOSE)
  }

  /** Aborts what is under way. Nothing touches the database after it resolves. */
  async stop(): Promise<void> {
    this.#stopping.abort(new MailConnectorError('unreachable', 'dropped'))
    await Promise.allSettled(this.#refreshing.values())
  }

  #remember(mailboxId: string, grant: Grant): void {
    const life = grant.expiresInSeconds * 1000
    const refreshAt = Date.parse(this.#deps.clock.now()) + life - Math.min(REFRESH_AHEAD_MS, life / 2)
    this.#current.set(mailboxId, { token: grant.accessToken, refreshAt })
  }

  #stored(mailboxId: string): string | undefined {
    try {
      return this.#deps.secrets.read(mailboxId, PURPOSE)
    } catch (error) {
      if (error instanceof CoreError && error.code === 'SECRET_UNREADABLE') return undefined
      throw error
    }
  }

  async #refresh(mailboxId: string): Promise<string> {
    const { fetch, endpoint, clientId, secrets, clock, log } = this.#deps
    const { signal } = this.#stopping
    signal.throwIfAborted()
    const sent = this.#stored(mailboxId)
    if (sent === undefined) throw new MailConnectorError('sign-in-expired', 'no-grant')
    const form = { client_id: clientId(), grant_type: 'refresh_token', refresh_token: sent, scope: MICROSOFT_SCOPES }
    const result = await requestToken(form, { fetch, endpoint, log, signal })
    // Meanwhile the user signed in again, or the tokens were forgotten: this answer is about the past.
    if (this.#stored(mailboxId) !== sent) {
      const newer = this.#current.get(mailboxId)
      if (newer !== undefined) return newer.token
      throw new MailConnectorError('sign-in-expired', 'no-grant')
    }
    if (!result.ok) {
      // Of no more use to anyone. After any other failure it stays, and may work next time.
      if (result.failure === 'grant-refused') this.forget(mailboxId)
      throw FAILURES[result.failure]()
    }
    const { grant } = result
    if (grant.refreshToken !== undefined && grant.refreshToken !== sent) secrets.save(mailboxId, PURPOSE, grant.refreshToken, clock.now())
    this.#remember(mailboxId, grant)
    return grant.accessToken
  }
}
