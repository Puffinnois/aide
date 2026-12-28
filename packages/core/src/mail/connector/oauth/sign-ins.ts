// The sign-ins under way: from the page the browser is to open, to a mailbox that can be read.
import { randomUUID } from 'node:crypto'
import type { MailSignIn, MailSignInError } from '@aide/shared'
import type { Clock } from '../../../clock.js'
import type { Db } from '../../../db/open.js'
import type { MailboxStore } from '../../stores/mailboxes.js'
import type { MailSettingsStore } from '../../stores/settings.js'
import { MailConnectorError } from '../errors.js'
import type { ConnectMailbox } from '../index.js'
import { MAIL_PRESETS, type MailServer } from '../presets.js'
import { authorizeUrl, randomToken } from './authorize.js'
import { MICROSOFT_SCOPES } from './config.js'
import { openCallbackListener, type CallbackAnswer, type CallbackListener } from './listener.js'
import { requestToken, type Grant, type TokenFailure, type TokenFetch } from './token-endpoint.js'
import type { AccessTokens } from './tokens.js'

/** How long the user has to sign in. */
export const SIGN_IN_TIMEOUT_MS = 10 * 60_000
/** Each has a listener. One more cancels the oldest. */
export const MAX_WAITING = 3
/** Finished ones whose outcome can still be asked for. */
const MAX_FINISHED = 20

/** Why a sign-in did not start. Once started, it ends as a state of MailSignIn instead. */
export type SignInStartErrorCode = 'application-id-missing' | 'unknown-mailbox' | 'already-added' | 'no-listener' | 'stopped'

export class SignInStartError extends Error {
  override readonly name = 'SignInStartError'
  constructor(readonly code: SignInStartErrorCode) {
    super(`The Microsoft sign-in did not start: ${code}`)
  }
}

/** A new mailbox by its address, or one already added by its id. */
export type SignInTarget = { address: string } | { mailboxId: string }

export interface SignInsDeps {
  db: Db
  mailboxes: MailboxStore
  settings: MailSettingsStore
  tokens: AccessTokens
  connect: ConnectMailbox
  fetch: TokenFetch
  endpoints: { authorize: string; token: string }
  /** Undefined when there is none to sign in with. */
  clientId: () => string | undefined
  clock: Clock
  log: (line: string) => void
  /** The mailbox is saved, with its tokens, as `syncing`: its sync can start. */
  onSignedIn?: (mailboxId: string, added: boolean) => void
}

interface Session {
  status: MailSignIn
  readonly address: string
  readonly mailboxId: string | undefined
  readonly listener: CallbackListener
  readonly abort: AbortController
  readonly timer: NodeJS.Timeout
  /** The work after the browser came back. */
  work: Promise<void>
}

/** Ends a sign-in with a code of the contract. */
class SignInFailure extends Error {
  constructor(readonly code: MailSignInError) {
    super(code)
  }
}

const TOKEN_FAILURES: Record<TokenFailure, MailSignInError> = {
  network: 'unreachable',
  timeout: 'unreachable',
  busy: 'server-error',
  'grant-refused': 'refused',
  'client-refused': 'refused',
  'request-refused': 'refused',
  'bad-answer': 'refused',
  'too-large': 'refused',
}

/** Microsoft's own error codes, on the way back from its page. */
const callbackFailure = (error: string): MailSignInError =>
  error === 'access_denied' ? 'cancelled' : error === 'temporarily_unavailable' || error === 'server_error' ? 'server-error' : 'refused'

function failureCode(error: unknown): MailSignInError {
  if (error instanceof SignInFailure) return error.code
  if (!(error instanceof MailConnectorError)) return 'server-error'
  // The token is seconds old: what the server refuses is that it is used for this address.
  return error.reason === 'token-refused' ? 'other-account' : error.code
}

export class MicrosoftSignIns {
  readonly #deps: SignInsDeps
  /** In the order they started. */
  readonly #sessions = new Map<string, Session>()
  #stopped = false

  constructor(deps: SignInsDeps) {
    this.#deps = deps
  }

