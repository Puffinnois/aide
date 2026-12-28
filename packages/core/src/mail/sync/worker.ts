// The sync of one mailbox (spec §8.2): one connection, one thing at a time.
//
// The states it goes through, as the interface sees them:
//   syncing         from the first successful connection until everything is read (`progress` while
//                   the window is being read), and at once when the user asked for something.
//   up-to-date      then IDLE; on a change, and every `pollMs`, the server is asked what is new and
//                   what left. New mail is fetched without going through `syncing` again.
//   cannot-connect  retried with a growing delay (retry.ts says which failure leads where).
//   sign-in-needed  waits for the user.
//
// What is read. The window starts `backfillDays` before the mailbox was added and never moves:
// a message in the inbox received since then is Aide's to have, so mail does not age out of it.
//   1. The cursor's `lastUid` is set to the newest message there is on the first connection.
//   2. Everything above `lastUid` is fetched, oldest first; each batch moves the cursor in its own
//      transaction. This happens at any time, whatever the message's date.
//   3. Until `backfilledAt` is set, the window below `lastUid` is read newest first. No cursor
//      says how far: what is stored does. A restart lists the window again and fetches what is
//      not stored, so a cut at any point leaves neither a hole nor a duplicate.
//
// Another UID validity: every UID is worth nothing, and the window is read again as in 3. A
// message already stored is recognised by its headers and only takes its new UID; what is not
// found again has left the inbox. An email older than the window (moved into the inbox after the
// mailbox was added) cannot be looked for: it stays as it is.
//
// A message that left the inbox is marked gone. IMAP does not say which one it was, so the
// stored UIDs are checked when IDLE reports a removal, at each connection and at each poll.
import type { CoreEvent, MailboxStatus, MailboxSummary } from '@aide/shared'
import { addDays } from '@aide/shared'
import Database from 'better-sqlite3-multiple-ciphers'
import { ZodError } from 'zod'
import type { Clock } from '../../clock.js'
import type { Db } from '../../db/open.js'
import { MailConnectorError, type ConnectOptions, type MailConnection } from '../connector/index.js'
import type { MailboxCursor, MailStores } from '../stores/index.js'
import { BatchFetcher, byTextSize, readEmail, readHeaders, type ReadEmail } from './fetch.js'
import { isRefusedCredential, planRetry, type MailSyncTuning } from './retry.js'
import type { Timers } from './timers.js'

const DAY_MS = 24 * 60 * 60_000

/** Signs in to a stored mailbox, by its own sign-in mode. */
export type ConnectToMailbox = (mailbox: MailboxSummary, options: Omit<ConnectOptions, 'auth'>) => Promise<MailConnection>

export interface WorkerDeps {
  db: Db
  stores: Pick<MailStores, 'emails' | 'mailboxes'>
  connect: ConnectToMailbox
  clock: Clock
  timers: Timers
  /** From 0 to 1, for the spread of the retries. */
  random: () => number
  tuning: MailSyncTuning
  emit: (event: CoreEvent) => void
  /**
   * Triage. Called with the emails just stored, still unsorted, inside the transaction that stores
   * them: no list ever shows them unsorted first, and a stop cannot leave them so. It must be
   * synchronous and only use the database. If it throws, what it did is undone, the emails stay
   * unsorted and the sync goes on. Not called for an email that was only recognised.
   */
  onStored?: (emailIds: readonly string[], mailboxId: string) => void
  log: (line: string) => void
}

export interface LentConnection {
  connection: MailConnection
  /** A UID stored under another one means nothing on this connection. */
  uidValidity: number
  /** Aborted when the sync stops: pass it on to every call. */
  signal: AbortSignal
}

interface Job {
  run: (lent: LentConnection) => Promise<void>
  reject: (error: unknown) => void
}

interface Session {
  connection: MailConnection
  uidValidity: number
  /** The start of the window, an instant. */
  windowStart: string
}

interface StoreOptions {
  /** Look for each message among the emails that have the UIDs of another UID validity. */
  rematch?: boolean
  /** Leave out what the server received before this. */
  since?: string
  /** Runs in the transaction that stores the batch. */
  commit: () => void
}

const chunks = <T>(list: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))

