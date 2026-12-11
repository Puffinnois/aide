import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { afterEach } from 'vitest'
import { migrate } from '../../src/db/migrate.js'
import { openDatabase, type Db } from '../../src/db/open.js'
import { createMoneyStores, type MoneyStores } from '../../src/money/stores/index.js'
import { randomKey, tempDir } from '../helpers.js'

const open: Db[] = []

// Registered after helpers.js's own hook, so with Vitest's stacked hooks it runs first: the
// database is closed before its directory is removed (Windows will not delete an open file).
afterEach(() => {
  for (const db of open.splice(0)) db.close()
})

export function migratedDb(): Db {
  const db = openDatabase(join(tempDir(), 'aide.db'), Buffer.from(randomKey(), 'hex'))
  open.push(db)
  migrate(db)
  return db
}

export function moneyStores(): MoneyStores & { db: Db } {
  const db = migratedDb()
  return { db, ...createMoneyStores(db) }
}

export const T0 = '2026-12-10T08:00:00.000Z'
export const T1 = '2026-12-10T09:00:00.000Z'
export const T2 = '2026-12-10T10:00:00.000Z'

export const uuid = (): string => randomUUID()
