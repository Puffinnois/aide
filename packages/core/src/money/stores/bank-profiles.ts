import { randomUUID } from 'node:crypto'
import { BankProfileSchema, CsvProfileSchema, type BankProfile, type BankProfileOrigin, type CsvProfile, type ImportFormat } from '@aide/shared'
import type { Db } from '../../db/open.js'
import { json } from './rows.js'

export interface BankProfileInput {
  /** Given for a shipped profile (its stable id); generated for a user profile when absent. */
  id?: string
  name: string
  origin: BankProfileOrigin
  format?: ImportFormat
  country?: string | null
  institution?: string | null
  /** headerSignature() of the file's header row; null for a profile without a header. */
  headerSignature?: string | null
  profile: CsvProfile
}

const SELECT = `
  SELECT id, name, country, institution, origin, format, header_signature AS headerSignature, profile,
         created_at AS createdAt, updated_at AS updatedAt
  FROM bank_profiles`

function toProfile(row: unknown): BankProfile {
  const r = row as Record<string, string | null>
  return BankProfileSchema.parse({ ...r, profile: json(r['profile'] ?? null) })
}

export class BankProfileStore {
  constructor(private readonly db: Db) {}

  /**
   * Inserts, or replaces the profile with the same id while keeping its creation time. The
   * profile is validated first (it may have been edited by the user), so a bad one throws.
   */
  save(input: BankProfileInput, now: string): BankProfile {
    const profile = CsvProfileSchema.parse(input.profile)
    const id = input.id ?? randomUUID()
    this.db
      .prepare(`
        INSERT INTO bank_profiles (id, name, country, institution, origin, format, header_signature, profile, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET
          name = excluded.name, country = excluded.country, institution = excluded.institution,
          origin = excluded.origin, format = excluded.format, header_signature = excluded.header_signature,
          profile = excluded.profile, updated_at = excluded.updated_at
      `)
      .run(
        id,
        input.name,
        input.country ?? null,
        input.institution ?? null,
        input.origin,
        input.format ?? 'csv',
        input.headerSignature ?? null,
        JSON.stringify(profile),
        now,
        now,
      )
    return this.get(id) as BankProfile
  }

  get(id: string): BankProfile | undefined {
    const row = this.db.prepare(`${SELECT} WHERE id = ?`).get(id)
    return row === undefined ? undefined : toProfile(row)
  }

  list(origin?: BankProfileOrigin): BankProfile[] {
    const rows =
      origin === undefined
        ? this.db.prepare(`${SELECT} ORDER BY name, id`).all()
        : this.db.prepare(`${SELECT} WHERE origin = ? ORDER BY name, id`).all(origin)
    return rows.map(toProfile)
  }

  /** Profiles whose header matches, the user's own first, then the most recently updated. */
  findByHeaderSignature(signature: string): BankProfile[] {
    return this.db
      .prepare(`${SELECT} WHERE header_signature = ? ORDER BY origin = 'user' DESC, updated_at DESC, id`)
      .all(signature)
      .map(toProfile)
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM bank_profiles WHERE id = ?').run(id).changes > 0
  }
}
