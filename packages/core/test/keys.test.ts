import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { startCore } from '../src/index.js'
import { KDF_FILE, resolveDbKey } from '../src/keys.js'
import { randomKey, tempDir } from './helpers.js'

// No folder watching: the default import folder would be the user's ~/Aide/Import.
const QUIET = { watch: false as const, log: () => {} }

describe('key handling', () => {
  it('derives the same key from a passphrase across restarts and stores only the salt', async () => {
    const dataDir = tempDir()
    const a = await resolveDbKey(dataDir, { passphrase: 'correct horse' })
    const b = await resolveDbKey(dataDir, { passphrase: 'correct horse' })
    expect(a.length).toBe(32)
    expect(b.equals(a)).toBe(true)

    const kdfText = readFileSync(join(dataDir, KDF_FILE), 'utf8')
    expect(JSON.parse(kdfText)).toMatchObject({ algorithm: 'argon2id', version: 0x13, memoryCost: 65536 })
    expect(kdfText).not.toContain(a.toString('hex'))
    expect(kdfText).not.toContain(a.toString('base64'))
  })

  it('uses a fresh salt per data directory', async () => {
    const a = await resolveDbKey(tempDir(), { passphrase: 'same' })
    const b = await resolveDbKey(tempDir(), { passphrase: 'same' })
    expect(a.equals(b)).toBe(false)
  })

  it('reopens with the right passphrase and rejects a wrong one', async () => {
    const dataDir = tempDir()
    const first = await startCore({ ...QUIET, dataDir, passphrase: 'correct horse' })
    await first.close()

    const again = await startCore({ ...QUIET, dataDir, passphrase: 'correct horse' })
    await again.close()

    await expect(startCore({ ...QUIET, dataDir, passphrase: 'wrong horse' })).rejects.toMatchObject({ code: 'WRONG_KEY' })
  })

  it('refuses a passphrase when the database exists without kdf.json', async () => {
    const dataDir = tempDir()
    const core = await startCore({ ...QUIET, dataDir, passphrase: 'pw' })
    await core.close()
    rmSync(join(dataDir, KDF_FILE))
    await expect(startCore({ ...QUIET, dataDir, passphrase: 'pw' })).rejects.toMatchObject({ code: 'KDF_MISSING' })
  })

  it('rejects a wrong raw key, a malformed key, and ambiguous options', async () => {
    const dataDir = tempDir()
    const core = await startCore({ ...QUIET, dataDir, dbKey: randomKey() })
    await core.close()

    await expect(startCore({ ...QUIET, dataDir, dbKey: randomKey() })).rejects.toMatchObject({ code: 'WRONG_KEY' })
    await expect(startCore({ ...QUIET, dataDir, dbKey: 'abc' })).rejects.toMatchObject({ code: 'BAD_CONFIG' })
    await expect(startCore({ ...QUIET, dataDir })).rejects.toMatchObject({ code: 'BAD_CONFIG' })
    await expect(startCore({ ...QUIET, dataDir, dbKey: randomKey(), passphrase: 'pw' })).rejects.toMatchObject({
      code: 'BAD_CONFIG',
    })
  })
})