const notConnected = (code: MailConnectorError['code']) => new MailConnectorError(code, 'not-connected')

/** Whether an error of the store is about the one message, not about the database. */
const isMessageFault = (error: unknown): boolean =>
  error instanceof Database.SqliteError
    ? error.code.startsWith('SQLITE_CONSTRAINT') && error.code !== 'SQLITE_CONSTRAINT_FOREIGNKEY'
    : error instanceof ZodError || error instanceof RangeError || error instanceof TypeError

/** Fixed words only: a message can quote what it was about. */
const nameOf = (error: unknown): string =>
  error instanceof Database.SqliteError ? error.code : error instanceof Error ? error.name : 'error'

export class MailboxWorker {
  private readonly stopping = new AbortController()
  private readonly signal = this.stopping.signal
  private readonly fetcher = new BatchFetcher()
  private readonly jobs: Job[] = []
  private readonly ended: Promise<void>
  private connection: MailConnection | undefined
  /** Why there is no connection and none is being made. */
  private blocked: MailConnectorError['code'] | undefined
  private lastSyncedAt: string | null = null
  private wasUpToDate = false
  private checkAsked = false
  private pollDue = false
  /** Ends the wait under way, if any: of IDLE, or before a retry. */
  private wake = () => {}

  /** `after`: what must end first. `asked`: the user did something about this mailbox, so a refused credential is tried. */
  constructor(
    private readonly deps: WorkerDeps,
    private readonly id: string,
    after: Promise<void>,
    asked: boolean,
  ) {
    this.ended = after
      .then(() => this.run(asked))
      .catch((error: unknown) => this.log(`sync ended by a fault (${nameOf(error)})`))
      .then(() => {
        this.blocked = 'unreachable'
        this.refuseJobs('unreachable')
      })
  }

  checkNow(): void {
    this.checkAsked = true
    this.wake()
  }

  lend<T>(borrow: (lent: LentConnection) => Promise<T>): Promise<T> {
    if (this.signal.aborted) return Promise.reject(notConnected('unreachable'))
    if (this.blocked !== undefined) return Promise.reject(notConnected(this.blocked))
    return new Promise<T>((resolve, reject) => {
      this.jobs.push({ run: async (lent) => resolve(await borrow(lent)), reject })
      this.wake()
    })
  }

  async stop(): Promise<void> {
    this.stopping.abort(notConnected('unreachable'))
    this.wake()
    // Cuts what is under way, IDLE included; a goodbye only when nothing is.
    void this.connection?.close()
    this.refuseJobs('unreachable')
    await this.ended
  }

  private log(line: string): void {
    this.deps.log(`mail ${this.id}: ${line}`)
  }

  // From one connection to the next

  private async run(asked: boolean): Promise<void> {
    if (this.signal.aborted) return
    const stored = this.deps.stores.mailboxes.get(this.id)
    if (stored === undefined) return
    this.lastSyncedAt = stored.status.lastSyncedAt
    if (asked) this.reportOutside({ state: 'syncing', lastSyncedAt: this.lastSyncedAt, progress: null })
    else if (stored.status.state === 'sign-in-needed' && isRefusedCredential(stored.status.error)) {
      await this.pause(stored.status.error, null)
    }

    let failures = 0
    while (!this.signal.aborted) {
      const began = Date.parse(this.deps.clock.now())
      let failure: MailConnectorError
      try {
        const mailbox = this.deps.stores.mailboxes.get(this.id)
        if (mailbox === undefined) return
        failure = await this.session(mailbox)
      } catch (error) {
        if (this.signal.aborted) return
        if (!(error instanceof MailConnectorError)) this.log(`sync failed (${nameOf(error)})`)
        failure = error instanceof MailConnectorError ? error : new MailConnectorError('server-error', 'unexpected')
      }
      if (this.wasUpToDate && Date.parse(this.deps.clock.now()) - began >= this.deps.tuning.steadyMs) failures = 0
      failures++
      const { state, delayMs } = planRetry(failure.code, failures, this.deps.random, this.deps.tuning)
      const retryAt = delayMs === null ? null : new Date(Date.parse(this.deps.clock.now()) + delayMs).toISOString()
      this.log(`${state} (${failure.code}, ${failure.reason}), ${delayMs === null ? 'no retry' : `retry in ${Math.round(delayMs / 1000)} s`}`)
      const { code: error } = failure
      const { lastSyncedAt } = this
      this.reportOutside(state === 'cannot-connect' ? { state, lastSyncedAt, error, retryAt } : { state, lastSyncedAt, error })
      await this.pause(error, delayMs)
    }
  }

