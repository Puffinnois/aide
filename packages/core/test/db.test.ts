import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { migrate, type Migration } from '../src/db/migrate.js'
import { MIGRATIONS } from '../src/db/migrations/index.js'
import { openDatabase } from '../src/db/open.js'
import { CoreError } from '../src/errors.js'
import { randomKey, tempDir } from './helpers.js'

const key = () => Buffer.from(randomKey(), 'hex')

function tables(db: ReturnType<typeof openDatabase>): string[] {
  return db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`).pluck().all() as string[]
}

describe('database', () => {
  // The project rule: anything that opens the database runs on Electron's Node, as in the app.
  it("runs under Electron's Node", () => {
    expect(process.versions.electron).toBeDefined()
  })

  it('encrypts the file and uses WAL with foreign keys', () => {
    const file = join(tempDir(), 'aide.db')
    const db = openDatabase(file, key())
    migrate(db)
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal')
    expect(db.pragma('foreign_keys', { simple: true })).toBe(1)
    db.close()
    expect(readFileSync(file).subarray(0, 16).toString('latin1')).not.toBe('SQLite format 3\0')
  })

  it('rejects a wrong key with a typed error', () => {
    const file = join(tempDir(), 'aide.db')
    const db = openDatabase(file, key())
    migrate(db)
    db.close()
    expect(() => openDatabase(file, key())).toThrow(expect.objectContaining({ code: 'WRONG_KEY' }))
  })

  it('rejects a key of the wrong length', () => {
    expect(() => openDatabase(join(tempDir(), 'aide.db'), Buffer.alloc(16))).toThrow(CoreError)
  })
})

describe('migrations', () => {
  it('applies every migration and is idempotent on restart', () => {
    const file = join(tempDir(), 'aide.db')
    const k = key()
    const first = openDatabase(file, k)
    expect(migrate(first)).toBe(MIGRATIONS.length)
    expect(tables(first)).toEqual([
      'accounts',
      'alerts',
      'balance_anchors',
      'bank_profiles',
      'contacts',
      'email_attachments',
      'emails',
      'exchange_rate_fetches',
      'exchange_rates',
      'feedback',
      'import_runs',
      'mailboxes',
      'merchant_aliases',
      'merchants',
      'recurring',
      'schema_migrations',
      'secrets',
      'settings',
      'transactions',
    ])
    first.close()

    const second = openDatabase(file, k)
    expect(migrate(second)).toBe(MIGRATIONS.length)
    expect(second.prepare('SELECT count(*) FROM schema_migrations').pluck().get()).toBe(MIGRATIONS.length)
    second.close()
  })

  it('marks the names earlier imports made up when it adds the default-name flag', () => {
    const db = openDatabase(join(tempDir(), 'aide.db'), key())
    migrate(db, MIGRATIONS.slice(0, 3))
    const insert = db.prepare(
      `INSERT INTO accounts (id, name, institution, type, currency, created_at, updated_at) VALUES (?, ?, ?, 'checking', 'EUR', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`,
    )
    insert.run('a', 'Banque Exemple', 'Banque Exemple')
    insert.run('b', 'Banque Exemple …4417', 'Banque Exemple')
    insert.run('c', 'Banque Exemple joint account', 'Banque Exemple')
    insert.run('d', 'Compte courant', null)
    migrate(db)
    const flags = db.prepare('SELECT id, name_is_default AS d FROM accounts ORDER BY id').all()
    expect(flags).toEqual([
      { id: 'a', d: 1 },
      { id: 'b', d: 1 },
      { id: 'c', d: 0 },
      { id: 'd', d: 0 },
    ])
    db.close()
  })

  it('applies a later migration on top of an existing database', () => {
    const db = openDatabase(join(tempDir(), 'aide.db'), key())
    migrate(db)
    const next: Migration = { version: MIGRATIONS.length + 1, name: 'extra', sql: 'CREATE TABLE extra (id INTEGER PRIMARY KEY)' }
    expect(migrate(db, [...MIGRATIONS, next])).toBe(MIGRATIONS.length + 1)
    expect(tables(db)).toContain('extra')
    db.close()
  })

  it('rolls back every pending migration if one fails', () => {
    const db = openDatabase(join(tempDir(), 'aide.db'), key())
    const broken: Migration[] = [
      ...MIGRATIONS,
      { version: MIGRATIONS.length + 1, name: 'ok', sql: 'CREATE TABLE ok (id INTEGER)' },
      { version: MIGRATIONS.length + 2, name: 'broken', sql: 'CREATE TABLE nope (' },
    ]
    expect(() => migrate(db, broken)).toThrow()
    expect(tables(db)).toEqual(['schema_migrations'])
    db.close()
  })

  it('refuses a database newer than the build', () => {
    const db = openDatabase(join(tempDir(), 'aide.db'), key())
    migrate(db, [...MIGRATIONS, { version: MIGRATIONS.length + 1, name: 'future', sql: 'SELECT 1' }])
    expect(() => migrate(db)).toThrow(expect.objectContaining({ code: 'SCHEMA_TOO_NEW' }))
    db.close()
  })

  it('refuses gaps in migration numbers', () => {
    const db = openDatabase(join(tempDir(), 'aide.db'), key())
    expect(() => migrate(db, [{ version: 2, name: 'gap', sql: 'SELECT 1' }])).toThrow(/expected 1/)
    db.close()
  })
})
