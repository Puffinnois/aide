import type { MailboxStatus } from '@aide/shared'
import { MailConnectorError } from '../connector/index.js'
import { SYNC_TUNING, type MailSyncTuning } from './retry.js'
import { systemTimers, type Timers } from './timers.js'
import { MailboxWorker, type LentConnection, type WorkerDeps } from './worker.js'

export interface MailSyncOptions extends Omit<WorkerDeps, 'tuning' | 'timers' | 'random'> {
  /** False: never connect, whatever mailboxes there are. */
  allowed?: boolean
  tuning?: Partial<MailSyncTuning>
  timers?: Timers
  random?: () => number
}

/**
 * One worker per mailbox, each on its own connection: one that fails does not hold up another.
 * They all run at once, first reads included: each has one command under way at a time, and a
 * person has a handful of mailboxes.
 */
export class MailSync {
  private readonly deps: WorkerDeps
  private readonly allowed: boolean
  private readonly workers = new Map<string, MailboxWorker>()
  /** Workers no longer in the map that have not ended yet. */
  private readonly ending = new Set<Promise<void>>()
  private stopped = false

  constructor({ allowed = true, tuning, timers = systemTimers, random = Math.random, ...deps }: MailSyncOptions) {
    this.allowed = allowed
    this.deps = { ...deps, timers, random, tuning: { ...SYNC_TUNING, ...tuning } }
  }

  /** At the core's start: syncs every mailbox, except those whose credential was refused. */
  start(): void {
    for (const { id } of this.deps.stores.mailboxes.list()) if (!this.workers.has(id)) this.launch(id, false)
  }

  /**
   * To call once a mailbox is added, signed in again, or has another server or password: its sync
   * starts over with what is stored now, and announces it as `syncing`.
   */
  restart(mailboxId: string): void {
    this.launch(mailboxId, true)
  }

  /** Ends a mailbox's sync. Await it before deleting the mailbox: nothing is written afterwards. */
  async remove(mailboxId: string): Promise<void> {
    const worker = this.workers.get(mailboxId)
    this.workers.delete(mailboxId)
    await worker?.stop()
  }

  /**
   * Checks one mailbox, or all, now: a wait before a retry ends, and a refused credential is tried
   * once more, since the user asked. Returns false for a mailbox that is not synced.
   */
  syncNow(mailboxId?: string): boolean {
    if (mailboxId === undefined) {
      for (const worker of this.workers.values()) worker.checkNow()
      return true
    }
    const worker = this.workers.get(mailboxId)
    worker?.checkNow()
    return worker !== undefined
  }

  status(): { mailboxId: string; status: MailboxStatus }[] {
    return this.deps.stores.mailboxes.list().map(({ id, status }) => ({ mailboxId: id, status }))
  }

  /**
   * Runs `borrow` on the mailbox's own connection, between two things the sync does, and gives what
   * it returns. While the sync connects, it waits. When there is no connection to be had (between
   * retries, or sign-in needed), it rejects at once with a MailConnectorError of that code and the
   * reason `not-connected`. The sync waits for `borrow`: it must do nothing slow but call the server.
   * Calling this from `onStored` is fine: it runs after the batch is stored.
   */
  withConnection<T>(mailboxId: string, borrow: (lent: LentConnection) => Promise<T>): Promise<T> {
    const worker = this.workers.get(mailboxId)
    if (worker === undefined) return Promise.reject(new MailConnectorError('unreachable', 'not-connected'))
    return worker.lend(borrow)
  }

  /** Ends every sync. No connection is open and nothing touches the database once it resolves. */
  async stop(): Promise<void> {
    this.stopped = true
    const workers = [...this.workers.values()]
    this.workers.clear()
    await Promise.all([...workers.map((w) => w.stop()), ...this.ending])
  }

  private launch(mailboxId: string, asked: boolean): void {
    if (!this.allowed || this.stopped) return
    const before = this.workers.get(mailboxId)?.stop() ?? Promise.resolve()
    this.ending.add(before)
    void before.finally(() => this.ending.delete(before))
    this.workers.set(mailboxId, new MailboxWorker(this.deps, mailboxId, before, asked))
  }
}
