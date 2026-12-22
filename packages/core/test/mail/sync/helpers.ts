import type { CoreEvent, MailboxStatus } from '@aide/shared'
import { afterEach, expect } from 'vitest'
import { deriveSecretKeys } from '../../../src/keys.js'
import { READ_COMMANDS } from '../../../src/mail/connector/log.js'
import { connectWithPassword } from '../../../src/mail/connector/index.js'
import { SecretStore } from '../../../src/mail/stores/secrets.js'
import type { NewMailbox } from '../../../src/mail/stores/index.js'
import type { MailService } from '../../../src/mail/service.js'
import { MailSync, type MailSyncOptions, type Timers } from '../../../src/mail/sync/index.js'
import { randomKey } from '../../helpers.js'
import { connectTrustingTestCa } from '../connector/helpers.js'
import { mailStores, newMailbox } from '../helpers.js'
import { TEST_PASSWORD, TEST_USER, type ImapTestServer } from '../imap-server/index.js'

export const NOW = '2026-12-21T09:00:00.000Z'
export const MINUTE = 60_000
export const DAY = 24 * 60 * MINUTE

/** Time that passes only when the test says so: the clock and every timer of the sync. */
export class FakeTime implements Timers {
  onChange = () => {}
  private at = Date.parse(NOW)
  private readonly pending = new Set<{ at: number; ms: number; then: () => void }>()

  now = () => new Date(this.at).toISOString()
  today = () => this.now().slice(0, 10)

  set(ms: number, then: () => void): () => void {
    const timer = { at: this.at + ms, ms, then }
    this.pending.add(timer)
    this.onChange()
    return () => void this.pending.delete(timer)
  }

  /** The delays being waited for, shortest first. */
  get waits(): number[] {
    return [...this.pending].map((t) => t.ms).sort((a, b) => a - b)
  }

  advance(ms: number): void {
    const end = this.at + ms
    for (;;) {
      const next = [...this.pending].filter((t) => t.at <= end).sort((a, b) => a.at - b.at)[0]
      if (next === undefined) break
      this.pending.delete(next)
      this.at = next.at
      next.then()
    }
    this.at = end
  }
}

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/** A database, a secret store and the sync, whose log and events are kept and can be waited for. */
export function setup(overrides: Partial<MailSyncOptions> = {}) {
  const stores = mailStores()
  const secrets = new SecretStore(stores.db, deriveSecretKeys(Buffer.from(randomKey(), 'hex')))
  const time = new FakeTime()
  const events: CoreEvent[] = []
  const log: string[] = []
  const waiters = new Set<() => void>()
  const changed = () => {
    const waiting = [...waiters]
    waiters.clear()
    for (const resolve of waiting) resolve()
  }
  time.onChange = changed
  /** Called with each event as it is sent, before anything else can happen. */
  const hooks: { onEvent?: (event: CoreEvent) => void } = {}

  /** The mailboxes the newest sync said are up to date. The database still has the word of the one before. */
  const upToDate = new Set<string>()

  /** `follow`: told of each event, as startCore does. */
  const make = ({ follow, ...more }: Partial<MailSyncOptions> & { follow?: MailService } = {}) => {
    upToDate.clear()
    const sync = new MailSync({
      db: stores.db,
      stores,
      connect: (mailbox, options) => connectWithPassword(connectTrustingTestCa, secrets, mailbox, options),
      clock: time,
      timers: time,
      random: () => 0,
      emit: (event) => {
        events.push(event)
        if (event.type === 'mailbox.status') {
          if (event.status?.state === 'up-to-date') upToDate.add(event.mailboxId)
          else upToDate.delete(event.mailboxId)
        }
        hooks.onEvent?.(event)
        follow?.follow(event)
        changed()
      },
      log: (line) => {
        log.push(line)
        changed()
      },
      ...overrides,
      ...more,
    })
    cleanups.push(() => sync.stop())
    return sync
  }

  /** A mailbox on this server, with the right password unless given (null: none). */
  const addMailbox = (server: ImapTestServer, fields: Partial<NewMailbox> = {}, password: string | null = TEST_PASSWORD): string => {
    const { id } = stores.mailboxes.create(newMailbox({ address: TEST_USER, host: server.host, port: server.port, ...fields }), time.now())
    if (password !== null) secrets.save(id, 'mail-password', password, time.now())
    return id
  }

  /** Resolves when it holds, looked at after each event, log line and timer. */
  const until = async (condition: () => boolean): Promise<void> => {
    while (!condition()) await new Promise<void>((resolve) => waiters.add(resolve))
  }
  const status = (id: string) => stores.mailboxes.get(id)?.status
  const untilState = (id: string, state: MailboxStatus['state']) => until(() => status(id)?.state === state)
  const statuses = (id: string) => events.flatMap((e) => (e.type === 'mailbox.status' && e.mailboxId === id && e.status !== null ? [e.status] : []))
  /** Up to date, with nothing left to do. */
  const settled = async (id: string, server: ImapTestServer) => {
    await until(() => upToDate.has(id))
    // The connection of the one before can take a moment to end.
    await server.until(() => server.openConnections === 1)
    if (server.options.capabilities.includes('IDLE')) await server.untilIdle()
    else await until(() => time.waits.length >= 2)
  }

  /** Everything stored of a mailbox but the ids and the times of storing, by UID. */
  const rows = (id: string) =>
    stores.db
      .prepare(
        `SELECT uid_validity, uid, message_id, from_address, subject, sent_at, received_at, text, handled_at IS NOT NULL AS handled, gone_at IS NOT NULL AS gone
         FROM emails WHERE mailbox_id = ? ORDER BY uid_validity, uid`,
      )
      .all(id) as Record<string, unknown>[]
  const uids = (id: string) => rows(id).filter((r) => r['gone'] === 0).map((r) => r['uid'] as number)
  const emailId = (id: string, uid: number) => stores.db.prepare('SELECT id FROM emails WHERE mailbox_id = ? AND uid = ?').pluck().get(id, uid) as string
  return { ...stores, secrets, time, events, log, hooks, changed, make, addMailbox, until, status, untilState, statuses, settled, rows, uids, emailId }
}

