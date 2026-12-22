import { inspect } from 'node:util'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROUTES, routePath } from '@aide/shared'
import Database from 'better-sqlite3-multiple-ciphers'
import { describe, expect, it } from 'vitest'
import { migrate } from '../../src/db/migrate.js'
import { deriveSecretKeys, openStorage, SECRET_PURPOSES } from '../../src/keys.js'
import { createMailStores } from '../../src/mail/stores/index.js'
import { SecretStore } from '../../src/mail/stores/secrets.js'
import { authed, randomKey, startTestCore, tempDir } from '../helpers.js'
import { mailStores, newMailbox, T0, T1, uuid } from './helpers.js'

const PASSWORD = 'fake-app-password-for-tests'
const TOKEN = 'fake-refresh-token-for-tests'
const UNREADABLE = expect.objectContaining({ code: 'SECRET_UNREADABLE' })

function setup() {
  const s = mailStores()
  const dbKey = Buffer.from(randomKey(), 'hex')
  const secrets = new SecretStore(s.db, deriveSecretKeys(dbKey))
  const a = s.mailboxes.create(newMailbox(), T0).id
  const b = s.mailboxes.create(newMailbox({ address: 'other@atelier.example' }), T0).id
  return { ...s, dbKey, secrets, a, b }
}

describe('SecretStore', () => {
  it('gives back what was stored, by mailbox and purpose', () => {
    const { secrets, a, b } = setup()
    secrets.save(a, 'mail-password', PASSWORD, T0)
    secrets.save(a, 'oauth-refresh-token', TOKEN, T0)
    secrets.save(b, 'mail-password', 'fake-é-密码', T0)
    expect(secrets.read(a, 'mail-password')).toBe(PASSWORD)
    expect(secrets.read(a, 'oauth-refresh-token')).toBe(TOKEN)
    expect(secrets.read(b, 'mail-password')).toBe('fake-é-密码')
    expect(secrets.read(b, 'oauth-refresh-token')).toBeUndefined()
    expect(secrets.has(b, 'oauth-refresh-token')).toBe(false)
  })

  it('replaces and deletes a value, with a new nonce each time', () => {
    const { db, secrets, a } = setup()
    const row = () => db.prepare('SELECT nonce, ciphertext FROM secrets WHERE mailbox_id = ?').get(a) as { nonce: Buffer; ciphertext: Buffer }
    secrets.save(a, 'mail-password', PASSWORD, T0)
    const first = row()
    secrets.save(a, 'mail-password', PASSWORD, T1)
    expect(row().nonce.equals(first.nonce)).toBe(false)
    expect(row().ciphertext.equals(first.ciphertext)).toBe(false)
    expect(secrets.read(a, 'mail-password')).toBe(PASSWORD)
    expect(secrets.delete(a, 'mail-password')).toBe(true)
    expect(secrets.delete(a, 'mail-password')).toBe(false)
    expect(secrets.read(a, 'mail-password')).toBeUndefined()
  })

  it('refuses an empty or oversized value and an unknown mailbox, without echoing the value', () => {
    const { secrets, a } = setup()
    expect(() => secrets.save(a, 'mail-password', '', T0)).toThrow(RangeError)
    expect(() => secrets.save(a, 'mail-password', 'x'.repeat(16 * 1024 + 1), T0)).toThrow(/bytes long/)
    expect(() => secrets.save(uuid(), 'mail-password', PASSWORD, T0)).toThrow(/^FOREIGN KEY constraint failed$/)
  })

  it('does not open with another database key', () => {
    const { db, secrets, a } = setup()
    secrets.save(a, 'mail-password', PASSWORD, T0)
    const other = new SecretStore(db, deriveSecretKeys(Buffer.from(randomKey(), 'hex')))
    expect(() => other.read(a, 'mail-password')).toThrow(UNREADABLE)
  })

  it('does not open once moved to another mailbox', () => {
    const { db, secrets, a, b } = setup()
    secrets.save(a, 'mail-password', PASSWORD, T0)
    db.prepare('UPDATE secrets SET mailbox_id = ?').run(b)
    expect(() => secrets.read(b, 'mail-password')).toThrow(UNREADABLE)
  })

  it('does not open once moved to another purpose, even under the same key', () => {
    const { db, dbKey, secrets, a } = setup()
    secrets.save(a, 'mail-password', PASSWORD, T0)
    db.prepare(`UPDATE secrets SET purpose = 'oauth-refresh-token'`).run()
    expect(() => secrets.read(a, 'oauth-refresh-token')).toThrow(UNREADABLE)
    // The purpose is in the associated data too, not only in the key's label.
    const key = deriveSecretKeys(dbKey)['mail-password']
    const oneKey = new SecretStore(db, { 'mail-password': key, 'oauth-refresh-token': key })
    expect(() => oneKey.read(a, 'oauth-refresh-token')).toThrow(UNREADABLE)
  })

  it.each(['nonce', 'ciphertext', 'tag'])('does not open once its %s was changed', (column) => {
    const { db, secrets, a } = setup()
    secrets.save(a, 'mail-password', PASSWORD, T0)
    const bytes = db.prepare(`SELECT ${column} FROM secrets`).pluck().get() as Buffer
    bytes[0] = (bytes[0] as number) ^ 1
    db.prepare(`UPDATE secrets SET ${column} = ?`).run(bytes)
    let error: unknown
    try {
      secrets.read(a, 'mail-password')
    } catch (e) {
      error = e
    }
    expect(error).toEqual(UNREADABLE)
    expect(inspect(error, { depth: 10 })).not.toContain(PASSWORD)
  })

  it('goes with its mailbox', () => {
    const { db, mailboxes, secrets, a, b } = setup()
    secrets.save(a, 'mail-password', PASSWORD, T0)
    secrets.save(b, 'mail-password', PASSWORD, T0)
    mailboxes.delete(a)
    expect(db.prepare('SELECT mailbox_id FROM secrets').pluck().all()).toEqual([b])
  })

  it('never shows a value or a key when printed, encoded or listed with the rest', () => {
    const { dbKey, secrets, mailboxes, contacts, emails, feedback, a } = setup()
    secrets.save(a, 'mail-password', PASSWORD, T0)
    const shown = [
      inspect(secrets, { depth: 10, showHidden: true }),
      JSON.stringify(secrets),
      inspect(deriveSecretKeys(dbKey), { depth: 10, showHidden: true }),
      JSON.stringify(deriveSecretKeys(dbKey)),
      JSON.stringify([mailboxes.list(), contacts.list(), emails.list(), feedback.list()]),
    ].join('\n')
    expect(shown).not.toContain(PASSWORD)
    for (const purpose of SECRET_PURPOSES) expect(shown).not.toContain(deriveSecretKeys(dbKey)[purpose].export().toString('hex'))
  })
})

