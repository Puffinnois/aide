import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { safeStorage } from 'electron'

/**
 * How the database secret reaches the core.
 * - `key`: 32 random bytes kept in the OS keychain through safeStorage.
 * - `passphrase`: no usable keychain; the user types a passphrase the core stretches with Argon2id.
 */
export type SecretPlan =
  | { kind: 'key'; hexKey: string }
  | { kind: 'passphrase'; firstRun: boolean }

type KeystoreFile =
  | { version: 1; kind: 'safeStorage'; blob: string }
  | { version: 1; kind: 'passphrase' }

const FILE_NAME = 'keystore.json'

function keychainUsable(): boolean {
  if (!safeStorage.isEncryptionAvailable()) return false
  // On Linux without a secret service, Chromium falls back to a hard-coded password: not real protection.
  return process.platform !== 'linux' || safeStorage.getSelectedStorageBackend() !== 'basic_text'
}

function read(dataDir: string): KeystoreFile | null {
  const file = join(dataDir, FILE_NAME)
  if (!existsSync(file)) return null
  return JSON.parse(readFileSync(file, 'utf8')) as KeystoreFile
}

function write(dataDir: string, content: KeystoreFile): void {
  const file = join(dataDir, FILE_NAME)
  writeFileSync(`${file}.tmp`, JSON.stringify(content), { mode: 0o600 })
  renameSync(`${file}.tmp`, file)
}

/**
 * Decides how to unlock the database. A key is created (and persisted, before the core ever uses it)
 * only when a real keychain exists and `forcePassphrase` is false.
 */
export function planSecret(dataDir: string, forcePassphrase: boolean): SecretPlan {
  const stored = read(dataDir)
  if (stored?.kind === 'safeStorage') {
    if (!keychainUsable()) {
      throw new Error('The database key is stored in the system keychain, but the keychain is not available.')
    }
    return { kind: 'key', hexKey: safeStorage.decryptString(Buffer.from(stored.blob, 'base64')) }
  }
  if (stored?.kind === 'passphrase') return { kind: 'passphrase', firstRun: false }
  if (forcePassphrase || !keychainUsable()) return { kind: 'passphrase', firstRun: true }

  const hexKey = randomBytes(32).toString('hex')
  write(dataDir, { version: 1, kind: 'safeStorage', blob: safeStorage.encryptString(hexKey).toString('base64') })
  return { kind: 'key', hexKey }
}

/** Records that this data directory uses a passphrase, once the core has accepted the first one. */
export function rememberPassphraseMode(dataDir: string): void {
  if (read(dataDir) === null) write(dataDir, { version: 1, kind: 'passphrase' })
}
