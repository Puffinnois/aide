import { CoreError } from '../errors.js'
import { MIGRATIONS } from './migrations/index.js'
import type { Db } from './open.js'

export interface Migration {
  version: number
  name: string
  sql: string
}

/**
 * Applies pending migrations in one transaction and returns the schema version.
 * Versions must run 1, 2, 3… with no gaps.
 */
export function migrate(db: Db, migrations: readonly Migration[] = MIGRATIONS): number {
  migrations.forEach((m, i) => {
    if (m.version !== i + 1) throw new Error(`Migration ${m.name} has version ${m.version}, expected ${i + 1}`)
  })

  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    INTEGER PRIMARY KEY,
      name       TEXT NOT NULL,
      applied_at TEXT NOT NULL
    ) STRICT
  `)
  const current = currentVersion(db)
  if (current > migrations.length) {
    throw new CoreError(
      'SCHEMA_TOO_NEW',
      `Database schema version ${current} is newer than this build supports (${migrations.length})`,
    )
  }

  const record = db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
  db.transaction(() => {
    for (const m of migrations.slice(current)) {
      db.exec(m.sql)
      record.run(m.version, m.name, new Date().toISOString())
    }
  })()

  return currentVersion(db)
}

function currentVersion(db: Db): number {
  const row = db.prepare('SELECT coalesce(max(version), 0) AS v FROM schema_migrations').get() as { v: number }
  return row.v
}
