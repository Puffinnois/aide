// The sync as startCore runs it.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { EventSchema, MICROSOFT_AUTHORIZE_URL, ROUTES, type CoreEvent } from '@aide/shared'
import { afterEach, describe, expect, it } from 'vitest'
import { migrate } from '../../../src/db/migrate.js'
import { openStorage } from '../../../src/keys.js'
import type { ConnectMailbox } from '../../../src/mail/connector/index.js'
import { createMailStores } from '../../../src/mail/stores/index.js'
import { SecretStore } from '../../../src/mail/stores/secrets.js'
import { authed, randomKey, startTestCore, tempDir } from '../../helpers.js'
import { connectTrustingTestCa, startServer } from '../connector/helpers.js'
import { CLIENT_ID } from '../connector/oauth/helpers.js'
import { newMailbox } from '../helpers.js'
import { TEST_PASSWORD, TEST_USER, type ImapTestServer } from '../imap-server/index.js'
import { TokenTestServer } from '../imap-server/token-endpoint.js'
import { caCsv } from '../../money/import/helpers.js'
import { BANK, withFiles } from '../triage/helpers.js'
import { message } from './helpers.js'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/** The database of a core that is not running. */
async function withStorage<T>(dataDir: string, dbKey: string, body: (s: ReturnType<typeof createMailStores> & { secrets: SecretStore }) => T): Promise<T> {
  const { db, secretKeys } = await openStorage(dataDir, { dbKey })
  try {
    migrate(db)
    return body({ ...createMailStores(db), secrets: new SecretStore(db, secretKeys) })
  } finally {
    db.close()
  }
}

const addMailbox = (dataDir: string, dbKey: string, server: ImapTestServer) =>
  withStorage(dataDir, dbKey, ({ mailboxes, secrets }) => {
    const now = new Date().toISOString()
    const { id } = mailboxes.create(newMailbox({ address: TEST_USER, host: server.host, port: server.port }), now)
    secrets.save(id, 'mail-password', TEST_PASSWORD, now)
    return id
  })

const recent = () => ({ receivedAt: new Date(Date.now() - 60_000) })

describe('startCore', () => {
  it('syncs its mailboxes, with a password and with Microsoft, says so, and stops cleanly', async () => {
    const [dataDir, dbKey] = [tempDir(), randomKey()]
    const microsoft = await TokenTestServer.start()
    cleanups.push(() => microsoft.close())
    const server = await startServer()
    const outlook = await startServer({ user: 'b@atelier.example', accessTokens: microsoft.accessTokens })
    for (const s of [server, outlook]) s.add(message(1), recent())
    const id = await addMailbox(dataDir, dbKey, server)
    microsoft.refreshToken = 'fake-refresh-0-value'
    const outlookId = await withStorage(dataDir, dbKey, ({ mailboxes, secrets }) => {
      const now = new Date().toISOString()
      const m = mailboxes.create(newMailbox({ address: 'b@atelier.example', provider: 'outlook', signInMode: 'oauth', host: outlook.host, port: outlook.port }), now)
      secrets.save(m.id, 'oauth-refresh-token', 'fake-refresh-0-value', now)
      return m.id
    })

    // Held until the test listens, so that it sees every event.
    let go = () => {}
    const listening = new Promise<void>((resolve) => (go = resolve))
    const connectMailbox: ConnectMailbox = async (options) => {
      await listening
      return connectTrustingTestCa(options)
    }
    const log: string[] = []
    const core = await startTestCore({
      dataDir,
      dbKey,
      log: (line) => void log.push(line),
      microsoftFetch: (url, init) => fetch(url, init),
      mail: { connectMailbox, microsoft: { endpoints: { authorize: MICROSOFT_AUTHORIZE_URL, token: microsoft.url }, shippedApplicationId: CLIENT_ID } },
    })
    const events: CoreEvent[] = []
    const ws = new WebSocket(`ws://127.0.0.1:${core.port}${ROUTES.events}?token=${encodeURIComponent(core.token)}`)
    const done = new Promise<void>((resolve) => {
      ws.addEventListener('message', (e) => {
        const event = EventSchema.parse(JSON.parse(String(e.data)))
        events.push(event)
        if (event.type === 'hello') go()
        if (events.filter((x) => x.type === 'mailbox.status' && x.status?.state === 'up-to-date').length === 2) resolve()
      })
    })
    await done
    for (const mailboxId of [id, outlookId]) expect(events).toContainEqual({ type: 'mail.synced', mailboxId, newCount: 1 })
    await core.close()
    for (const s of [server, outlook]) await s.until(() => s.openConnections === 0)

    await withStorage(dataDir, dbKey, ({ emails, mailboxes }) => {
      expect(emails.list().map((e) => e.mailboxId).sort()).toEqual([id, outlookId].sort())
      expect(mailboxes.list().map((m) => m.status.state)).toEqual(['up-to-date', 'up-to-date'])
    })
    expect(log.join('\n')).toContain(`mail ${id}: `)
    expect([...log, JSON.stringify(events)].join('\n')).not.toMatch(/fake-|secretword|@|claire/i)
  })

  it('imports the statement a bank sent, once, whether it then comes through the folder or a restart', async () => {
    const [dataDir, dbKey, folder] = [tempDir(), randomKey(), tempDir()]
    const server = await startServer()
    const bytes = caCsv([{ date: '2026-11-28', label: 'SUPERMARCHE FICTIF', amount: '-42,10' }])
    server.add(withFiles([{ name: 'releve.csv', bytes }]), recent())
    await addMailbox(dataDir, dbKey, server)
    await withStorage(dataDir, dbKey, ({ contacts }) => contacts.put({ kind: 'address', value: BANK }, { role: 'bank' }, new Date().toISOString()))
    const connectMailbox: ConnectMailbox = connectTrustingTestCa
    const options = { dataDir, dbKey, importFolder: folder, watch: { settleMs: 20, rescanMs: 100, debounceMs: 5 }, mail: { connectMailbox } }
    const log: string[] = []
    let isWatched = () => {}
    let isMailed = () => {}
    const watched = new Promise<void>((resolve) => (isWatched = resolve))
    const mailed = new Promise<void>((resolve) => (isMailed = resolve))
    const core = await startTestCore({
      ...options,
      log: (line) => {
        log.push(line)
        if (line === 'mail statement: imported (1 new)') isMailed()
        if (line === 'watch: file imported (0 new)') isWatched()
      },
    })
    await mailed
    writeFileSync(join(folder, 'again.csv'), bytes)
    await watched
    await core.close()
    await (await startTestCore(options)).close()
    await withStorage(dataDir, dbKey, ({ emails }) => {
      expect(emails.list()).toMatchObject([{ triage: { group: 'important', reason: 'sender-bank' }, attachments: [{ statement: { state: 'imported' } }] }])
    })
    expect(log.join('\n')).not.toMatch(/releve|riveline|secretword|supermarche/i)
  })

  it('connects to nothing when mail is switched off', async () => {
    const [dataDir, dbKey] = [tempDir(), randomKey()]
    const server = await startServer()
    let connections = 0
    const received = server.received.bind(server)
    server.received = (command) => {
      connections++
      return received(command)
    }
    await addMailbox(dataDir, dbKey, server)
    const log: string[] = []
    const core = await startTestCore({ dataDir, dbKey, mail: false, log: (line) => void log.push(line) })
    expect((await fetch(core.base + ROUTES.status, authed(core.token))).status).toBe(200)
    await core.close()
    expect([connections, server.openConnections]).toEqual([0, 0])
    expect(log.filter((l) => l.startsWith('mail '))).toEqual([])
  })
})
