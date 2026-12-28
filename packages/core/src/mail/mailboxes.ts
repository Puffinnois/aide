// The mailboxes as the user manages them: added, changed, removed, and the mail settings.
//
// A mailbox is only saved once it was read. `add` and `update` first connect with what was typed
// and open the inbox; only then, in one database transaction with nothing to wait for, are the
// mailbox and its password written, and its sync started. A failure before leaves no trace, one
// in the transaction rolls all of it back, and the sync never sees the one without the other.
//
// This is what holds the SecretStore for the API: a password comes in here and is never given back.
import {
  MAIL_PROVIDERS,
  type CoreEvent,
  type MailboxCreate,
  type MailboxDeleted,
  type MailboxErrorCode,
  type MailboxPatch,
  type MailboxSummary,
  type MailPreset,
  type MailSettings,
  type MailSettingsPatch,
  type MailSignIn,
  type MailSignInStart,
} from '@aide/shared'
import type { Clock } from '../clock.js'
import type { Db } from '../db/open.js'
import { MAIL_PRESETS, MailConnectorError, type ConnectMailbox, type MailServer } from './connector/index.js'
import type { MicrosoftSignIn } from './connector/oauth/index.js'
import type { MailStores } from './stores/index.js'
import type { SecretStore } from './stores/secrets.js'
import type { MailSync } from './sync/index.js'

/** The whole try: the connection, the sign-in and the inbox. */
export const CONNECTION_TEST_MS = 30_000
/** At once, over all addresses. For one address, it is one. */
export const MAX_CONNECTION_TESTS = 3

export interface MailboxesDeps {
  db: Db
  stores: Pick<MailStores, 'mailboxes' | 'settings'>
  secrets: SecretStore
  connect: ConnectMailbox
  outlook: Pick<MicrosoftSignIn, 'signIns' | 'tokens' | 'setApplicationId'>
  sync: Pick<MailSync, 'restart' | 'remove' | 'syncNow'>
  /** Told once a mailbox and its mail are deleted. */
  onRemoved: (mailboxId: string) => void
  clock: Clock
  emit: (event: CoreEvent) => void
  log: (line: string) => void
  testMs?: number
}

export type MailboxRefusal =
  | { ok: false; reason: 'not-found' }
  /** This address is already added. */
  | { ok: false; reason: 'already-added' }
  /** A password for a mailbox signed in with Microsoft, or a server for one that uses a preset. */
  | { ok: false; reason: 'not-allowed' }
  /** This address is being tried already, or too many are. */
  | { ok: false; reason: 'busy' }
  /** The mailbox could not be read with what was given. */
  | { ok: false; reason: 'failed'; code: MailboxErrorCode }

type Result<T> = { ok: true; value: T } | MailboxRefusal

const refuse = <R extends 'not-found' | 'already-added' | 'not-allowed' | 'busy'>(reason: R) => ({ ok: false, reason }) as const
const failed = (code: MailboxErrorCode) => ({ ok: false, reason: 'failed', code }) as const

export class Mailboxes {
  private readonly stopping = new AbortController()
  /** The tries under way, by address. */
  private readonly tries = new Map<string, Promise<unknown>>()

  constructor(private readonly deps: MailboxesDeps) {}

  /** Cuts the tries under way. Nothing is saved from then on. */
  async stop(): Promise<void> {
    this.stopping.abort()
    await Promise.allSettled(this.tries.values())
  }

  list(): MailboxSummary[] {
    return this.deps.stores.mailboxes.list()
  }

  presets(): MailPreset[] {
    return MAIL_PROVIDERS.map((provider) => ({
      provider,
      signInMode: provider === 'outlook' ? 'oauth' : 'password',
      server: provider === 'other' ? null : { ...MAIL_PRESETS[provider] },
    }))
  }

  /** `signal`: whoever asked is gone, so nothing is to be added. */
  async add(input: MailboxCreate, signal?: AbortSignal): Promise<Result<MailboxSummary>> {
    const { clock, db, secrets, stores, sync } = this.deps
    const { mailboxes, settings } = stores
    const { provider, address, password } = input
    const server: MailServer = input.provider === 'other' ? { host: input.host, port: input.port, security: input.security } : MAIL_PRESETS[input.provider]
    if (mailboxes.findByAddress(address) !== undefined) return refuse('already-added')
    const refusal = await this.tryOut({ address, password, server }, signal)
    if (refusal !== undefined) return refusal
    const added = db.transaction(() => {
      // A Microsoft sign-in for the same address may have ended meanwhile.
      if (mailboxes.findByAddress(address) !== undefined) return undefined
      const now = clock.now()
      const mailbox = mailboxes.create({ provider, address, signInMode: 'password', ...server, backfillDays: settings.mail().backfillDays }, now)
      secrets.save(mailbox.id, 'mail-password', password, now)
      return mailbox
    })()
    if (added === undefined) return refuse('already-added')
    sync.restart(added.id)
    return { ok: true, value: added }
  }

