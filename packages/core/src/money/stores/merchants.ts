import { randomUUID } from 'node:crypto'
import { MerchantSchema, type Category, type CategorySource, type Merchant } from '@aide/shared'
import type { Db } from '../../db/open.js'
import { json } from './rows.js'

export interface NewMerchant {
  key: string
  name: string
  category?: Category | null
  categorySource?: CategorySource | null
  notes?: string | null
}

const SELECT = `
  SELECT m.id, m.key, m.name, m.category, m.category_source AS categorySource,
         (SELECT json_group_array(key) FROM (SELECT key FROM merchant_aliases WHERE merchant_id = m.id ORDER BY key)) AS aliases,
         m.notes, m.created_at AS createdAt, m.updated_at AS updatedAt
  FROM merchants m`

function toMerchant(row: unknown): Merchant {
  const r = row as Record<string, string | null>
  return MerchantSchema.parse({ ...r, aliases: json(r['aliases'] ?? null) })
}

/**
 * Merchants and the keys that resolve to them. Which category wins (a user choice over a rule)
 * is the caller's policy; this store records what it is told.
 */
export class MerchantStore {
  constructor(private readonly db: Db) {}

  /** Throws a SQLite constraint error if the key is already a merchant's key or alias. */
  create(input: NewMerchant, now: string): Merchant {
    const id = randomUUID()
    const category = input.category ?? null
    this.db
      .prepare(`
        INSERT INTO merchants (id, key, name, category, category_source, notes, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(id, input.key, input.name, category, category === null ? null : (input.categorySource ?? 'rule'), input.notes ?? null, now, now)
    return this.get(id) as Merchant
  }

  get(id: string): Merchant | undefined {
    const row = this.db.prepare(`${SELECT} WHERE m.id = ?`).get(id)
    return row === undefined ? undefined : toMerchant(row)
  }

  /** The merchant a normalised key resolves to, by its own key or by an alias. */
  findByKey(key: string): Merchant | undefined {
    const row = this.db
      .prepare(`${SELECT} WHERE m.key = ? OR m.id = (SELECT merchant_id FROM merchant_aliases WHERE key = ?)`)
      .get(key, key)
    return row === undefined ? undefined : toMerchant(row)
  }

  /**
   * Id, key and name of these merchants, unvalidated: what the analysis needs for the merchants
   * an account's transactions name, without the aliases. Unknown ids are left out.
   */
  summaries(ids: Iterable<string>): { id: string; key: string; name: string }[] {
    return this.db
      .prepare('SELECT id, key, name FROM merchants WHERE id IN (SELECT value FROM json_each(?)) ORDER BY id')
      .all(JSON.stringify([...new Set(ids)])) as { id: string; key: string; name: string }[]
  }

  list(): Merchant[] {
    return this.db.prepare(`${SELECT} ORDER BY m.name, m.key`).all().map(toMerchant)
  }

  update(id: string, patch: { name?: string; notes?: string | null }, now: string): Merchant | undefined {
    const current = this.get(id)
    if (!current) return undefined
    this.db
      .prepare('UPDATE merchants SET name = ?, notes = ?, updated_at = ? WHERE id = ?')
      .run(patch.name ?? current.name, patch.notes === undefined ? current.notes : patch.notes, now, id)
    return this.get(id)
  }

  /** Sets or clears the default category. Updating past transactions is the caller's step. */
  setCategory(id: string, category: Category | null, source: CategorySource, now: string): Merchant | undefined {
    this.db
      .prepare('UPDATE merchants SET category = ?, category_source = ?, updated_at = ? WHERE id = ?')
      .run(category, category === null ? null : source, now, id)
    return this.get(id)
  }

  /** Throws a SQLite constraint error if the key already names a merchant. */
  addAlias(id: string, key: string, now: string): Merchant | undefined {
    if (!this.get(id)) return undefined
    this.db.transaction(() => {
      this.db.prepare('INSERT INTO merchant_aliases (key, merchant_id) VALUES (?, ?)').run(key, id)
      this.db.prepare('UPDATE merchants SET updated_at = ? WHERE id = ?').run(now, id)
    })()
    return this.get(id)
  }

  /** Detaches an alias, so the key no longer resolves to its merchant. False if it was not an alias. */
  removeAlias(key: string, now: string): boolean {
    return this.db.transaction(() => {
      const owner = this.db.prepare('SELECT merchant_id FROM merchant_aliases WHERE key = ?').pluck().get(key) as string | undefined
      if (owner === undefined) return false
      this.db.prepare('DELETE FROM merchant_aliases WHERE key = ?').run(key)
      this.db.prepare('UPDATE merchants SET updated_at = ? WHERE id = ?').run(now, owner)
      return true
    })()
  }

  /**
   * "These two are the same merchant": `mergedId`'s key and aliases become aliases of `keepId`,
   * its transactions and recurring series move over, and it is deleted. The kept merchant's
   * category stays; it takes the merged one's only if it had none.
   */
  merge(keepId: string, mergedId: string, now: string): Merchant | undefined {
    if (keepId === mergedId) return this.get(keepId)
    const keep = this.get(keepId)
    const merged = this.get(mergedId)
    if (!keep || !merged) return undefined
    this.db.transaction(() => {
      const move = (table: string) =>
        this.db.prepare(`UPDATE ${table} SET merchant_id = ? WHERE merchant_id = ?`).run(keepId, mergedId)
      move('merchant_aliases')
      move('transactions')
      move('recurring')
      this.db.prepare('DELETE FROM merchants WHERE id = ?').run(mergedId)
      this.db.prepare('INSERT INTO merchant_aliases (key, merchant_id) VALUES (?, ?)').run(merged.key, keepId)
      const adopt = keep.category === null && merged.category !== null
      this.db
        .prepare('UPDATE merchants SET category = ?, category_source = ?, notes = ?, updated_at = ? WHERE id = ?')
        .run(
          adopt ? merged.category : keep.category,
          adopt ? merged.categorySource : keep.categorySource,
          keep.notes ?? merged.notes,
          now,
          keepId,
        )
    })()
    return this.get(keepId)
  }
}
