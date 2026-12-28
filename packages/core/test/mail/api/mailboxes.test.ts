// Adding, changing and removing mailboxes through the API, against the scripted IMAP server.
import {
  EmailPageSchema,
  MailboxDeletedSchema,
  MailboxListSchema,
  MailboxSummarySchema,
  MailOverviewSchema,
  MailPresetListSchema,
  MailSettingsSchema,
  MailSignInSchema,
  ROUTES,
  type MailSignIn,
} from '@aide/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { migrate } from '../../../src/db/migrate.js'
import { openStorage } from '../../../src/keys.js'
import type { ConnectMailbox } from '../../../src/mail/connector/index.js'
import { connectTrustingTestCa, startServer } from '../connector/helpers.js'
import { OWN_CLIENT_ID } from '../connector/oauth/helpers.js'
import { uuid } from '../helpers.js'
import { TEST_PASSWORD, TEST_USER, type ImapServerOptions, type Script } from '../imap-server/index.js'
import { callbackUrl, TokenTestServer } from '../imap-server/token-endpoint.js'
import { randomKey, tempDir } from '../../helpers.js'
import { mailCore, mailFrom, onServer, path, type MailCore } from './helpers.js'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/** Rows of a core that was closed. */
async function rowsOf(dataDir: string, dbKey: string) {
  const { db } = await openStorage(dataDir, { dbKey })
  try {
    migrate(db)
    const count = (table: string) => db.prepare(`SELECT count(*) FROM ${table}`).pluck().get()
    return { mailboxes: count('mailboxes'), secrets: count('secrets'), emails: count('emails'), attachments: count('email_attachments') }
  } finally {
    db.close()
  }
}

const list = async (core: MailCore) => (await core.get(ROUTES.mailboxes, MailboxListSchema)).items

