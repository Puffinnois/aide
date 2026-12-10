import Database from 'better-sqlite3-multiple-ciphers'
import { CoreError } from '../errors.js'

export type Db = Database.Database

export const DB_KEY_BYTES = 32

/**
 * Opens (or creates) a SQLCipher-encrypted database with a raw 256-bit key.
 * Throws CoreError('WRONG_KEY') if the file exists and the key does not decrypt it.
 */
export function openDatabase(file: string, key: Buffer): Db {
  if (key.length !== DB_KEY_BYTES) {
    throw new CoreError('BAD_CONFIG', `Database key must be ${DB_KEY_BYTES} bytes`)
  }
  const db = new Database(file)
  try {
    db.pragma(`cipher = 'sqlcipher'`)
    // x'…' passes the key as raw bytes, skipping SQLCipher's own PBKDF2: the key is already
    // either random or Argon2id-derived.
    db.pragma(`key = "x'${key.toString('hex')}'"`)
    verifyKey(db)
    db.pragma('journal_mode = WAL')
    db.pragma('foreign_keys = ON')
    return db
  } catch (err) {
    db.close()
    throw err
  }
}

function verifyKey(db: Db): void {
  try {
    db.prepare('SELECT count(*) FROM sqlite_master').get()
  } catch (err) {
    if (err instanceof Database.SqliteError && err.code === 'SQLITE_NOTADB') {
      throw new CoreError('WRONG_KEY', 'The database key or passphrase is wrong', { cause: err })
    }
    throw err
  }
}
