import { join } from 'node:path'
import { ALERT_KINDS, CATEGORIES } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { migrate } from '../../src/db/migrate.js'
import { ALERT_KIND_LIST, CATEGORY_LIST } from '../../src/db/migrations/002-money.js'
import { MIGRATIONS } from '../../src/db/migrations/index.js'
import { openDatabase } from '../../src/db/open.js'
import { randomKey, tempDir } from '../helpers.js'
import { migratedDb, T0, uuid } from './helpers.js'

type Db = ReturnType<typeof migratedDb>

function account(db: Db, overrides: Record<string, unknown> = {}): string {
  const row = { id: uuid(), name: 'Compte courant', currency: 'EUR', type: 'checking', ...overrides }
  db.prepare(
    `INSERT INTO accounts (id, name, currency, type, external_id, institution, created_at, updated_at)
     VALUES (@id, @name, @currency, @type, @external_id, @institution, '${T0}', '${T0}')`,
  ).run({ external_id: null, institution: null, ...row })
  return row.id as string
}

function transaction(db: Db, accountId: string, overrides: Record<string, unknown> = {}): void {
  db.prepare(
    `INSERT INTO transactions (id, account_id, date, amount_minor, description, category, fingerprint, source, created_at)
     VALUES (@id, @account_id, @date, @amount_minor, @description, @category, @fingerprint, @source, '${T0}')`,
  ).run({
    id: uuid(),
    account_id: accountId,
    date: '2026-12-01',
    amount_minor: -1250,
    description: 'CB EXEMPLE MARCHE 01/12',
    category: 'groceries',
    fingerprint: uuid(),
    source: 'file',
    ...overrides,
  })
}

describe('migration 002', () => {
  it('applies on a fresh database', () => {
    const db = openDatabase(join(tempDir(), 'aide.db'), Buffer.from(randomKey(), 'hex'))
    expect(migrate(db, MIGRATIONS.slice(0, 2))).toBe(2)
    db.close()
  })

  it('applies on a stage 0 database and keeps its data', () => {
    const file = join(tempDir(), 'aide.db')
    const key = Buffer.from(randomKey(), 'hex')
    const stage0 = openDatabase(file, key)
    expect(migrate(stage0, MIGRATIONS.slice(0, 1))).toBe(1)
    stage0.prepare(`INSERT INTO settings (key, value, updated_at) VALUES ('locale', '"fr"', ?)`).run(T0)
    stage0.close()

    const db = openDatabase(file, key)
    expect(migrate(db, MIGRATIONS.slice(0, 2))).toBe(2)
    expect(db.prepare(`SELECT value FROM settings WHERE key = 'locale'`).pluck().get()).toBe('"fr"')
    expect(db.prepare('SELECT count(*) FROM accounts').pluck().get()).toBe(0)
    expect(db.pragma('foreign_key_check')).toEqual([])
    db.close()
  })

  it('spells out the same enums as shared', () => {
    expect([...CATEGORY_LIST]).toEqual([...CATEGORIES])
    expect([...ALERT_KIND_LIST]).toEqual([...ALERT_KINDS])
  })

  it('makes every money table STRICT', () => {
    const db = migratedDb()
    const sql = db.prepare(`SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name <> 'schema_migrations'`).all() as {
      name: string
      sql: string
    }[]
    for (const t of sql) expect(t.sql, t.name).toMatch(/\)\s*STRICT$/)
  })
})

