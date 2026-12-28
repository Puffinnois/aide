import { createSecretKey, hkdfSync, randomBytes, type KeyObject } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
// Argon2 is loaded only on the passphrase path: its Windows binary needs the Visual C++ runtime,
// which a machine may lack, and the keychain path must start without it.
import type { Algorithm, Version } from '@node-rs/argon2'
import { z } from 'zod'
import { DB_KEY_BYTES, openDatabase, type Db } from './db/open.js'
import { CoreError } from './errors.js'

export const DB_FILE = 'aide.db'
export const KDF_FILE = 'kdf.json'

/**
 * Argon2id parameters for an interactive desktop unlock: 64 MiB, 3 passes, 4 lanes
 * (well above the OWASP minimums, well under a second on current hardware).
 * Stored in kdf.json so they can be raised later without breaking existing databases.
 */
const DEFAULT_KDF = { memoryCost: 64 * 1024, timeCost: 3, parallelism: 4 } as const

const KdfFileSchema = z.object({
  algorithm: z.literal('argon2id'),
  version: z.literal(0x13),
  memoryCost: z.number().int().min(8 * 1024),
  timeCost: z.number().int().min(1),
  parallelism: z.number().int().min(1),
  salt: z.base64(),
})
type KdfFile = z.infer<typeof KdfFileSchema>

// @node-rs/argon2 declares these as const enums, which do not exist at runtime.
const ARGON2ID = 2 as Algorithm
const V0X13 = 1 as Version

export type KeySource = { dbKey: string } | { passphrase: string }

/** Returns the 32-byte database key from a hex key or a passphrase. */
export async function resolveDbKey(dataDir: string, source: KeySource): Promise<Buffer> {
  return 'dbKey' in source ? parseHexKey(source.dbKey) : derivePassphraseKey(dataDir, source.passphrase)
}

/** What a stored secret is for. Each purpose has a key of its own. */
export const SECRET_PURPOSES = ['mail-password', 'oauth-refresh-token'] as const
export type SecretPurpose = (typeof SECRET_PURPOSES)[number]

/**
 * The keys that seal secrets, one per purpose. KeyObjects rather than buffers: printing,
 * JSON-encoding or logging one shows no key material.
 */
export type SecretKeys = Readonly<Record<SecretPurpose, KeyObject>>

/**
 * Derives the keys of the `secrets` table from the database key: HKDF-SHA-256, no salt (the
 * input is already 256 random or Argon2id-derived bits), and a label per purpose. The labels are
 * part of the stored format: changing one makes every secret sealed under it unreadable.
 */
export function deriveSecretKeys(dbKey: Buffer): SecretKeys {
  if (dbKey.length !== DB_KEY_BYTES) throw new CoreError('BAD_CONFIG', `Database key must be ${DB_KEY_BYTES} bytes`)
  const derive = (purpose: SecretPurpose): KeyObject => {
    const bytes = Buffer.from(hkdfSync('sha256', dbKey, Buffer.alloc(0), `aide/secrets/v1/${purpose}`, 32))
    try {
      return createSecretKey(bytes)
    } finally {
      bytes.fill(0)
    }
  }
  return { 'mail-password': derive('mail-password'), 'oauth-refresh-token': derive('oauth-refresh-token') }
}

/**
 * Opens the database of a data folder and derives the secret keys, then wipes the database key:
 * it exists as a buffer only inside this call, whether it succeeds or not.
 */
export async function openStorage(dataDir: string, source: KeySource): Promise<{ db: Db; secretKeys: SecretKeys }> {
  const key = await resolveDbKey(dataDir, source)
  try {
    const secretKeys = deriveSecretKeys(key)
    return { db: openDatabase(join(dataDir, DB_FILE), key), secretKeys }
  } finally {
    key.fill(0)
  }
}

function parseHexKey(hex: string): Buffer {
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new CoreError('BAD_CONFIG', `Database key must be ${DB_KEY_BYTES * 2} hex characters`)
  }
  return Buffer.from(hex, 'hex')
}

async function derivePassphraseKey(dataDir: string, passphrase: string): Promise<Buffer> {
  if (passphrase.length === 0) throw new CoreError('BAD_CONFIG', 'Passphrase must not be empty')
  const kdf = await loadOrCreateKdf(dataDir)
  const { hashRaw } = await import('@node-rs/argon2')
  return hashRaw(passphrase, {
    algorithm: ARGON2ID,
    version: V0X13,
    memoryCost: kdf.memoryCost,
    timeCost: kdf.timeCost,
    parallelism: kdf.parallelism,
    outputLen: DB_KEY_BYTES,
    salt: Buffer.from(kdf.salt, 'base64'),
  })
}

async function loadOrCreateKdf(dataDir: string): Promise<KdfFile> {
  const file = join(dataDir, KDF_FILE)
  if (existsSync(file)) {
    const parsed = KdfFileSchema.safeParse(parseJson(await readFile(file, 'utf8')))
    if (!parsed.success) throw new CoreError('BAD_CONFIG', `${KDF_FILE} is malformed`)
    return parsed.data
  }
  if (existsSync(join(dataDir, DB_FILE))) {
    throw new CoreError('KDF_MISSING', `The database exists but ${KDF_FILE} is missing, so the passphrase cannot be used`)
  }
  const kdf: KdfFile = {
    algorithm: 'argon2id',
    version: 0x13,
    ...DEFAULT_KDF,
    salt: randomBytes(16).toString('base64'),
  }
  await writeFile(file, JSON.stringify(kdf, null, 2) + '\n', { mode: 0o600, flag: 'wx' })
  return kdf
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}
