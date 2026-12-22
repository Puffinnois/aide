import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { migrate } from '../../src/db/migrate.js'
import { MIGRATIONS } from '../../src/db/migrations/index.js'
import { openDatabase } from '../../src/db/open.js'
import { SECRET_PURPOSES } from '../../src/keys.js'
import { randomKey, tempDir } from '../helpers.js'
import { createMoneyStores } from '../../src/money/stores/index.js'
import { mailStores, newEmail, newMailbox, T0, uuid } from './helpers.js'

const TABLES = ['mailboxes', 'emails', 'email_attachments', 'contacts', 'feedback', 'secrets']

describe('migration 005 (mail)', () => {
  it('applies on a stage 2 database, keeps its data, and does nothing the second time', () => {
    const file = join(tempDir(), 'aide.db')
    const key = Buffer.from(randomKey(), 'hex')
    const stage2 = openDatabase(file, key)
    expect(migrate(stage2, MIGRATIONS.slice(0, 4))).toBe(4)
    const money = createMoneyStores(stage2)
    const account = money.accounts.create({ name: 'Compte courant', currency: 'EUR' }, T0)
    // By hand: the store of today reads columns this version did not have.
    const run = { id: uuid() }
    stage2
      .prepare(`INSERT INTO import_runs (id, source, filename, status, new_count, started_at, finished_at) VALUES (?, 'upload', 'releve.csv', 'succeeded', 1, ?, ?)`)
      .run(run.id, T0, T0)
    money.transactions.insert(
      { accountId: account.id, date: '2026-12-01', amountMinor: -500, description: 'X', fingerprint: 'f', source: 'file', importRunId: run.id },
      T0,
    )
    stage2.prepare(`INSERT INTO settings (key, value, updated_at) VALUES ('locale', '"fr"', ?)`).run(T0)
    stage2.prepare(`INSERT INTO exchange_rates (source, currency, rate, date, fetched_at) VALUES ('ecb', 'CAD', '1.55', '2026-12-10', ?)`).run(T0)
    const dump = (db: typeof stage2) =>
      ['accounts', 'import_runs', 'transactions', 'settings', 'exchange_rates'].map((t) => db.prepare(`SELECT * FROM ${t}`).all())
    const before = dump(stage2)
    stage2.close()

    for (let start = 0; start < 2; start++) {
      const db = openDatabase(file, key)
      expect(migrate(db, MIGRATIONS.slice(0, 5))).toBe(5)
      expect(dump(db)).toEqual(before)
      for (const table of TABLES) expect(db.prepare(`SELECT count(*) FROM ${table}`).pluck().get(), table).toBe(0)
      expect(db.prepare('SELECT count(*) FROM schema_migrations').pluck().get()).toBe(5)
      expect(db.pragma('foreign_key_check')).toEqual([])
      db.close()
    }
  })

  it('makes its tables STRICT', () => {
    const { db } = mailStores()
    for (const table of TABLES) {
      expect(db.prepare('SELECT sql FROM sqlite_master WHERE name = ?').pluck().get(table), table).toMatch(/\)\s*STRICT$/)
    }
  })

  it('reads the lists from an index, with no sort', () => {
    const { db } = mailStores()
    const plan = (sql: string) => (db.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as { detail: string }[]).map((r) => r.detail).join('\n')
    const order = 'ORDER BY received_at DESC, rowid DESC LIMIT 20'
    const group = plan(`SELECT id FROM emails WHERE gone_at IS NULL AND triage_group = 'filtered' ${order}`)
    expect(group).toContain('emails_group_date')
    expect(group).not.toContain('TEMP B-TREE')
    const mailbox = plan(`SELECT id FROM emails WHERE gone_at IS NULL AND mailbox_id = 'm' ${order}`)
    expect(mailbox).toContain('emails_mailbox_date')
    expect(mailbox).not.toContain('TEMP B-TREE')
    expect(plan(`SELECT id FROM emails WHERE mailbox_id = 'm' AND message_id = '<a>'`)).toContain('emails_message_id')
    expect(plan(`SELECT id FROM emails WHERE from_domain = 'a.example'`)).toContain('emails_from_domain')
  })
})

describe('mail constraints', () => {
  function setup() {
    const s = mailStores()
    const mailbox = s.mailboxes.create(newMailbox(), T0)
    const email = s.emails.insert(newEmail(mailbox.id, { attachments: [{ part: '2', name: 'a.csv', type: 'text/csv', size: 10 }] }), T0)
    const refuses = (sql: string, ...params: unknown[]) => expect(() => s.db.prepare(sql).run(...params), sql).toThrow(/CHECK/)
    return { ...s, mailbox, email, refuses }
  }

  it('refuse a mailbox in a state that does not hold together', () => {
    const { refuses } = setup()
    refuses(`UPDATE mailboxes SET state = 'sign-in-needed'`)
    refuses(`UPDATE mailboxes SET error = 'wrong-password'`)
    refuses(`UPDATE mailboxes SET progress_done = 3, progress_total = 2`)
    refuses(`UPDATE mailboxes SET uid_validity = 5`)
    refuses(`UPDATE mailboxes SET uid_validity = 4294967296, last_uid = 1`)
    refuses(`UPDATE mailboxes SET security = 'none'`)
    refuses(`UPDATE mailboxes SET state = 'up-to-date', retry_at = ?`, T0)
  })

  it('refuse text over 256 KiB, counted in bytes', () => {
    const { db, refuses } = setup()
    refuses('UPDATE emails SET text = ?', 'é'.repeat(128 * 1024) + 'x')
    db.prepare('UPDATE emails SET text = ?').run('é'.repeat(128 * 1024))
  })

  it('refuse a triage result without its reason, and a statement state without its error', () => {
    const { refuses } = setup()
    refuses(`UPDATE emails SET triage_group = 'filtered'`)
    refuses(`UPDATE emails SET triage_stage = 0`)
    refuses(`UPDATE emails SET triage_stage = 0, triage_reason = 'Free text'`)
    refuses(`UPDATE email_attachments SET statement_state = 'failed'`)
    refuses(`UPDATE email_attachments SET statement_error = 'too-large'`)
    refuses(`UPDATE email_attachments SET part = '2/../3'`)
  })

  it('refuse a contact of the wrong kind and an unknown secret purpose', () => {
    const { mailbox, refuses } = setup()
    const contact = `INSERT INTO contacts (id, kind, value, created_at, updated_at) VALUES (?, ?, ?, '${T0}', '${T0}')`
    refuses(contact, uuid(), 'domain', 'a@b.example')
    refuses(contact, uuid(), 'address', 'b.example')
    const secret = `INSERT INTO secrets (mailbox_id, purpose, version, nonce, ciphertext, tag, updated_at) VALUES (?, ?, 1, ?, x'00', ?, '${T0}')`
    refuses(secret, mailbox.id, 'llm-key', Buffer.alloc(12), Buffer.alloc(16))
    refuses(secret, mailbox.id, SECRET_PURPOSES[0], Buffer.alloc(8), Buffer.alloc(16))
    refuses(secret, mailbox.id, SECRET_PURPOSES[0], Buffer.alloc(12), Buffer.alloc(4))
  })

  it('accept every secret purpose the code has', () => {
    const { db, mailbox } = setup()
    const insert = db.prepare(`INSERT INTO secrets (mailbox_id, purpose, version, nonce, ciphertext, tag, updated_at) VALUES (?, ?, 1, ?, x'00', ?, '${T0}')`)
    for (const purpose of SECRET_PURPOSES) insert.run(mailbox.id, purpose, Buffer.alloc(12), Buffer.alloc(16))
  })
})