describe('adding a mailbox', () => {
  it('gives the presets, and none for a server typed in', async () => {
    const core = await mailCore()
    const { items } = await core.get(ROUTES.mailPresets, MailPresetListSchema)
    expect(items.map((p) => [p.provider, p.signInMode, p.server === null])).toEqual([
      ['outlook', 'oauth', false],
      ['gmail', 'password', false],
      ['fastmail', 'password', false],
      ['icloud', 'password', false],
      ['other', 'password', true],
    ])
  })

  it('tries the connection, then saves and syncs, and mail is live', async () => {
    const server = await startServer()
    server.add(mailFrom('Claire <claire@cabinet.example>', 'First'))
    const core = await mailCore({ presets: { gmail: server } })
    await core.send('PATCH', ROUTES.mailSettings, { backfillDays: 7 }, MailSettingsSchema)
    expect(await core.get(ROUTES.mail, MailOverviewSchema)).toMatchObject({ dataMode: 'sample', mailboxes: { total: 0, upToDate: 0 }, lastEmailAt: null })

    const res = await core.call('POST', ROUTES.mailboxes, { provider: 'gmail', address: ` ${TEST_USER} `, password: TEST_PASSWORD })
    const mailbox = await core.json(res, 201, MailboxSummarySchema)
    expect(mailbox).toMatchObject({ provider: 'gmail', address: TEST_USER, signInMode: 'password', host: 'imap.gmail.com', port: 993, security: 'tls', backfillDays: 7, status: { state: 'syncing', lastSyncedAt: null } })
    await core.upToDate(mailbox.id)
    expect(await list(core)).toMatchObject([{ id: mailbox.id, emailCount: 1, lastEmailAt: '2026-12-10T08:00:00.000Z', status: { state: 'up-to-date', lastSyncedAt: expect.any(String) } }])
    expect(await core.get(ROUTES.mail, MailOverviewSchema)).toMatchObject({ dataMode: 'live', mailboxes: { total: 1, upToDate: 1 }, lastEmailAt: '2026-12-10T08:00:00.000Z', needAttention: [] })
    expect(core.socket.events).toContainEqual({ type: 'mail.synced', mailboxId: mailbox.id, newCount: 1 })
    // One connection for the try, one for the sync.
    expect(new Set(server.commands.map((c) => c.connection))).toEqual(new Set([1, 2]))
  })

  it.each<[string, number, ImapServerOptions, { [command: string]: Script }, object]>([
    ['MAIL_WRONG_PASSWORD', 400, {}, {}, { password: 'fake-not-the-one' }],
    ['MAIL_APP_PASSWORD_REQUIRED', 400, {}, { AUTHENTICATE: { reply: 'NO [ALERT] Application-specific password required' } }, {}],
    ['MAIL_IMAP_DISABLED', 400, {}, { AUTHENTICATE: { reply: 'NO [ALERT] Your account is not enabled for IMAP use.' } }, {}],
    // The sign-in went well: only opening the inbox tells.
    ['MAIL_IMAP_DISABLED', 400, {}, { EXAMINE: { reply: 'BAD User is authenticated but not connected.' } }, {}],
    ['MAIL_CERTIFICATE_REFUSED', 502, { certificate: 'expired' }, {}, {}],
    ['MAIL_NO_ENCRYPTION', 502, { security: 'none' }, {}, {}],
    ['MAIL_UNREACHABLE', 502, {}, { AUTHENTICATE: { hang: true } }, {}],
    ['MAIL_UNREACHABLE', 502, {}, { EXAMINE: { drop: true } }, {}],
    ['MAIL_SERVER_ERROR', 502, {}, { EXAMINE: { reply: 'NO Not today' } }, {}],
  ])('answers %s (%i) and saves nothing (%o, %o)', async (code, status, options, script, body) => {
    const [dataDir, dbKey] = [tempDir(), randomKey()]
    const server = await startServer(options)
    for (const [name, what] of Object.entries(script)) server.script(name, what)
    const core = await mailCore({ timeouts: { connect: 1_000 }, core: { dataDir, dbKey } })
    expect(await core.refused(await core.call('POST', ROUTES.mailboxes, onServer(server, body)), status)).toBe(code)
    await core.socket.flush(core)
    expect(core.socket.events).toEqual([])
    expect(await list(core)).toEqual([])
    await server.until(() => server.openConnections === 0)
    await core.close()
    expect(await rowsOf(dataDir, dbKey)).toEqual({ mailboxes: 0, secrets: 0, emails: 0, attachments: 0 })
  })

  it('gives up on a server that is too slow, and says it is unreachable', async () => {
    const server = await startServer()
    server.script('EXAMINE', { hang: true })
    const core = await mailCore({ mail: { connectionTestMs: 200 } })
    expect(await core.refused(await core.call('POST', ROUTES.mailboxes, onServer(server)), 502)).toBe('MAIL_UNREACHABLE')
    expect(await list(core)).toEqual([])
  })

  it('refuses an address already added, whatever its case, without trying it', async () => {
    const server = await startServer()
    const core = await mailCore()
    await core.added(server)
    const signIns = server.signIns.length
    expect(await core.refused(await core.call('POST', ROUTES.mailboxes, onServer(server, { address: TEST_USER.toUpperCase() })), 409)).toBe('CONFLICT')
    expect(server.signIns).toHaveLength(signIns)
    expect(await list(core)).toHaveLength(1)
  })

  it('refuses what is not a host and a port, before any connection', async () => {
    let calls = 0
    const connectMailbox: ConnectMailbox = (options) => {
      calls++
      return connectTrustingTestCa(options)
    }
    const server = await startServer()
    const core = await mailCore({ mail: { connectMailbox } })
    for (const wrong of [
      { host: 'https://mail.example/' }, { host: '/etc/passwd' }, { host: 'mail.example:25' }, { host: '2130706433' }, { host: '' }, { port: 0 }, { port: 65536 }, { port: '993' },
      { security: 'none' }, { url: 'https://mail.example/' }, { address: 'nobody' }, { password: 'fake\r\nA LOGOUT' }, { provider: 'outlook' }, { provider: 'gmail' },
    ]) {
      const res = await core.call('POST', ROUTES.mailboxes, onServer(server, wrong))
      const text = await res.text()
      expect(res.status, JSON.stringify(wrong)).toBe(400)
      expect(text).not.toMatch(/fake/)
    }
    // Not from the address either, where a log could keep it.
    expect((await core.call('POST', `${ROUTES.mailboxes}?password=${encodeURIComponent('fake-in-the-query')}`, onServer(server, { password: undefined }))).status).toBe(400)
    expect(calls).toBe(0)
  })

  it('tries one connection at a time for an address, and three in all', async () => {
    const waiting: (() => void)[] = []
    let arrived = () => {}
    // Held until the test lets them go.
    const connectMailbox: ConnectMailbox = async (options) => {
      await new Promise<void>((resolve) => {
        waiting.push(resolve)
        arrived()
      })
      return connectTrustingTestCa(options)
    }
    const until = async (n: number) => {
      while (waiting.length < n) await new Promise<void>((resolve) => (arrived = resolve))
    }
    const server = await startServer()
    const core = await mailCore({ mail: { connectMailbox } })
    const add = (address: string) => core.call('POST', ROUTES.mailboxes, onServer(server, { address }))
    const first = add('a@atelier.example')
    await until(1)
    expect(await core.refused(await add('A@atelier.example'), 429)).toBe('MAIL_TEST_IN_PROGRESS')
    const others = [add('b@atelier.example'), add('c@atelier.example')]
    await until(3)
    expect(await core.refused(await add('d@atelier.example'), 429)).toBe('MAIL_TEST_IN_PROGRESS')
    expect(waiting).toHaveLength(3)
    for (const go of waiting) go()
    // This server knows neither of the three.
    for (const res of await Promise.all([first, ...others])) expect(await core.refused(res, 400)).toBe('MAIL_WRONG_PASSWORD')
    // Room again.
    const again = add('a@atelier.example')
    await until(4)
    waiting[3]?.()
    expect((await again).status).toBe(400)
  })

  it('saves nothing when the request is given up during the try', async () => {
    const server = await startServer()
    server.script('EXAMINE', { hang: true })
    const core = await mailCore()
    const gone = new AbortController()
    const request = fetch(core.base + ROUTES.mailboxes, {
      method: 'POST', signal: gone.signal, headers: { Authorization: `Bearer ${core.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(onServer(server)),
    })
    await server.until(() => server.commands.some((c) => c.name === 'EXAMINE'))
    gone.abort()
    await expect(request).rejects.toThrow()
    await server.until(() => server.openConnections === 0)
    expect(await list(core)).toEqual([])
    // The address is free to be tried again.
    await vi.waitFor(async () => expect((await core.call('POST', ROUTES.mailboxes, onServer(server))).status).toBe(201), { interval: 5, timeout: 10_000 })
  })

  it('ends a try under way when the core stops', async () => {
    const [dataDir, dbKey] = [tempDir(), randomKey()]
    const server = await startServer()
    server.script('EXAMINE', { hang: true })
    const core = await mailCore({ core: { dataDir, dbKey } })
    const request = core.call('POST', ROUTES.mailboxes, onServer(server)).catch(() => undefined)
    await server.until(() => server.commands.some((c) => c.name === 'EXAMINE'))
    await core.close()
    await request
    expect(await rowsOf(dataDir, dbKey)).toMatchObject({ mailboxes: 0, secrets: 0 })
  })

  it('connects to nothing when mail is switched off', async () => {
    const server = await startServer()
    const core = await mailCore({ core: { mail: false } })
    expect(await core.refused(await core.call('POST', ROUTES.mailboxes, onServer(server)), 502)).toBe('MAIL_UNREACHABLE')
    expect(server.commands).toEqual([])
  })
})

describe('changing a mailbox', () => {
  it('takes a new password once it works, and syncs again', async () => {
    const server = await startServer()
    const core = await mailCore()
    const { id } = await core.added(server)
    // The user changed it at the provider.
    ;(server.options as { password: string }).password = 'fake-new-password'
    server.dropAll()
    // "Try now", in the wait before a retry.
    await core.socket.until((e) => e.type === 'mailbox.status' && e.status?.state === 'cannot-connect')
    await core.call('POST', path(ROUTES.mailboxSync, id))
    await core.socket.until((e) => e.type === 'mailbox.status' && e.status?.state === 'sign-in-needed')
    expect(await core.get(ROUTES.mail, MailOverviewSchema)).toMatchObject({ mailboxes: { total: 1, upToDate: 0 }, needAttention: [{ id, status: { state: 'sign-in-needed', error: 'wrong-password' } }] })

    // How far back to read can change, and that sends the refused password to nobody.
    const tried = server.signIns.length
    await core.send('PATCH', path(ROUTES.mailbox, id), { backfillDays: 90 }, MailboxSummarySchema)
    expect(await core.refused(await core.call('PATCH', path(ROUTES.mailbox, id), { password: 'fake-still-wrong' }), 400)).toBe('MAIL_WRONG_PASSWORD')
    expect(server.signIns.slice(tried).map((s) => s.secret)).toEqual(['fake-still-wrong'])
    expect((await list(core))[0]?.status.state).toBe('sign-in-needed')

    core.socket.clear()
    const saved = await core.send('PATCH', path(ROUTES.mailbox, id), { password: 'fake-new-password' }, MailboxSummarySchema)
    expect(saved).toMatchObject({ id, backfillDays: 90 })
    await core.upToDate(id)
    expect(server.signIns.at(-1)?.secret).toBe('fake-new-password')
  })

  it('never sends the stored password to another server', async () => {
    const [server, other] = [await startServer(), await startServer({ password: 'fake-other-password' })]
    const core = await mailCore()
    const { id } = await core.added(server)
    const route = path(ROUTES.mailbox, id)
    for (const patch of [{ host: 'elsewhere.example' }, { port: other.port }, { security: 'starttls' }, { host: other.host, port: other.port }]) {
      expect(await core.refused(await core.call('PATCH', route, patch), 400)).toBe('BAD_REQUEST')
    }
    expect(await core.refused(await core.call('PATCH', route, { port: other.port, password: 'fake-wrong' }), 400)).toBe('MAIL_WRONG_PASSWORD')
    expect(await list(core)).toMatchObject([{ port: server.port }])
    core.socket.clear()
    expect(await core.send('PATCH', route, { port: other.port, password: 'fake-other-password' }, MailboxSummarySchema)).toMatchObject({ port: other.port })
    await core.upToDate(id)
    expect(other.signIns.map((s) => s.secret)).not.toContain(TEST_PASSWORD)
  })

  it('reads further back when asked, and fetches nothing twice', async () => {
    const server = await startServer()
    for (const [subject, date] of [['Old', '2026-10-20'], ['Recent', '2026-12-09']] as const) {
      server.add(mailFrom('Claire <claire@cabinet.example>', subject), { receivedAt: new Date(`${date}T08:00:00Z`) })
    }
    const core = await mailCore()
    const { id } = await core.added(server)
    expect((await list(core))[0]?.emailCount).toBe(1)
    core.socket.clear()
    await core.send('PATCH', path(ROUTES.mailbox, id), { backfillDays: 90 }, MailboxSummarySchema)
    await core.upToDate(id)
    expect((await core.get(ROUTES.emails, EmailPageSchema)).items.map((e) => e.subject)).toEqual(['Recent', 'Old'])
    expect(core.socket.events).toContainEqual({ type: 'mail.synced', mailboxId: id, newCount: 1 })
    // Fewer days take nothing away. The same value changes nothing.
    core.socket.clear()
    await core.send('PATCH', path(ROUTES.mailbox, id), { backfillDays: 7 }, MailboxSummarySchema)
    await core.upToDate(id)
    expect((await list(core))[0]).toMatchObject({ emailCount: 2, backfillDays: 7 })
    await core.socket.flush(core)
    core.socket.clear()
    await core.send('PATCH', path(ROUTES.mailbox, id), { backfillDays: 7 }, MailboxSummarySchema)
    await core.socket.flush(core)
    expect(core.socket.events).toEqual([])
  })

  it('refuses a server for a preset, and what is not in the contract', async () => {
    const server = await startServer()
    const core = await mailCore({ presets: { fastmail: server } })
    const { id } = await core.send('POST', ROUTES.mailboxes, { provider: 'fastmail', address: TEST_USER, password: TEST_PASSWORD }, MailboxSummarySchema, 201)
    const tried = server.signIns.length
    expect(await core.refused(await core.call('PATCH', path(ROUTES.mailbox, id), { host: 'evil.example', password: TEST_PASSWORD }), 409)).toBe('CONFLICT')
    for (const patch of [{}, { address: 'x@y.example', password: 'fake-x' }, { backfillDays: 31 }]) {
      expect(await core.refused(await core.call('PATCH', path(ROUTES.mailbox, id), patch), 400)).toBe('BAD_REQUEST')
    }
    expect(server.signIns.filter((s) => s.secret !== TEST_PASSWORD)).toEqual([])
    expect(tried).toBeGreaterThan(0)
  })
})

describe('sync now', () => {
  it('asks one mailbox or all of them at once', async () => {
    const server = await startServer()
    const core = await mailCore()
    const { id } = await core.added(server)
    for (const route of [ROUTES.mailSync, path(ROUTES.mailboxSync, id)]) {
      const searches = server.commands.filter((c) => c.name === 'UID SEARCH').length
      expect((await core.call('POST', route)).status).toBe(204)
      await server.until(() => server.commands.filter((c) => c.name === 'UID SEARCH').length > searches)
      await server.untilIdle()
    }
    expect((await core.call('POST', path(ROUTES.mailboxSync, uuid()))).status).toBe(404)
  })
})

describe('removing a mailbox', () => {
  it('asks to confirm, then deletes its mail and its secret, and says so', async () => {
    const [dataDir, dbKey] = [tempDir(), randomKey()]
    const server = await startServer()
    server.addFixture('attachments')
    const core = await mailCore({ core: { dataDir, dbKey } })
    const { id } = await core.added(server)
    const [email] = (await core.get(ROUTES.emails, EmailPageSchema)).items
    expect(await core.refused(await core.call('DELETE', path(ROUTES.mailbox, id)), 400)).toBe('CONFIRMATION_REQUIRED')
    expect(await list(core)).toHaveLength(1)
    await core.socket.flush(core)
    core.socket.clear()

    // Asked twice at once: one does it.
    const answers = await Promise.all([1, 2].map(() => core.call('DELETE', `${path(ROUTES.mailbox, id)}?confirm=true`)))
    expect(answers.map((r) => r.status).sort()).toEqual([200, 404])
    expect(await core.json(answers.find((r) => r.status === 200) as Response, 200, MailboxDeletedSchema)).toEqual({ mailboxId: id, emailsDeleted: 1 })
    await core.socket.flush(core)
    expect(core.socket.events).toEqual([
      { type: 'mailbox.status', mailboxId: id, status: null },
      { type: 'mail.changed', mailboxIds: [id] },
    ])
    await server.until(() => server.openConnections === 0)
    expect(await list(core)).toEqual([])
    expect(await core.get(ROUTES.emails, EmailPageSchema)).toMatchObject({ items: [], total: 0 })
    expect((await core.call('GET', path(ROUTES.email, email?.id as string))).status).toBe(404)
    expect((await core.call('PATCH', path(ROUTES.mailbox, id), { backfillDays: 7 })).status).toBe(404)
    expect((await core.get(ROUTES.mail, MailOverviewSchema)).dataMode).toBe('sample')
    await core.close()
    expect(await rowsOf(dataDir, dbKey)).toEqual({ mailboxes: 0, secrets: 0, emails: 0, attachments: 0 })
  })
})

describe('the Outlook sign-in', () => {
  async function outlook(applicationId?: string) {
    const microsoft = await TokenTestServer.start()
    cleanups.push(() => microsoft.close())
    const server = await startServer({ accessTokens: microsoft.accessTokens })
    server.add(mailFrom('Claire <claire@cabinet.example>', 'First'))
    const core = await mailCore({ presets: { outlook: server }, microsoft, ...(applicationId !== undefined && { applicationId }) })
    const start = (body: object) => core.call('POST', ROUTES.mailSignIns, { provider: 'outlook', ...body })
    const started = async (body: object) => {
      const signIn = await core.json(await start(body), 201, MailSignInSchema)
      if (signIn.state !== 'waiting') expect.fail(signIn.state)
      return signIn
    }
    const get = (id: string) => core.get(path(ROUTES.mailSignIn, id), MailSignInSchema)
    /** As the interface does: asks until it is over. */
    const ended = (id: string): Promise<MailSignIn> =>
      vi.waitFor(async () => {
        const signIn = await get(id)
        if (signIn.state === 'waiting') throw new Error('still waiting')
        return signIn
      }, { interval: 5, timeout: 10_000 })
    return { microsoft, server, core, start, started, get, ended }
  }

  it('adds a mailbox that syncs, and signs in to it again', async () => {
    const { microsoft, server, core, start, started, get, ended } = await outlook()
    const signIn = await started({ address: TEST_USER })
    expect(await get(signIn.id)).toEqual(signIn)
    await fetch(microsoft.authorize(signIn.authorizeUrl))
    const done = await ended(signIn.id)
    if (done.state !== 'done') expect.fail(JSON.stringify(done))
    const id = done.mailboxId
    await core.upToDate(id)
    expect(await list(core)).toMatchObject([{ id, provider: 'outlook', signInMode: 'oauth', address: TEST_USER, emailCount: 1 }])
    expect(await core.refused(await start({ address: TEST_USER }), 409)).toBe('CONFLICT')
    // It has no password to change.
    expect(await core.refused(await core.call('PATCH', path(ROUTES.mailbox, id), { password: 'fake-password' }), 409)).toBe('CONFLICT')

    // Another application id: every token is worth nothing, and the mail stays.
    core.socket.clear()
    expect(await core.send('PATCH', ROUTES.mailSettings, { microsoftClientId: OWN_CLIENT_ID }, MailSettingsSchema)).toEqual({ backfillDays: 30, microsoftClientId: OWN_CLIENT_ID })
    await core.socket.until((e) => e.type === 'mailbox.status' && e.status?.state === 'sign-in-needed')
    expect(await list(core)).toMatchObject([{ status: { state: 'sign-in-needed', error: 'sign-in-expired' }, emailCount: 1 }])
    core.socket.clear()
    const again = await started({ mailboxId: id })
    expect(new URL(again.authorizeUrl).searchParams.get('client_id')).toBe(OWN_CLIENT_ID)
    await fetch(microsoft.authorize(again.authorizeUrl))
    expect(await ended(again.id)).toEqual({ id: again.id, state: 'done', mailboxId: id })
    await core.upToDate(id)
    expect(await list(core)).toHaveLength(1)
    await server.untilIdle()

    // Removed, its tokens go too.
    await core.send('DELETE', `${path(ROUTES.mailbox, id)}?confirm=true`, undefined, MailboxDeletedSchema)
    expect(await core.refused(await start({ mailboxId: id }), 404)).toBe('NOT_FOUND')
  })

  it('is cancelled by the user, on Microsoft’s page or in Aide', async () => {
    const { core, started, ended } = await outlook()
    const refused = await started({ address: TEST_USER })
    await fetch(callbackUrl(refused.authorizeUrl, { error: 'access_denied' }))
    expect(await ended(refused.id)).toEqual({ id: refused.id, state: 'failed', error: 'cancelled' })
    const waiting = await started({ address: TEST_USER })
    expect(await core.json(await core.call('DELETE', path(ROUTES.mailSignIn, waiting.id)), 200, MailSignInSchema)).toEqual({ id: waiting.id, state: 'failed', error: 'cancelled' })
    await expect(fetch(callbackUrl(waiting.authorizeUrl, { code: 'fake-late' }))).rejects.toThrow()
    expect(await list(core)).toEqual([])
    for (const method of ['GET', 'DELETE']) expect((await core.call(method, path(ROUTES.mailSignIn, uuid()))).status).toBe(404)
  })

  it('keeps one waiting for an address, and three in all', async () => {
    const { get, started } = await outlook()
    const ids: string[] = []
    for (const address of ['a@o.example', 'A@o.example', 'b@o.example', 'c@o.example', 'd@o.example']) ids.push((await started({ address })).id)
    expect((await Promise.all(ids.map(get))).map((s) => s.state)).toEqual(['failed', 'failed', 'waiting', 'waiting', 'waiting'])
  })

  it('needs an application id', async () => {
    const { core, start } = await outlook('00000000-0000-0000-0000-000000000000')
    expect(await core.refused(await start({ address: TEST_USER }), 409)).toBe('MAIL_APPLICATION_ID_MISSING')
    expect(await core.refused(await core.call('PATCH', ROUTES.mailSettings, { microsoftClientId: 'not-a-guid' }), 400)).toBe('BAD_REQUEST')
    await core.send('PATCH', ROUTES.mailSettings, { microsoftClientId: OWN_CLIENT_ID }, MailSettingsSchema)
    expect((await start({ address: TEST_USER })).status).toBe(201)
    expect(await core.send('PATCH', ROUTES.mailSettings, { microsoftClientId: null }, MailSettingsSchema)).toMatchObject({ microsoftClientId: null })
    expect(await core.refused(await start({ address: TEST_USER }), 409)).toBe('MAIL_APPLICATION_ID_MISSING')
  })

  it('does not sign in with Microsoft to a mailbox that has a password', async () => {
    const { core, start } = await outlook()
    const { id } = await core.added(await startServer())
    expect(await core.refused(await start({ mailboxId: id }), 404)).toBe('NOT_FOUND')
    for (const body of [{}, { address: TEST_USER, mailboxId: id }, { address: TEST_USER, url: 'https://x.example' }]) expect((await start(body)).status).toBe(400)
  })
})
