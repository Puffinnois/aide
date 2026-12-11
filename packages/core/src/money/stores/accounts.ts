import { randomUUID } from 'node:crypto'
import { AccountSchema, type Account, type AccountType } from '@aide/shared'
import type { Db } from '../../db/open.js'

export interface NewAccount {
  name: string
  currency: string
  type?: AccountType
  institution?: string | null
  externalId?: string | null
  bankProfileId?: string | null
}

export type AccountPatch = Partial<Pick<Account, 'name' | 'institution' | 'type' | 'externalId' | 'bankProfileId'>>

const SELECT = `
  SELECT id, name, institution, type, currency, external_id AS externalId, bank_profile_id AS bankProfileId,
         created_at AS createdAt, updated_at AS updatedAt
  FROM accounts`

export class AccountStore {
  constructor(private readonly db: Db) {}

  create(input: NewAccount, now: string): Account {
    const id = randomUUID()
    this.db
      .prepare(`
        INSERT INTO accounts (id, name, institution, type, currency, external_id, bank_profile_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        input.name,
        input.institution ?? null,
        input.type ?? 'checking',
        input.currency,
        input.externalId ?? null,
        input.bankProfileId ?? null,
        now,
        now,
      )
    return this.get(id) as Account
  }

  get(id: string): Account | undefined {
    const row = this.db.prepare(`${SELECT} WHERE id = ?`).get(id)
    return row === undefined ? undefined : AccountSchema.parse(row)
  }

  list(): Account[] {
    return this.db.prepare(`${SELECT} ORDER BY name, created_at`).all().map((row) => AccountSchema.parse(row))
  }

  count(): number {
    return this.db.prepare('SELECT count(*) FROM accounts').pluck().get() as number
  }

  /** The account a statement belongs to, matched on the bank's id and, when known, the bank. */
  findByExternalId(externalId: string, institution: string | null = null): Account | undefined {
    const row = this.db
      .prepare(`${SELECT} WHERE external_id = ? AND coalesce(institution, '') = coalesce(?, '')`)
      .get(externalId, institution)
    return row === undefined ? undefined : AccountSchema.parse(row)
  }

  update(id: string, patch: AccountPatch, now: string): Account | undefined {
    const current = this.get(id)
    if (!current) return undefined
    const next = { ...current, ...patch }
    this.db
      .prepare(`
        UPDATE accounts SET name = ?, institution = ?, type = ?, external_id = ?, bank_profile_id = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(next.name, next.institution, next.type, next.externalId, next.bankProfileId, now, id)
    return this.get(id)
  }

  /** Removes the account with its transactions, anchors, recurring series and alerts. */
  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM accounts WHERE id = ?').run(id).changes > 0
  }
}
