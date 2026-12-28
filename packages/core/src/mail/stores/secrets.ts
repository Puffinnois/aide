import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { Db } from '../../db/open.js'
import { CoreError } from '../../errors.js'
import type { SecretKeys, SecretPurpose } from '../../keys.js'

const VERSION = 1
const ALGORITHM = 'aes-256-gcm'
const NONCE_BYTES = 12
const TAG_BYTES = 16
const MAX_SECRET_BYTES = 16 * 1024

/** What a sealed value is bound to. JSON, so no two mailbox and purpose pairs encode the same. */
function associatedData(mailboxId: string, purpose: SecretPurpose): Buffer {
  return Buffer.from(JSON.stringify(['aide-secret', VERSION, mailboxId, purpose]))
}

/**
 * Mail passwords and refresh tokens (spec §5.3). Each is sealed with AES-256-GCM under its
 * purpose's key and a fresh random nonce, with the mailbox and the purpose as associated data,
 * so a row copied to another mailbox or purpose does not open.
 *
 * `read` is the only way to a value, one at a time, by mailbox and purpose: nothing lists,
 * counts or exports them. The store is kept out of MailStores on purpose. Give it to the
 * connector and to what saves a sign-in or a password (mailboxes.ts), never to a route. Errors never hold a value.
 */
export class SecretStore {
  readonly #db: Db
  readonly #keys: SecretKeys

  constructor(db: Db, keys: SecretKeys) {
    this.#db = db
    this.#keys = keys
  }

  /** Stores or replaces a value. The mailbox must exist. */
  save(mailboxId: string, purpose: SecretPurpose, value: string, now: string): void {
    const plain = Buffer.from(value, 'utf8')
    try {
      if (plain.length === 0 || plain.length > MAX_SECRET_BYTES) {
        throw new RangeError(`A secret must be 1 to ${MAX_SECRET_BYTES} bytes long`)
      }
      const nonce = randomBytes(NONCE_BYTES)
      const cipher = createCipheriv(ALGORITHM, this.#keys[purpose], nonce, { authTagLength: TAG_BYTES })
      cipher.setAAD(associatedData(mailboxId, purpose))
      const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()])
      this.#db
        .prepare(`
          INSERT INTO secrets (mailbox_id, purpose, version, nonce, ciphertext, tag, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (mailbox_id, purpose) DO UPDATE SET version = excluded.version, nonce = excluded.nonce,
            ciphertext = excluded.ciphertext, tag = excluded.tag, updated_at = excluded.updated_at
        `)
        .run(mailboxId, purpose, VERSION, nonce, ciphertext, cipher.getAuthTag(), now)
    } finally {
      plain.fill(0)
    }
  }

  /**
   * The value, or undefined when none is stored. Throws CoreError('SECRET_UNREADABLE') when it
   * does not open: the mailbox then needs a new sign-in.
   */
  read(mailboxId: string, purpose: SecretPurpose): string | undefined {
    const row = this.#db
      .prepare('SELECT nonce, ciphertext, tag FROM secrets WHERE mailbox_id = ? AND purpose = ?')
      .get(mailboxId, purpose) as { nonce: Buffer; ciphertext: Buffer; tag: Buffer } | undefined
    if (row === undefined) return undefined
    try {
      const decipher = createDecipheriv(ALGORITHM, this.#keys[purpose], row.nonce, { authTagLength: TAG_BYTES })
      decipher.setAAD(associatedData(mailboxId, purpose))
      decipher.setAuthTag(row.tag)
      const plain = Buffer.concat([decipher.update(row.ciphertext), decipher.final()])
      const value = plain.toString('utf8')
      plain.fill(0)
      return value
    } catch {
      throw new CoreError('SECRET_UNREADABLE', `The stored ${purpose} of a mailbox cannot be read`)
    }
  }

  has(mailboxId: string, purpose: SecretPurpose): boolean {
    return this.#db.prepare('SELECT 1 FROM secrets WHERE mailbox_id = ? AND purpose = ?').get(mailboxId, purpose) !== undefined
  }

  /** Forgets a value. Removing the mailbox does it too. */
  delete(mailboxId: string, purpose: SecretPurpose): boolean {
    return this.#db.prepare('DELETE FROM secrets WHERE mailbox_id = ? AND purpose = ?').run(mailboxId, purpose).changes > 0
  }
}
