import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { migrate } from '../../../src/db/migrate.js'
import { MIGRATIONS } from '../../../src/db/migrations/index.js'
import { openDatabase } from '../../../src/db/open.js'
import { randomKey, tempDir } from '../../helpers.js'
import { T0, uuid } from '../helpers.js'

const NOW = '2026-12-11T16:00:00.000Z'

describe('migration 003 (exchange rates)', () => {
  it('applies on a fresh database', () => {
    const db = openDatabase(join(tempDir(), 'aide.db'), Buffer.from(randomKey(), 'hex'))
    expect(migrate(db)).toBe(MIGRATIONS.length)
    expect(db.prepare('SELECT count(*) FROM exchange_rates').pluck().get()).toBe(0)
    db.close()
  })

  it('applies on a stage 1 database and keeps its data', () => {
    const file = join(tempDir(), 'aide.db')
    const key = Buffer.from(randomKey(), 'hex')
    const stage1 = openDatabase(file, key)
    expect(migrate(stage1, MIGRATIONS.slice(0, 2))).toBe(2)
    const id = uuid()
    stage1
      .prepare(`INSERT INTO accounts (id, name, currency, type, created_at, updated_at) VALUES (?, 'Chequing', 'CAD', 'checking', ?, ?)`)
      .run(id, T0, T0)
    stage1.close()

    const db = openDatabase(file, key)
    expect(migrate(db)).toBe(MIGRATIONS.length)
    expect(db.prepare('SELECT currency FROM accounts WHERE id = ?').pluck().get(id)).toBe('CAD')
    expect(db.pragma('foreign_key_check')).toEqual([])
    db.close()
  })

  it('makes its tables STRICT and keeps rates as decimal text', () => {
    const db = openDatabase(join(tempDir(), 'aide.db'), Buffer.from(randomKey(), 'hex'))
    migrate(db)
    for (const table of ['exchange_rates', 'exchange_rate_fetches']) {
      expect(db.prepare(`SELECT sql FROM sqlite_master WHERE name = ?`).pluck().get(table)).toMatch(/STRICT\s*$/)
    }
    const insert = db.prepare(`INSERT INTO exchange_rates (source, currency, rate, date, fetched_at) VALUES (?, ?, ?, ?, ?)`)
    insert.run('ecb', 'CAD', '1.5524', '2026-12-11', NOW)
    for (const [source, currency, rate, date] of [
      ['other', 'USD', '1.08', '2026-12-11'],
      ['ecb', 'usd', '1.08', '2026-12-11'],
      ['ecb', 'USD', '-1.08', '2026-12-11'],
      ['ecb', 'USD', '1,08', '2026-12-11'],
      ['ecb', 'USD', '1e3', '2026-12-11'],
      ['ecb', 'USD', '1.08', '2026-02-30'],
    ]) {
      expect(() => insert.run(source, currency, rate, date, NOW), `${source} ${currency} ${rate} ${date}`).toThrow(/CHECK/)
    }
    db.close()
  })
})
