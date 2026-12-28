import { randomUUID } from 'node:crypto'
import { ContactSchema, type Contact, type Sender } from '@aide/shared'
import type { Db } from '../../db/open.js'
import { senderValues } from '../triage/index.js'

/** Fields left out are kept as they are. */
export type ContactFields = Partial<Pick<Contact, 'name' | 'override' | 'role' | 'notes'>>

const SELECT = 'SELECT id, kind, value, name, override, role, notes, created_at AS createdAt, updated_at AS updatedAt FROM contacts'

const toContact = (row: unknown): Contact => ContactSchema.parse(row)

/** Senders, by address or by domain, with the user's rules. `value` is as parseSender gives it. */
export class ContactStore {
  constructor(private readonly db: Db) {}

  /** Creates the sender's contact, or changes the fields given on the one it has. */
  put(sender: Sender, fields: ContactFields, now: string): Contact {
    return this.db.transaction(() => {
      const known = this.find(sender)
      if (known) return this.update(known.id, fields, now) as Contact
      const id = randomUUID()
      this.db
        .prepare('INSERT INTO contacts (id, kind, value, name, override, role, notes, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, sender.kind, sender.value, fields.name ?? null, fields.override ?? null, fields.role ?? null, fields.notes ?? null, now, now)
      return this.get(id) as Contact
    })()
  }

  get(id: string): Contact | undefined {
    const row = this.db.prepare(`${SELECT} WHERE id = ?`).get(id)
    return row === undefined ? undefined : toContact(row)
  }

  find(sender: Sender): Contact | undefined {
    const row = this.db.prepare(`${SELECT} WHERE kind = ? AND value = ?`).get(sender.kind, sender.value)
    return row === undefined ? undefined : toContact(row)
  }

  /** The contacts that apply to an address, the most specific first: its own, its domain's, then those of the domains that one is under. */
  forAddress(address: string | null): Contact[] {
    const values = senderValues(address)
    const found = this.db.prepare(`${SELECT} WHERE value IN (SELECT value FROM json_each(?))`).all(JSON.stringify(values)).map(toContact)
    return found.sort((a, b) => values.indexOf(a.value) - values.indexOf(b.value))
  }

  /** By address or domain. `rules`: only those with an override or a role. */
  list(filter: { rules?: boolean } = {}): Contact[] {
    const sql = filter.rules === true ? 'WHERE override IS NOT NULL OR role IS NOT NULL' : ''
    return this.db.prepare(`${SELECT} ${sql} ORDER BY value`).all().map(toContact)
  }

  update(id: string, fields: ContactFields, now: string): Contact | undefined {
    const current = this.get(id)
    if (!current) return undefined
    const pick = <K extends keyof ContactFields>(key: K) => (fields[key] === undefined ? current[key] : fields[key])
    this.db
      .prepare('UPDATE contacts SET name = ?, override = ?, role = ?, notes = ?, updated_at = ? WHERE id = ?')
      .run(pick('name'), pick('override'), pick('role'), pick('notes'), now, id)
    return this.get(id)
  }

  delete(id: string): boolean {
    return this.db.prepare('DELETE FROM contacts WHERE id = ?').run(id).changes > 0
  }
}