  /**
   * Opens a listener and gives the page to open. Rejects with a SignInStartError. Starting again
   * for the same mailbox replaces the sign-in that was waiting.
   */
  async start(target: SignInTarget): Promise<MailSignIn & { state: 'waiting' }> {
    const { clock, endpoints, log } = this.#deps
    const { address, mailboxId } = this.#resolve(target)
    this.#clientId()
    const state = randomToken()
    const verifier = randomToken()
    const listener = await openCallbackListener(state).catch(() => {
      throw new SignInStartError('no-listener')
    })
    try {
      if (this.#stopped) throw new SignInStartError('stopped')
      // Read after the wait, so that a change of id in between counts.
      const clientId = this.#clientId()
      const { redirectUri } = listener
      this.#makeRoom(address)
      const id = randomUUID()
      const status: MailSignIn & { state: 'waiting' } = {
        id,
        state: 'waiting',
        authorizeUrl: authorizeUrl({ endpoint: endpoints.authorize, clientId, redirectUri, state, verifier, loginHint: address }),
        expiresAt: new Date(Date.parse(clock.now()) + SIGN_IN_TIMEOUT_MS).toISOString(),
      }
      const session: Session = {
        status,
        address,
        mailboxId,
        listener,
        abort: new AbortController(),
        timer: setTimeout(() => this.#end(session, { id, state: 'failed', error: 'timed-out' }), SIGN_IN_TIMEOUT_MS),
        work: Promise.resolve(),
      }
      this.#sessions.set(id, session)
      void listener.answer.then((answer) => {
        if (session.status.state === 'waiting') session.work = this.#finish(session, answer, { clientId, redirectUri, verifier })
      })
      log('microsoft sign-in: started')
      return status
    } catch (error) {
      listener.close()
      throw error
    }
  }

  /** Undefined for one that never was, or that ended long ago. While it waits, its page can be opened again. */
  get(id: string): MailSignIn | undefined {
    return this.#sessions.get(id)?.status
  }

  /** Ends one that is waiting, up to the moment its mailbox is saved. Gives what became of it. */
  cancel(id: string): MailSignIn | undefined {
    const session = this.#sessions.get(id)
    if (session !== undefined) this.#cancel(session)
    return session?.status
  }

  cancelAll(): void {
    for (const session of this.#waiting()) this.#cancel(session)
  }

  /** Cancels everything. Nothing touches the database after it resolves. */
  async stop(): Promise<void> {
    this.#stopped = true
    this.cancelAll()
    await Promise.all([...this.#sessions.values()].map((s) => s.work))
  }

  #resolve(target: SignInTarget): { address: string; mailboxId: string | undefined } {
    if (this.#stopped) throw new SignInStartError('stopped')
    const { mailboxes } = this.#deps
    if ('mailboxId' in target) {
      const mailbox = mailboxes.get(target.mailboxId)
      if (mailbox?.signInMode !== 'oauth') throw new SignInStartError('unknown-mailbox')
      return { address: mailbox.address, mailboxId: mailbox.id }
    }
    if (mailboxes.findByAddress(target.address) !== undefined) throw new SignInStartError('already-added')
    return { address: target.address, mailboxId: undefined }
  }

  #clientId(): string {
    const id = this.#deps.clientId()
    if (id === undefined) throw new SignInStartError('application-id-missing')
    return id
  }

  #waiting(): Session[] {
    return [...this.#sessions.values()].filter((s) => s.status.state === 'waiting')
  }

  #makeRoom(address: string): void {
    for (const session of this.#waiting()) if (session.address.toLowerCase() === address.toLowerCase()) this.#cancel(session)
    for (const session of this.#waiting().slice(0, -(MAX_WAITING - 1))) this.#cancel(session)
    const finished = [...this.#sessions].filter(([, s]) => s.status.state !== 'waiting')
    for (const [id] of finished.slice(0, -MAX_FINISHED)) this.#sessions.delete(id)
  }

  #cancel(session: Session): void {
    this.#end(session, { id: session.status.id, state: 'failed', error: 'cancelled' })
  }

  /** The first end counts. */
  #end(session: Session, status: MailSignIn): void {
    if (session.status.state !== 'waiting') return
    session.status = status
    clearTimeout(session.timer)
    session.listener.close()
    session.abort.abort()
    this.#deps.log(`microsoft sign-in: ${status.state === 'failed' ? `ended (${status.error})` : status.state}`)
  }

  async #finish(session: Session, answer: CallbackAnswer, asked: { clientId: string; redirectUri: string; verifier: string }): Promise<void> {
    // The user did their part. What follows has limits of its own.
    clearTimeout(session.timer)
    const { id } = session.status
    try {
      const grant = await this.#exchange(session, answer, asked)
      const server = await this.#tryOut(session, grant.accessToken)
      // From here to the end nothing waits, so nothing can cancel it half-way.
      const saved = this.#save(session, server, grant)
      this.#end(session, { id, state: 'done', mailboxId: saved.mailboxId })
      this.#deps.onSignedIn?.(saved.mailboxId, saved.added)
    } catch (error) {
      if (session.status.state === 'done') this.#deps.log('microsoft sign-in: saved, but its sync did not start')
      this.#end(session, { id, state: 'failed', error: failureCode(error) })
    }
  }

  async #exchange(
    session: Session,
    answer: CallbackAnswer,
    asked: { clientId: string; redirectUri: string; verifier: string },
  ): Promise<Grant & { refreshToken: string }> {
    if ('error' in answer) throw new SignInFailure(callbackFailure(answer.error))
    const { fetch, endpoints, log } = this.#deps
    const form = {
      client_id: asked.clientId,
      grant_type: 'authorization_code',
      code: answer.code,
      redirect_uri: asked.redirectUri,
      code_verifier: asked.verifier,
      scope: MICROSOFT_SCOPES,
    }
    const result = await requestToken(form, { fetch, endpoint: endpoints.token, log, signal: session.abort.signal })
    if (!result.ok) throw new SignInFailure(TOKEN_FAILURES[result.failure])
    const { refreshToken } = result.grant
    // Without one the mailbox would ask for a sign-in every hour.
    if (refreshToken === undefined) throw new SignInFailure('refused')
    return { ...result.grant, refreshToken }
  }

  /** Opens the inbox once: a mailbox that cannot be read is not added. */
  async #tryOut({ address, mailboxId, abort: { signal } }: Session, accessToken: string): Promise<MailServer> {
    const { connect, log, mailboxes } = this.#deps
    const known = mailboxId === undefined ? undefined : mailboxes.get(mailboxId)
    const server = known === undefined ? MAIL_PRESETS.outlook : { host: known.host, port: known.port, security: known.security }
    const connection = await connect({ server, auth: { kind: 'xoauth2', user: address, accessToken }, log, signal })
    try {
      await connection.openInbox({ signal })
    } finally {
      await connection.close()
    }
    signal.throwIfAborted()
    return server
  }

  #save({ address, mailboxId }: Session, server: MailServer, grant: Grant & { refreshToken: string }): { mailboxId: string; added: boolean } {
    const { clock, db, mailboxes, settings, tokens } = this.#deps
    return db.transaction(() => {
      if (mailboxId === undefined) {
        if (mailboxes.findByAddress(address) !== undefined) throw new SignInFailure('already-added')
        const { backfillDays } = settings.mail()
        const { id } = mailboxes.create({ provider: 'outlook', address, signInMode: 'oauth', ...server, backfillDays }, clock.now())
        tokens.save(id, grant)
        return { mailboxId: id, added: true }
      }
      const mailbox = mailboxes.get(mailboxId)
      // Removed while the user was signing in.
      if (mailbox === undefined) throw new SignInFailure('cancelled')
      tokens.save(mailboxId, grant)
      mailboxes.setStatus(mailboxId, { state: 'syncing', lastSyncedAt: mailbox.status.lastSyncedAt, progress: null })
      return { mailboxId, added: false }
    })()
  }
}