describe('sealed values on disk', () => {
  it('do not show in the bytes of a database that is not even encrypted', () => {
    // A plain SQLite file, so that what is checked is the seal and not SQLCipher.
    const file = join(tempDir(), 'plain.db')
    const db = new Database(file)
    db.pragma('foreign_keys = ON')
    migrate(db)
    const id = createMailStores(db).mailboxes.create(newMailbox(), T0).id
    const secrets = new SecretStore(db, deriveSecretKeys(Buffer.from(randomKey(), 'hex')))
    secrets.save(id, 'mail-password', PASSWORD, T0)
    secrets.save(id, 'oauth-refresh-token', TOKEN, T0)
    db.close()
    const bytes = readFileSync(file)
    expect(bytes.includes('camille@atelier.example')).toBe(true)
    for (const value of [PASSWORD, TOKEN]) {
      for (const form of ['utf8', 'utf16le', 'base64', 'hex'] as const) {
        const needle = form === 'utf16le' ? Buffer.from(value, 'utf16le') : Buffer.from(Buffer.from(value).toString(form))
        expect(bytes.includes(needle), form).toBe(false)
      }
    }
  })
})

describe('key derivation', () => {
  it('is stable, and different for each purpose and from the database key', () => {
    // Fixed input and outputs: a change here would lose every stored secret. The expected values
    // were computed with an independent HKDF (Python's hmac).
    const dbKey = Buffer.alloc(32, 1)
    const hex = (keys: ReturnType<typeof deriveSecretKeys>) => SECRET_PURPOSES.map((p) => keys[p].export().toString('hex'))
    expect(hex(deriveSecretKeys(dbKey))).toEqual(['572c48244c7e0a15dbcc95d495544d206db0194c533dba9b83de8e692974dd50', '23c4054d079da797cf834b2e808bb25c82059a76f40912c46b8943aa4165eb45'])
    expect(dbKey.equals(Buffer.alloc(32, 1))).toBe(true)
  })

  it('refuses a key of the wrong length', () => {
    expect(() => deriveSecretKeys(Buffer.alloc(16))).toThrow(expect.objectContaining({ code: 'BAD_CONFIG' }))
  })
})

describe('secrets and the running core', () => {
  it('survive a restart under the same key, and no route or log line shows one', async () => {
    const dataDir = tempDir()
    const dbKey = randomKey()
    const first = await openStorage(dataDir, { dbKey })
    migrate(first.db)
    const id = createMailStores(first.db).mailboxes.create(newMailbox(), T0).id
    new SecretStore(first.db, first.secretKeys).save(id, 'mail-password', PASSWORD, T0)
    first.db.close()

    const lines: string[] = []
    const core = await startTestCore({ dataDir, dbKey, log: (line) => lines.push(line) })
    for (const route of Object.values(ROUTES)) {
      if (route === ROUTES.events) continue
      const res = await fetch(core.base + routePath(route, { id, index: '0' }), authed(core.token))
      expect(await res.text(), route).not.toContain(PASSWORD)
    }
    expect(lines.join('\n')).not.toContain(PASSWORD)
    await core.close()

    const again = await openStorage(dataDir, { dbKey })
    expect(new SecretStore(again.db, again.secretKeys).read(id, 'mail-password')).toBe(PASSWORD)
    again.db.close()
  })

  it('opens nothing with a wrong key', async () => {
    const dataDir = tempDir()
    const { db } = await openStorage(dataDir, { dbKey: randomKey() })
    migrate(db)
    db.close()
    await expect(openStorage(dataDir, { dbKey: randomKey() })).rejects.toMatchObject({ code: 'WRONG_KEY' })
  })
})