describe('money constraints', () => {
  it('rejects a duplicate fingerprint in one account but not across accounts', () => {
    const db = migratedDb()
    const a = account(db)
    const b = account(db, { name: 'Livret' })
    transaction(db, a, { fingerprint: 'fp-1' })
    expect(() => transaction(db, a, { fingerprint: 'fp-1' })).toThrow(/UNIQUE/)
    expect(() => transaction(db, b, { fingerprint: 'fp-1' })).not.toThrow()
  })

  it('rejects a category outside the list', () => {
    const db = migratedDb()
    const a = account(db)
    expect(() => transaction(db, a, { category: 'Groceries' })).toThrow(/CHECK/)
    expect(() => transaction(db, a, { category: 'gambling' })).toThrow(/CHECK/)
  })

  it('rejects an orphan transaction', () => {
    const db = migratedDb()
    expect(() => transaction(db, uuid())).toThrow(/FOREIGN KEY/)
  })

  it('rejects a fractional amount, a date that does not exist and a bad source', () => {
    const db = migratedDb()
    const a = account(db)
    expect(() => transaction(db, a, { amount_minor: -12.5 })).toThrow()
    expect(() => transaction(db, a, { date: '2026-02-30' })).toThrow(/CHECK/)
    expect(() => transaction(db, a, { date: '01/12/2026' })).toThrow(/CHECK/)
    expect(() => transaction(db, a, { source: 'ofx' })).toThrow(/CHECK/)
  })

  it('rejects a malformed currency and account type', () => {
    const db = migratedDb()
    expect(() => account(db, { currency: 'eur' })).toThrow(/CHECK/)
    expect(() => account(db, { currency: 'EURO' })).toThrow(/CHECK/)
    expect(() => account(db, { type: 'loan' })).toThrow(/CHECK/)
  })

  it('keeps one account per bank id and bank', () => {
    const db = migratedDb()
    account(db, { external_id: 'FR00-TEST-0001', institution: 'Banque Exemple' })
    expect(() => account(db, { external_id: 'FR00-TEST-0001', institution: 'Banque Exemple' })).toThrow(/UNIQUE/)
    expect(() => account(db, { external_id: 'FR00-TEST-0001', institution: 'Other Bank' })).not.toThrow()
    account(db, { external_id: 'XXXX1234' })
    expect(() => account(db, { external_id: 'XXXX1234' })).toThrow(/UNIQUE/)
  })

  it('deletes an account with its transactions', () => {
    const db = migratedDb()
    const a = account(db)
    transaction(db, a)
    db.prepare('DELETE FROM accounts WHERE id = ?').run(a)
    expect(db.prepare('SELECT count(*) FROM transactions').pluck().get()).toBe(0)
  })

  it('keeps one live alert per key, and allows a new one once resolved', () => {
    const db = migratedDb()
    const a = account(db)
    const insert = (status: string, resolvedAt: string | null) =>
      db
        .prepare(
          `INSERT INTO alerts (id, account_id, kind, key, severity, status, data, created_at, updated_at, dismissed_at, resolved_at)
           VALUES (?, ?, 'stale', 'stale', 'info', ?, '{}', ?, ?, ?, ?)`,
        )
        .run(uuid(), a, status, T0, T0, status === 'dismissed' ? T0 : null, resolvedAt)
    insert('resolved', T0)
    insert('open', null)
    expect(() => insert('dismissed', null)).toThrow(/UNIQUE/)
    expect(() => insert('resolved', null)).toThrow(/CHECK/)
  })

  it('keeps merchant keys and aliases apart', () => {
    const db = migratedDb()
    const m = uuid()
    db.prepare(`INSERT INTO merchants (id, key, name, created_at, updated_at) VALUES (?, 'netflix', 'Netflix', ?, ?)`).run(m, T0, T0)
    expect(() => db.prepare(`INSERT INTO merchant_aliases (key, merchant_id) VALUES ('netflix', ?)`).run(m)).toThrow(/already in use/)
    db.prepare(`INSERT INTO merchant_aliases (key, merchant_id) VALUES ('netflix com', ?)`).run(m)
    expect(() =>
      db.prepare(`INSERT INTO merchants (id, key, name, created_at, updated_at) VALUES (?, 'netflix com', 'N', ?, ?)`).run(uuid(), T0, T0),
    ).toThrow(/already in use/)
    expect(() =>
      db.prepare(`INSERT INTO merchants (id, key, name, category, created_at, updated_at) VALUES (?, 'x', 'X', 'dining', ?, ?)`).run(uuid(), T0, T0),
    ).toThrow(/CHECK/)
  })

  it('rejects malformed JSON payloads', () => {
    const db = migratedDb()
    const a = account(db)
    expect(() =>
      db
        .prepare(
          `INSERT INTO alerts (id, account_id, kind, key, severity, status, data, created_at, updated_at)
           VALUES (?, ?, 'stale', 'k', 'info', 'open', '[1]', ?, ?)`,
        )
        .run(uuid(), a, T0, T0),
    ).toThrow(/CHECK/)
    expect(() =>
      db
        .prepare(
          `INSERT INTO bank_profiles (id, name, origin, format, profile, created_at, updated_at)
           VALUES ('fr/x', 'X', 'user', 'csv', 'not json', ?, ?)`,
        )
        .run(T0, T0),
    ).toThrow(/CHECK/)
  })
})
