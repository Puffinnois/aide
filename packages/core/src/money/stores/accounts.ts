import { randomUUID } from 'node:crypto'
import { AccountSchema, type Account, type AccountType } from '@aide/shared'
import { z } from 'zod'
import type { Db } from '../../db/open.js'

export interface NewAccount {
  name: string
  /** The name was made up by an import, not given by the user. */
  nameIsDefault?: boolean
  currency: string
  type?: AccountType
  institution?: string | null
  externalId?: string | null
  bankProfileId?: string | null
}

/** A new `name` is the user's own unless `nameIsDefault` says otherwise. */
export type AccountPatch = Partial<Pick<Account, 'name' | 'nameIsDefault' | 'institution' | 'type' | 'externalId' | 'bankProfileId'>>

const SELECT = `
  SELECT id, name, name_is_default AS nameIsDefault, institution, type, currency, external_id AS externalId, bank_profile_id AS bankProfileId,
         created_at AS createdAt, updated_at AS updatedAt
  FROM accounts`

export class AccountStore {
  constructor(private readonly db: Db) {}

  create(input: NewAccount, now: string): Account {
    const id = randomUUID()
    this.db
      .prepare(`
        INSERT INTO accounts (id, name, name_is_default, institution, type, currency, external_id, bank_profile_id, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        input.name,
        input.nameIsDefault === true ? 1 : 0,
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
    return row === undefined ? undefined : toAccount(row)
  }

  list(): Account[] {
    return this.db.prepare(`${SELECT} ORDER BY name, created_at`).all().map(toAccount)
  }

  count(): number {
    return this.db.prepare('SELECT count(*) FROM accounts').pluck().get() as number
  }

  /** The account a statement belongs to, matched on the bank's id and, when known, the bank. */
  findByExternalId(externalId: string, institution: string | null = null): Account | undefined {
    const row = this.db
      .prepare(`${SELECT} WHERE external_id = ? AND coalesce(institution, '') = coalesce(?, '')`)
      .get(externalId, institution)
    return row === undefined ? undefined : toAccount(row)
  }

  update(id: string, patch: AccountPatch, now: string): Account | undefined {
    const current = this.get(id)
    if (!current) return undefined
    const next = { ...current, ...patch }
    const nameIsDefault = patch.nameIsDefault ?? (patch.name !== undefined ? false : current.nameIsDefault)
    this.db
      .prepare(`
        UPDATE accounts SET name = ?, name_is_default = ?, institution = ?, type = ?, external_id = ?, bank_profile_id = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(next.name, nameIsDefault ? 1 : 0, next.institution, next.type, next.externalId, next.bankProfileId, now, id)
    return this.get(id)
  }

  /** Removes the account with its transactions, anchors, recurring series and alerts. */
  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM accounts WHERE id = ?').run(id).changes > 0
  }
}

/** SQLite has no boolean: the flag column holds 0 or 1. */
const AccountRowSchema = AccountSchema.extend({ nameIsDefault: z.union([z.literal(0), z.literal(1)]).transform((v) => v === 1) })

function toAccount(row: unknown): Account {
  return AccountRowSchema.parse(row)
}