  /** Waits for the delay (null: for ever), or for the user to ask. */
  private async pause(code: MailConnectorError['code'], delayMs: number | null): Promise<void> {
    this.blocked = code
    this.refuseJobs(code)
    // One asked for during the session that just failed is not a reason to try at once.
    this.checkAsked = false
    await new Promise<void>((resolve) => {
      this.wake = resolve
      if (delayMs === null) return
      const cancel = this.deps.timers.set(delayMs, resolve)
      this.wake = () => {
        cancel()
        resolve()
      }
    })
    this.wake = () => {}
    this.blocked = undefined
    if (this.checkAsked && !this.signal.aborted) this.reportOutside({ state: 'syncing', lastSyncedAt: this.lastSyncedAt, progress: null })
  }

  /** Never returns: it lasts as long as the connection, and rejects with why that ended. */
  private async session(mailbox: MailboxSummary): Promise<never> {
    const { host, port, security, createdAt, backfillDays } = mailbox
    this.wasUpToDate = false
    this.checkAsked = false
    this.pollDue = false
    // Nothing is waiting: what is asked from here on is seen by `follow`.
    const connection = await this.deps.connect(mailbox, {
      server: { host, port, security },
      log: (line) => this.log(line.replace(/^mail: /, '')),
      signal: this.signal,
    })
    this.connection = connection
    try {
      const { uidValidity, uidNext } = await connection.openInbox({ signal: this.signal })
      const windowStart = new Date(Date.parse(createdAt) - backfillDays * DAY_MS).toISOString()
      const session: Session = { connection, uidValidity, windowStart }
      this.report({ state: 'syncing', lastSyncedAt: this.lastSyncedAt, progress: null })
      await this.placeCursor(session, uidNext)
      await this.catchUp(session)
      if (this.deps.stores.mailboxes.backfilledAt(this.id) === null) {
        await this.readWindow(session)
        // What arrived meanwhile.
        await this.catchUp(session)
      }
      await this.checkGone(session)
      this.upToDate()
      return await this.follow(session)
    } finally {
      this.connection = undefined
      await connection.close()
    }
  }

  /** The steady state: IDLE, and a check when something changed, was asked, or is due. */
  private async follow(session: Session): Promise<never> {
    const { timers, tuning } = this.deps
    const { connection } = session
    let cancelPoll = () => {}
    const armPoll = () => {
      cancelPoll()
      cancelPoll = timers.set(tuning.pollMs, () => {
        this.pollDue = true
        this.wake()
      })
    }
    armPoll()
    try {
      for (;;) {
        this.signal.throwIfAborted()
        await this.runJobs(session)
        if (this.checkAsked || this.pollDue) {
          this.checkAsked = false
          this.pollDue = false
          armPoll()
          await this.catchUp(session)
          await this.checkGone(session)
          this.upToDate()
          continue
        }
        // Lent for while `runJobs` was ending: nothing would wake IDLE for it.
        if (this.jobs.length > 0) continue
        const end = new AbortController()
        this.wake = () => end.abort()
        const cancelIdle = timers.set(tuning.idleMs, this.wake)
        // The connector's own limit, in real time, is only there in case the timer above fails.
        const result = await connection.idle({ signal: end.signal, timeoutMs: tuning.idleMs + 60_000 }).finally(() => {
          cancelIdle()
          this.wake = () => {}
        })
        if (result.reason !== 'changed') continue
        if (result.arrived) await this.catchUp(session)
        if (result.expunged > 0) await this.checkGone(session)
        this.upToDate()
      }
    } finally {
      cancelPoll()
    }
  }

  // Lending the connection