export type Setup = ReturnType<typeof setup>

export const daysAgo = (days: number, plus = 0) => new Date(Date.parse(NOW) - days * DAY + plus)

/** An invented message whose words can be looked for in a log. */
export function message(n: number | string, { id = `<sync-${n}@cabinet.example>`, date = 'Thu, 10 Dec 2026 08:00:00 +0000', text = `Secretword text ${n}` }: { id?: string | null; date?: string | null; text?: string } = {}): string {
  return [
    ...(id === null ? [] : [`Message-ID: ${id}`]),
    ...(date === null ? [] : [`Date: ${date}`]),
    `From: Claire Exemple <claire-${n}@cabinet.example>`,
    'To: camille@atelier.example',
    `Subject: Secretword subject ${n}`,
    'Content-Type: text/plain; charset=utf-8',
    '',
    text,
    '',
  ].join('\n')
}

/** `count` messages, one an hour, the last one an hour ago. */
export const fill = (server: ImapTestServer, count: number): number[] =>
  Array.from({ length: count }, (_, i) => server.add(message(i + 1), { receivedAt: new Date(Date.parse(NOW) - (count - i) * 60 * MINUTE) }))

export const sent = (server: ImapTestServer, name: string) => server.commands.filter((c) => c.name === name)

/** Aide only reads, and says nothing of what it read. */
export function expectClean(s: Pick<Setup, 'log' | 'events'>, ...servers: ImapTestServer[]): void {
  for (const server of servers) {
    expect(server.commands.map((c) => c.name).filter((name) => !READ_COMMANDS.has(name))).toEqual([])
    expect(server.uids.some((uid) => server.wasMarkedSeen(uid))).toBe(false)
  }
  const said = [...s.log, JSON.stringify(s.events)].join('\n')
  expect(said).not.toMatch(/secretword|fake-|@|claire|camille/i)
}