  /** A new password ("Enter a new app password"), another server, or how far back to read. */
  async update(id: string, patch: MailboxPatch, signal?: AbortSignal): Promise<Result<MailboxSummary>> {
    const { clock, db, secrets, stores, sync } = this.deps
    const { mailboxes } = stores
    const before = mailboxes.get(id)
    if (before === undefined) return refuse('not-found')
    const { password, ...changes } = patch
    const { host = before.host, port = before.port, security = before.security, backfillDays = before.backfillDays } = changes
    const changesServer = host !== before.host || port !== before.port || security !== before.security
    if (password !== undefined && before.signInMode !== 'password') return refuse('not-allowed')
    if (changesServer && before.provider !== 'other') return refuse('not-allowed')
    if (password !== undefined) {
      const refusal = await this.tryOut({ address: before.address, password, server: { host, port, security } }, signal)
      if (refusal !== undefined) return refusal
    } else if (backfillDays === before.backfillDays) return { ok: true, value: before }

    const saved = db.transaction(() => {
      const current = mailboxes.get(id)
      // Removed while it was tried.
      if (current === undefined) return undefined
      const now = clock.now()
      if (password !== undefined) secrets.save(id, 'mail-password', password, now)
      // The window is read again, and what is already stored is not fetched twice.
      if (changes.backfillDays !== undefined && changes.backfillDays > current.backfillDays) mailboxes.setBackfilled(id, null)
      return mailboxes.update(id, changes, now)
    })()
    if (saved === undefined) return refuse('not-found')
    // A refused credential is only sent again when it is a new one.
    if (password !== undefined || saved.status.state !== 'sign-in-needed') sync.restart(id)
    return { ok: true, value: saved }
  }

  /** Deletes the mailbox with its mail, cursor and secrets. Rules, feedback and imported transactions stay. */
  async remove(id: string): Promise<Result<MailboxDeleted>> {
    const { emit, onRemoved, outlook, stores, sync } = this.deps
    if (stores.mailboxes.get(id) === undefined) return refuse('not-found')
    await sync.remove(id)
    outlook.tokens.forget(id)
    const deleted = stores.mailboxes.delete(id)
    if (deleted === undefined) return refuse('not-found')
    // A sign-in or an update that ended during the wait started it again.
    await sync.remove(id)
    onRemoved(id)
    emit({ type: 'mailbox.status', mailboxId: id, status: null })
    emit({ type: 'mail.changed', mailboxIds: [id] })
    return { ok: true, value: { mailboxId: id, ...deleted } }
  }

  /** "Sync now", "Try now": one mailbox, or every one. */
  syncNow(id?: string): Result<null> {
    const { stores, sync } = this.deps
    if (id !== undefined && stores.mailboxes.get(id) === undefined) return refuse('not-found')
    return sync.syncNow(id) ? { ok: true, value: null } : refuse('not-allowed')
  }

  // The Microsoft sign-in

  /** Rejects with a SignInStartError. */
  startSignIn({ address, mailboxId }: MailSignInStart): Promise<MailSignIn> {
    return this.deps.outlook.signIns.start(mailboxId === undefined ? { address: address ?? '' } : { mailboxId })
  }

  signIn(id: string): MailSignIn | undefined {
    return this.deps.outlook.signIns.get(id)
  }

  cancelSignIn(id: string): MailSignIn | undefined {
    return this.deps.outlook.signIns.cancel(id)
  }

  // Settings

  settings(): MailSettings {
    return this.deps.stores.settings.mail()
  }

  updateSettings({ microsoftClientId, ...rest }: MailSettingsPatch): MailSettings {
    const { clock, outlook, stores, sync } = this.deps
    if (rest.backfillDays !== undefined) stores.settings.updateMail(rest, clock.now())
    // Their connections end, and they say that they need a sign-in.
    if (microsoftClientId !== undefined) for (const id of outlook.setApplicationId(microsoftClientId)) sync.restart(id)
    return this.settings()
  }

  /** Connects and opens the inbox, as the sync will. Undefined when that went well; nothing is kept of it either way. */
  private async tryOut(what: { address: string; password: string; server: MailServer }, asked?: AbortSignal): Promise<MailboxRefusal | undefined> {
    const key = what.address.toLowerCase()
    if (this.tries.has(key) || this.tries.size >= MAX_CONNECTION_TESTS) return refuse('busy')
    const attempt = this.connectOnce(what, asked)
    this.tries.set(key, attempt)
    try {
      return await attempt
    } finally {
      this.tries.delete(key)
    }
  }

  private async connectOnce({ address, password, server }: { address: string; password: string; server: MailServer }, asked?: AbortSignal): Promise<MailboxRefusal | undefined> {
    const { connect, log, testMs = CONNECTION_TEST_MS } = this.deps
    const ends = [this.stopping.signal, ...(asked === undefined ? [] : [asked])]
    const signal = AbortSignal.any([...ends, AbortSignal.timeout(testMs)])
    try {
      const connection = await connect({ server, auth: { kind: 'password', user: address, password }, log, signal })
      try {
        await connection.openInbox({ signal })
      } finally {
        await connection.close()
      }
      return ends.some((s) => s.aborted) ? failed('unreachable') : undefined
    } catch (error) {
      if (error instanceof MailConnectorError) return failed(error.code)
      if (signal.aborted) return failed('unreachable')
      log(`mail: connection test failed (${error instanceof Error ? error.name : 'error'})`)
      return failed('server-error')
    }
  }
}