  private async runJobs({ connection, uidValidity }: Session): Promise<void> {
    for (let job = this.jobs.shift(); job !== undefined; job = this.jobs.shift()) {
      try {
        await job.run({ connection, uidValidity, signal: this.signal })
      } catch (error) {
        job.reject(error)
        if (connection.closed) throw error instanceof MailConnectorError ? error : new MailConnectorError('unreachable', 'dropped')
      }
      this.signal.throwIfAborted()
    }
  }

  private refuseJobs(code: MailConnectorError['code']): void {
    for (const job of this.jobs.splice(0)) job.reject(notConnected(code))
  }

  // Reading

  private async placeCursor({ connection, uidValidity }: Session, uidNext: number | null): Promise<void> {
    const { mailboxes } = this.deps.stores
    const before = mailboxes.cursor(this.id)
    if (before?.uidValidity === uidValidity) return
    const lastUid = uidNext === null ? ((await connection.listUids({}, { signal: this.signal })).at(-1) ?? 0) : uidNext - 1
    this.write(() => {
      mailboxes.setCursor(this.id, { uidValidity, lastUid })
      mailboxes.setBackfilled(this.id, null)
    })
    if (before !== undefined) this.log('the server renumbered the inbox: reading it again')
  }

  /** Everything above the cursor, oldest first. */
  private async catchUp(session: Session): Promise<void> {
    const { emails, mailboxes } = this.deps.stores
    const { connection, uidValidity } = session
    const { lastUid } = mailboxes.cursor(this.id) as MailboxCursor
    const uids = await connection.listUids({ above: lastUid }, { signal: this.signal })
    if (uids.length === 0) return
    const known = new Set(emails.uids(this.id, uidValidity))
    for (const batch of chunks(uids, this.deps.tuning.batchSize)) {
      const cursor = { uidValidity, lastUid: batch.at(-1) as number }
      const wanted = batch.filter((uid) => !known.has(uid))
      await this.store(session, wanted, { commit: () => mailboxes.setCursor(this.id, cursor) })
    }
  }

  /** The window below the cursor, newest first: see the top of this file. */
  private async readWindow(session: Session): Promise<void> {
    const { emails, mailboxes } = this.deps.stores
    const { connection, uidValidity, windowStart } = session
    const { lastUid } = mailboxes.cursor(this.id) as MailboxCursor
    // The server compares days in its own time zone: a day more, and `since` below for the edge.
    const since = addDays(windowStart.slice(0, 10), -1)
    const listed = (await connection.listUids({ since }, { signal: this.signal })).filter((uid) => uid <= lastUid)
    const known = new Set(emails.uids(this.id, uidValidity))
    const missing = listed.filter((uid) => !known.has(uid)).reverse()
    const rematch = emails.hasUnmatched(this.id, uidValidity)
    // An email marked gone under these same UIDs, as when a server goes back to an old UID validity.
    let changed = this.write(() => emails.markPresent(this.id, uidValidity, listed)) > 0

    const progress = { done: listed.length - missing.length, total: listed.length }
    const status = (): MailboxStatus => ({ state: 'syncing', lastSyncedAt: this.lastSyncedAt, progress: { ...progress } })
    this.report(status())
    for (const batch of chunks(missing, this.deps.tuning.batchSize)) {
      const { matched } = await this.store(session, batch, {
        rematch,
        since: windowStart,
        commit: () => {
          progress.done += batch.length
          mailboxes.setStatus(this.id, status())
        },
      })
      changed ||= matched > 0
      this.announce(status())
    }
    const gone = this.write(() => {
      const now = this.deps.clock.now()
      mailboxes.setBackfilled(this.id, now)
      return emails.markUnmatchedGone(this.id, uidValidity, windowStart, now)
    })
    this.log(`first read done: ${progress.total} listed, ${gone} gone`)
    if (changed || gone > 0) this.deps.emit({ type: 'mail.changed', mailboxIds: [this.id] })
  }

  /** Fetches, parses and stores a batch. Neither a message the server refuses nor one the store refuses stops it. */
  private async store(session: Session, uids: readonly number[], options: StoreOptions): Promise<{ matched: number }> {
    await this.runJobs(session)
    const { clock, db, emit, onStored } = this.deps
    const { emails } = this.deps.stores
    const { connection, uidValidity } = session
    const { signal } = this
    const fetched = uids.length === 0 ? { heads: [], refused: 0 } : await this.fetcher.heads(connection, uids, signal)
    let { heads } = fetched

    let matched = 0
    if (options.rematch === true && heads.length > 0) {
      const messages = await Promise.all(heads.map((head) => readHeaders(head, clock.now())))
      const found = this.write(() => new Set(messages.filter((m) => this.takesNewUid(m, uidValidity)).map((m) => m.uid)))
      matched = found.size
      heads = heads.filter((h) => !found.has(h.uid))
    }
    const { since } = options
    if (since !== undefined) heads = heads.filter((h) => h.receivedAt === null || h.receivedAt >= since)

    const read: ReadEmail[] = []
    const problems: string[] = []
    for (const group of byTextSize(heads)) {
      const texts = await this.fetcher.texts(connection, group, signal)
      for (const head of group) {
        const { email, problem } = await readEmail(head, texts.get(head.uid), clock.now())
        read.push(email)
        if (problem !== undefined) problems.push(problem)
      }
    }

    const ids = this.write(() => {
      const stored: string[] = []
      for (const email of read) {
        try {
          stored.push(emails.insert({ ...email, mailboxId: this.id, uidValidity }, clock.now()))
        } catch (error) {
          if (!isMessageFault(error)) throw error
          problems.push(nameOf(error))
        }
      }
      if (stored.length > 0 && onStored !== undefined) {
        try {
          db.transaction(() => onStored(stored, this.id))()
        } catch (error) {
          this.log(`triage failed (${nameOf(error)}), ${stored.length} left unsorted`)
        }
      }
      options.commit()
      return stored
    })
    this.fetcher.forget(uids)
    if (fetched.refused > 0) this.log(`${fetched.refused} skipped: the server does not give them`)
    if (problems.length > 0) this.log(`${problems.length} not read in full (${[...new Set(problems)].join(', ')})`)
    if (ids.length > 0) emit({ type: 'mail.synced', mailboxId: this.id, newCount: ids.length })
    return { matched }
  }

  /** Whether this message was stored under other UIDs: then it takes this one, and keeps all the rest. */
  private takesNewUid({ uid, messageId, from, subject, sentAt, receivedAt }: ReadEmail, uidValidity: number): boolean {
    const { emails } = this.deps.stores
    const id =
      messageId === null
        ? emails.findMovedWithoutId(this.id, { from, subject, sentAt, receivedAt }, uidValidity)
        : emails.findMoved(this.id, { messageId, sentAt }, uidValidity)
    if (id === undefined) return false
    emails.move(id, { uidValidity, uid })
    return true
  }

  private async checkGone({ connection, uidValidity }: Session): Promise<void> {
    const { emails } = this.deps.stores
    const live = emails.liveUids(this.id, uidValidity)
    if (live.length === 0) return
    const missing = await connection.findMissing(live, { signal: this.signal })
    if (missing.length === 0) return
    const gone = this.write(() => emails.markGone(this.id, uidValidity, missing, this.deps.clock.now()))
    if (gone > 0) this.deps.emit({ type: 'mail.changed', mailboxIds: [this.id] })
  }

  // Writing: always here, so that nothing is written once `stop` was called.

  private write<T>(body: () => T): T {
    this.signal.throwIfAborted()
    return this.deps.db.transaction(body)()
  }

  private upToDate(): void {
    this.wasUpToDate = true
    this.lastSyncedAt = this.deps.clock.now()
    this.report({ state: 'up-to-date', lastSyncedAt: this.lastSyncedAt })
  }

  private report(status: MailboxStatus): void {
    this.write(() => this.deps.stores.mailboxes.setStatus(this.id, status))
    this.announce(status)
  }

  /** Between two connections, where nothing would catch a failed write (a full disk) and try again. */
  private reportOutside(status: MailboxStatus): void {
    try {
      this.report(status)
    } catch (error) {
      this.log(`status not saved (${nameOf(error)})`)
    }
  }

  private announce(status: MailboxStatus): void {
    this.deps.emit({ type: 'mailbox.status', mailboxId: this.id, status })
  }
}
