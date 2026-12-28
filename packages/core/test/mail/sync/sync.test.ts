// The sync against the scripted server, over TLS. Time is the test's own.
import type { CoreEvent } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { MailConnectorError } from '../../../src/mail/connector/index.js'
import { startServer } from '../connector/helpers.js'
import { TEST_PASSWORD, type ImapTestServer } from '../imap-server/index.js'
import { DAY, daysAgo, expectClean, fill, message, MINUTE, sent, setup, type Setup } from './helpers.js'

const small = { tuning: { batchSize: 4 } }

/** A mailbox synced once, and waiting in IDLE. */
async function synced(count = 3, options: Parameters<typeof setup>[0] = {}, server?: ImapTestServer) {
  const imap = server ?? (await startServer())
  const s = setup(options)
  const uids = fill(imap, count)
  const id = s.addMailbox(imap)
  const sync = s.make()
  sync.start()
  await s.settled(id, imap)
  return { s, server: imap, uids, id, sync }
}

const checks = (server: ImapTestServer) => sent(server, 'UID SEARCH').length

describe('the first read', () => {
  it('reads newest first, in batches, and says how far it is', async () => {
    const server = await startServer()
    const s = setup(small)
    const uids = fill(server, 10)
    const id = s.addMailbox(server)
    const seen: number[][] = []
    s.hooks.onEvent = (e) => void (e.type === 'mail.synced' && seen.push(s.uids(id)))
    s.make().start()
    await s.settled(id, server)

    expect(seen).toEqual([uids.slice(6), uids.slice(2), uids])
    expect(s.events.filter((e) => e.type === 'mail.synced')).toEqual([4, 4, 2].map((newCount) => ({ type: 'mail.synced', mailboxId: id, newCount })))
    const syncing = (done: number) => ({ state: 'syncing', lastSyncedAt: null, progress: { done, total: 10 } })
    expect(s.statuses(id)).toEqual([
      { state: 'syncing', lastSyncedAt: null, progress: null },
      syncing(0), syncing(4), syncing(8), syncing(10),
      { state: 'up-to-date', lastSyncedAt: s.time.now() },
    ])
    expect(s.mailboxes.cursor(id)).toEqual({ uidValidity: 1000, lastUid: uids.at(-1) })
    expect(s.mailboxes.backfilledAt(id)).toBe(s.time.now())
    expect(s.emails.list()[0]).toMatchObject({ subject: 'Secretword subject 10', triage: { group: 'unsorted', stage: null } })
    expectClean(s, server)
  })

  it('stops at the start of the window, to the second', async () => {
    const server = await startServer()
    const s = setup()
    server.add(message('old'), { receivedAt: daysAgo(60) })
    // The same day as the edge for the server, and listed by it.
    const before = server.add(message('before'), { receivedAt: daysAgo(30, -1000) })
    const edge = server.add(message('edge'), { receivedAt: daysAgo(30) })
    const id = s.addMailbox(server)
    s.make().start()
    await s.settled(id, server)
    expect(s.uids(id)).toEqual([edge])
    expect(sent(server, 'UID SEARCH').some((c) => c.args.includes('SINCE 20-Nov-2026'))).toBe(true)
    expect(s.statuses(id).find((x) => x.state === 'syncing' && x.progress?.done === 2)).toBeDefined()
    // Nothing of the older ones but, on the edge, the headers.
    const texts = sent(server, 'UID FETCH').filter((c) => c.args.includes('PEEK[1]'))
    expect(texts.every((c) => !c.args.includes(String(before)))).toBe(true)
  })

  it('says which images are placed in the text', async () => {
    const server = await startServer()
    const s = setup()
    server.addFixture('nested', { receivedAt: daysAgo(1) })
    const id = s.addMailbox(server)
    s.make().start()
    await s.settled(id, server)
    expect(s.emails.list()[0]?.attachments.map((a) => [a.name, a.inline])).toEqual([['logo.png', true], [null, false], ['plans étage.pdf', false]])
  })

  it('takes an empty inbox, and then its first message', async () => {
    const { s, server, id } = await synced(0)
    expect(s.mailboxes.cursor(id)?.lastUid).toBe(100)
    const uid = server.add(message(1))
    await s.until(() => s.uids(id).length === 1)
    expect(s.uids(id)).toEqual([uid])
  })
})

describe('a restart resumes exactly', () => {
  /** What an uninterrupted run stores. */
  async function whole() {
    const { s, id } = await synced(10, small)
    return s.rows(id)
  }

  /** Runs until `cut` ends the first attempt, then again to the end, a message having come meanwhile. */
  async function resumed(cut: (at: { s: Setup; server: ImapTestServer; sync: ReturnType<Setup['make']> }) => Promise<void>) {
    const server = await startServer()
    const s = setup(small)
    fill(server, 10)
    const id = s.addMailbox(server)
    const first = s.make()
    first.start()
    await cut({ s, server, sync: first })
    await first.stop()
    const late = server.add(message('late'), { receivedAt: new Date(s.time.now()) })
    const again = s.make()
    s.events.length = 0
    again.start()
    await s.settled(id, server)
    expect(s.uids(id)).toContain(late)
    expect(s.mailboxes.cursor(id)?.lastUid).toBe(late)
    expectClean(s, server)
    await again.stop()
    return s.rows(id).filter((r) => r['uid'] !== late)
  }

  it('after a stop at each command the server gets', async () => {
    const expected = await whole()
    const { server } = await synced(10, small)
    const total = server.commands.length
    expect(total).toBeGreaterThan(12)
    for (let n = 1; n <= total; n++) {
      const got = await resumed(async ({ server: imap }) => imap.until(() => imap.commands.length >= n))
      expect(got, `stopped at command ${n}`).toEqual(expected)
    }
  })

  it('after a stop at each event, batch ends included', async () => {
    const expected = await whole()
    const { s: model } = await synced(10, small)
    for (let n = 1; n <= model.events.length; n++) {
      const got = await resumed(async ({ s, sync }) => {
        await new Promise<void>((resolve) => {
          let count = 0
          s.hooks.onEvent = () => {
            // Inside the sync's own code: the next line it runs finds itself stopped.
            if (++count === n) void sync.stop().then(resolve)
          }
        })
        s.hooks.onEvent = undefined
      })
      expect(got, `stopped at event ${n}`).toEqual(expected)
    }
  })

  it('after a cut in the middle of each fetch', async () => {
    const expected = await whole()
    const { server: model } = await synced(10, small)
    const fetches = sent(model, 'UID FETCH').length
    expect(fetches).toBe(6)
    for (let n = 0; n < fetches; n++) {
      for (const afterBytes of [1, 40, 100]) {
        const server = await startServer()
        const s = setup(small)
        fill(server, 10)
        const id = s.addMailbox(server)
        s.make().start()
        if (n > 0) await server.until(() => sent(server, 'UID FETCH').length >= n)
        server.script('UID FETCH', { drop: true, afterBytes })
        // The same sync, by itself: a lost connection, a wait, a new one.
        await s.untilState(id, 'cannot-connect')
        expect(s.status(id)).toMatchObject({ error: 'unreachable' })
        s.time.advance(10_000)
        await s.settled(id, server)
        expect(s.rows(id), `cut fetch ${n} after ${afterBytes} bytes`).toEqual(expected)
        expect(s.events.reduce((sum, e) => sum + (e.type === 'mail.synced' ? e.newCount : 0), 0)).toBe(10)
      }
    }
  })
})

describe('staying in sync', () => {
  it('gets new mail through IDLE, whatever its date', async () => {
    const { s, server, id, uids } = await synced()
    s.events.length = 0
    s.time.advance(MINUTE)
    const uid = server.add(message('moved in'), { receivedAt: daysAgo(400) })
    await s.until(() => s.events.some((e) => e.type === 'mailbox.status'))
    expect(s.uids(id)).toEqual([...uids, uid])
    // No detour through "syncing" for one message.
    expect(s.events).toEqual([
      { type: 'mail.synced', mailboxId: id, newCount: 1 },
      { type: 'mailbox.status', mailboxId: id, status: { state: 'up-to-date', lastSyncedAt: s.time.now() } },
    ] satisfies CoreEvent[])
    await server.untilIdle()
    const texts = sent(server, 'UID FETCH').at(-1)?.args
    expect(texts).toContain(`${uid} `)
    expectClean(s, server)
  })

  it('sends IDLE again before a server would end it, and asks by itself every 15 minutes', async () => {
    const { s, server, id } = await synced()
    expect(s.time.waits).toEqual([9 * MINUTE, 15 * MINUTE])
    const before = checks(server)
    s.time.advance(9 * MINUTE)
    await server.until(() => sent(server, 'IDLE').length === 2)
    expect(checks(server)).toBe(before)
    s.time.advance(6 * MINUTE)
    await server.until(() => sent(server, 'IDLE').length === 3)
    // What is new, and what is gone.
    expect(checks(server)).toBe(before + 2)
    expect(s.status(id)).toEqual({ state: 'up-to-date', lastSyncedAt: s.time.now() })
    expect(server.signIns).toHaveLength(1)
  })

  it('gets new mail through the poll when the server has no IDLE', async () => {
    const server = await startServer({ capabilities: ['IMAP4rev1', 'AUTH=PLAIN'] })
    const { s, id, uids } = await synced(3, {}, server)
    await server.until(() => server.commands.at(-1)?.name === 'NOOP')
    const uid = server.add(message('polled'))
    s.time.advance(15 * MINUTE)
    await s.until(() => s.uids(id).includes(uid))
    expect(s.uids(id)).toEqual([...uids, uid])
    expect(sent(server, 'IDLE')).toEqual([])
    expectClean(s, server)
  })

  it('finds by the poll what IDLE never said, and does not lose what the server lists but does not give', async () => {
    const { s, server, id } = await synced()
    server.script('NOOP', { reply: 'OK Nothing' }, 2)
    server.script('IDLE', { reply: 'OK Done' })
    s.time.advance(9 * MINUTE)
    await server.until(() => sent(server, 'IDLE').length === 2)
    // Never announced on this connection, so not fetched on it either.
    const uid = server.add(message('silent'))
    s.time.advance(6 * MINUTE)
    await s.untilState(id, 'cannot-connect')
    expect(s.status(id)).toMatchObject({ error: 'server-error' })
    expect(s.mailboxes.cursor(id)?.lastUid).toBe(uid - 1)
    s.time.advance(10_000)
    await s.settled(id, server)
    expect(s.uids(id)).toContain(uid)
  })

  it('checks at once when asked, one mailbox or all', async () => {
    const { s, server, id, sync } = await synced()
    const before = checks(server)
    expect(sync.syncNow(id)).toBe(true)
    await server.until(() => checks(server) === before + 2)
    await server.until(() => sent(server, 'IDLE').length === 2)
    sync.syncNow()
    await server.until(() => checks(server) === before + 4)
    expect(sync.syncNow('nobody')).toBe(false)
    expect(sync.status()).toEqual([{ mailboxId: id, status: s.status(id) }])
  })
})

describe('mail that leaves the inbox', () => {
  it('is marked gone when IDLE reports it, and kept', async () => {
    const { s, server, id, uids } = await synced()
    const gone = s.emailId(id, uids[1]!)
    s.events.length = 0
    server.expunge(uids[1]!)
    await s.until(() => s.events.some((e) => e.type === 'mail.changed'))
    expect(s.events[0]).toEqual({ type: 'mail.changed', mailboxIds: [id] })
    expect(s.uids(id)).toEqual([uids[0], uids[2]])
    expect(s.emails.get(gone)).toMatchObject({ status: 'gone', text: expect.stringContaining('Secretword') })
    expect(s.emails.list().map((e) => e.id)).not.toContain(gone)
  })

  it('is found by the poll when nothing reported it, and at the next start', async () => {
    const { s, server, id, uids, sync } = await synced(4)
    // The server's word on this one is lost.
    server.script('NOOP', { reply: 'OK Nothing' })
    server.script('IDLE', { reply: 'OK Done' })
    s.time.advance(9 * MINUTE)
    await server.until(() => sent(server, 'IDLE').length === 2)
    server.expunge(uids[0]!)
    s.time.advance(6 * MINUTE)
    await s.until(() => s.uids(id).length === 3)

    await sync.stop()
    server.expunge(uids[1]!)
    s.make().start()
    await s.until(() => s.uids(id).length === 2)
    expect(s.uids(id)).toEqual(uids.slice(2))
  })

  it('is not gone for being older than the window', async () => {
    const { s, server, id, uids, sync } = await synced()
    await sync.stop()
    s.time.advance(90 * DAY)
    s.make().start()
    await s.settled(id, server)
    expect(s.uids(id)).toEqual(uids)
  })
})

describe('another UID validity', () => {
  it('recognises what is stored, and marks gone what is not there any more', async () => {
    const server = await startServer()
    const s = setup(small)
    const at = (hours: number) => ({ receivedAt: new Date(Date.parse(s.time.now()) - hours * 60 * MINUTE) })
    const plain = fill(server, 5)
    // Copies of one message, one of which the user handled; and messages with no Message-ID.
    const twice = [server.add(message('twice'), at(9)), server.add(message('twice'), at(9))]
    const noId = server.add(message('no id', { id: null }), at(8))
    const noIdTwin = server.add(message('no id', { id: null, date: 'Fri, 11 Dec 2026 08:00:00 +0000' }), at(7))
    const noDate = server.add(message('no date', { id: null, date: null }), at(6))
    const id = s.addMailbox(server)
    const sync = s.make()
    sync.start()
    await s.settled(id, server)
    const ids = new Map([...plain, ...twice, noId, noIdTwin, noDate].map((uid) => [uid, s.emailId(id, uid)]))
    const of = (uid: number) => ids.get(uid) as string
    for (const uid of [plain[1]!, noId, noDate]) s.emails.setHandled(of(uid), true, s.time.now())
    const corrected = { stage: 1, group: 'important', reason: 'shown-by-user', category: null } as const
    s.emails.setTriage(of(noIdTwin), corrected)
    await sync.stop()

    server.expunge(plain[0]!)
    const before = server.uids
    server.resetUids(2000)
    const fresh = server.add(message('new'), at(0))
    s.events.length = 0
    s.time.advance(DAY)
    const fetched = sent(server, 'UID FETCH').length
    s.make().start()
    await s.settled(id, server)

    before.forEach((old, i) => {
      if (!twice.includes(old)) expect(s.emailId(id, i + 1), `message ${old}`).toBe(of(old))
    })
    // Two copies stay two.
    expect(new Set(twice.map((old) => s.emailId(id, before.indexOf(old) + 1)))).toEqual(new Set(twice.map(of)))
    expect(s.rows(id)).toHaveLength(ids.size + 1)
    expect(s.emails.get(of(plain[0]!))?.status).toBe('gone')
    for (const uid of [plain[1]!, noId, noDate]) expect(s.emails.get(of(uid))?.status).toBe('handled')
    expect(s.emails.get(of(noIdTwin))).toMatchObject({ status: 'open', triage: corrected })
    expect(s.uids(id)).toContain(fresh)
    expect(s.mailboxes.cursor(id)).toEqual({ uidValidity: 2000, lastUid: fresh })
    expect(s.events).toContainEqual({ type: 'mail.changed', mailboxIds: [id] })
    expect(s.events.filter((e) => e.type === 'mail.synced')).toEqual([{ type: 'mail.synced', mailboxId: id, newCount: 1 }])
    // The text of the new one alone.
    expect(sent(server, 'UID FETCH').slice(fetched).filter((c) => c.args.includes('PEEK[1]'))).toHaveLength(1)
    expectClean(s, server)
  })

  it('takes no other message without a Message-ID for the stored one', async () => {
    const server = await startServer()
    const s = setup()
    const receivedAt = new Date(s.time.now())
    server.add(message('a', { id: null }), { receivedAt })
    server.add(message('b', { id: null, date: null }), { receivedAt })
    const id = s.addMailbox(server)
    const sync = s.make()
    sync.start()
    await s.settled(id, server)
    await sync.stop()
    for (const uid of server.uids) server.expunge(uid)
    server.resetUids(2000)
    // Another date; another time of arrival, with no date; and one with an id.
    server.add(message('a', { id: null, date: 'Thu, 10 Dec 2026 08:00:01 +0000' }), { receivedAt })
    server.add(message('b', { id: null, date: null }), { receivedAt: new Date(Date.parse(s.time.now()) - MINUTE) })
    server.add(message('a'), { receivedAt })
    s.make().start()
    await s.settled(id, server)
    expect(s.rows(id).map((r) => r['gone'])).toEqual([1, 1, 0, 0, 0])
  })

  it('is read again exactly after a stop at each event', async () => {
    for (let n = 1; ; n++) {
      const { s, server, id, sync } = await synced(10, small)
      const ids = s.emails.list({}, { limit: 50 }).map((e) => e.id).sort()
      await sync.stop()
      server.expunge(server.uids[4]!)
      server.resetUids(2000, 7)
      const second = s.make()
      let count = 0
      const stopped = new Promise<boolean>((resolve) => {
        s.hooks.onEvent = (e) => {
          if (++count === n) void second.stop().then(() => resolve(true))
          else if (e.type === 'mailbox.status' && e.status?.state === 'up-to-date') resolve(false)
        }
      })
      second.start()
      const cut = await stopped
      s.hooks.onEvent = undefined
      await second.stop()
      s.make().start()
      await s.settled(id, server)
      expect(s.uids(id), `stopped at event ${n}`).toEqual(server.uids)
      expect((s.db.prepare('SELECT id FROM emails ORDER BY id').pluck().all() as string[])).toEqual(ids)
      if (!cut) break
    }
  })

  it('leaves alone an email older than the window, and one a server renumbers back', async () => {
    const { s, server, id, uids, sync } = await synced()
    const old = server.add(message('old, moved in'), { receivedAt: daysAgo(400) })
    await s.until(() => s.uids(id).includes(old))
    const oldId = s.emailId(id, old)
    await sync.stop()
    const messages = server.uids
    server.resetUids(2000)
    const second = s.make()
    second.start()
    await s.settled(id, server)
    expect(s.emails.get(oldId)?.status).toBe('open')
    await second.stop()
    // Back to the first numbering.
    server.resetUids(1000, messages[0])
    s.make().start()
    await s.settled(id, server)
    expect(s.uids(id)).toEqual([...uids, old])
    expect(s.rows(id)).toHaveLength(4)
  })
})

describe('a lost connection', () => {
  it('is made again, later each time, and catches up without duplicates', async () => {
    const { s, server, id, uids } = await synced()
    const waits: number[] = []
    server.dropAll()
    for (let i = 0; i < 9; i++) {
      await s.untilState(id, 'cannot-connect')
      const [wait] = s.time.waits
      waits.push(wait! / 1000)
      expect(s.time.waits).toHaveLength(1)
      expect(s.status(id)).toEqual({
        state: 'cannot-connect',
        lastSyncedAt: '2026-12-21T09:00:00.000Z',
        error: 'unreachable',
        retryAt: new Date(Date.parse(s.time.now()) + wait!).toISOString(),
      })
      const attempts = s.log.filter((l) => l.includes('retry in')).length
      if (i === 8) break
      server.script('CAPABILITY', { drop: true })
      s.time.advance(wait! - 1)
      expect(server.signIns).toHaveLength(1)
      s.time.advance(1)
      await s.until(() => s.log.filter((l) => l.includes('retry in')).length > attempts)
    }
    expect(waits).toEqual([10, 20, 40, 80, 160, 320, 640, 900, 900])
    const uid = server.add(message('meanwhile'))
    s.time.advance(900_000)
    await s.settled(id, server)
    expect(s.uids(id)).toEqual([...uids, uid])
    expect(s.rows(id)).toHaveLength(4)

    // A session that lasted starts over; one that ends at once goes on.
    server.dropAll()
    await s.untilState(id, 'cannot-connect')
    expect(s.time.waits).toEqual([900_000])
    s.time.advance(900_000)
    await s.settled(id, server)
    s.time.advance(5 * MINUTE)
    server.dropAll()
    await s.untilState(id, 'cannot-connect')
    expect(s.time.waits).toEqual([10_000])
    expectClean(s, server)
  })

  it('spreads the retries, up to a quarter sooner', async () => {
    const { s, server, id } = await synced(1, { random: () => 0.5 })
    server.dropAll()
    await s.untilState(id, 'cannot-connect')
    expect(s.time.waits).toEqual([8750])
  })

  it('is tried at once when the user asks', async () => {
    const { s, server, id, sync } = await synced()
    server.dropAll()
    await s.untilState(id, 'cannot-connect')
    sync.syncNow(id)
    await s.untilState(id, 'syncing')
    await s.settled(id, server)
    expect(server.signIns).toHaveLength(2)
  })
})

describe('several mailboxes', () => {
  it('sync on their own: one unreachable, one refused, one fine', async () => {
    const good = await startServer()
    const refusing = await startServer()
    const gone = await startServer()
    const s = setup()
    const uids = fill(good, 3)
    const unreachable = s.addMailbox(gone, { address: 'a@atelier.example' })
    const wrong = s.addMailbox(refusing, { address: 'b@atelier.example' }, 'fake-wrong-password')
    const fine = s.addMailbox(good)
    await gone.close()
    const sync = s.make()
    sync.start()
    await s.settled(fine, good)
    await s.untilState(unreachable, 'cannot-connect')
    await s.untilState(wrong, 'sign-in-needed')
    expect(s.uids(fine)).toEqual(uids)
    expect(s.status(unreachable)).toEqual({ state: 'cannot-connect', lastSyncedAt: null, error: 'unreachable', retryAt: '2026-12-21T09:00:10.000Z' })
    expect(s.status(wrong)).toEqual({ state: 'sign-in-needed', lastSyncedAt: null, error: 'wrong-password' })

    // A refused password is sent once: not again a week later, nor after a restart.
    expect(refusing.signIns).toHaveLength(1)
    s.time.advance(7 * DAY)
    await sync.stop()
    const again = s.make()
    again.start()
    await s.settled(fine, good)
    expect(refusing.signIns).toHaveLength(1)
    // Once more when the user asks, and with the new password after they typed it.
    s.events.length = 0
    again.syncNow(wrong)
    await s.until(() => s.statuses(wrong).at(-1)?.state === 'sign-in-needed')
    expect(refusing.signIns).toHaveLength(2)
    s.secrets.save(wrong, 'mail-password', TEST_PASSWORD, s.time.now())
    s.mailboxes.update(wrong, {}, s.time.now())
    s.db.prepare('UPDATE mailboxes SET address = ? WHERE id = ?').run('x@atelier.example', fine)
    s.db.prepare('UPDATE mailboxes SET address = ? WHERE id = ?').run('camille@atelier.example', wrong)
    again.restart(wrong)
    await s.settled(wrong, refusing)
    expect(refusing.signIns).toHaveLength(3)
    expectClean(s, good, refusing)
  })

  it.each([
    ['NO [ALERT] Application-specific password required', 'app-password-required', 'sign-in-needed', null],
    ['NO [ALERT] Your account is not enabled for IMAP use.', 'imap-disabled', 'sign-in-needed', 6 * 60 * MINUTE],
    ['NO [UNAVAILABLE] Try again later', 'server-error', 'cannot-connect', 10_000],
  ] as const)('answered "%s": %s', async (reply, error, state, wait) => {
    const server = await startServer()
    const s = setup()
    const id = s.addMailbox(server)
    server.script('AUTHENTICATE', { reply })
    s.make().start()
    await s.untilState(id, state)
    expect(s.status(id)).toMatchObject({ error })
    expect(s.time.waits).toEqual(wait === null ? [] : [wait])
    if (wait === null) return
    s.time.advance(wait)
    await s.settled(id, server)
  })

  it('tries a refused certificate, or a missing password, no more than it should', async () => {
    const expired = await startServer({ certificate: 'expired' })
    const clear = await startServer({ security: 'none' })
    const s = setup()
    const a = s.addMailbox(expired, { address: 'a@atelier.example' })
    const b = s.addMailbox(clear, { address: 'b@atelier.example', security: 'starttls' })
    const c = s.addMailbox(clear, { address: 'c@atelier.example' }, null)
    s.make().start()
    for (const id of [a, b]) await s.untilState(id, 'cannot-connect')
    await s.untilState(c, 'sign-in-needed')
    const retryAt = '2026-12-21T15:00:00.000Z'
    expect(s.status(a)).toMatchObject({ error: 'certificate-refused', retryAt })
    expect(s.status(b)).toMatchObject({ error: 'no-encryption', retryAt })
    expect(s.status(c)).toMatchObject({ error: 'wrong-password' })
    expect([...expired.signIns, ...clear.signIns]).toEqual([])
  })

  it('come and go while the core runs', async () => {
    const server = await startServer()
    const s = setup()
    const sync = s.make()
    sync.start()
    fill(server, 2)
    const id = s.addMailbox(server)
    sync.restart(id)
    await s.settled(id, server)
    expect(s.uids(id)).toHaveLength(2)
    await sync.remove(id)
    await server.until(() => server.openConnections === 0)
    s.mailboxes.delete(id)
    s.events.length = 0
    server.add(message('after'))
    expect(sync.syncNow(id)).toBe(false)
    s.time.advance(DAY)
    expect(s.events).toEqual([])
    // Restarted twice in a row, only the last one lives.
    const next = s.addMailbox(server)
    sync.restart(next)
    sync.restart(next)
    await s.settled(next, server)
    expect(server.openConnections).toBe(1)
  })
})

describe('a message that cannot be read', () => {
  it('does not hold up the others', async () => {
    const server = await startServer()
    const s = setup(small)
    fill(server, 2)
    const huge = server.add(`X-Long: ${'a'.repeat(300_000)}\n${message('huge')}`, { receivedAt: daysAgo(1) })
    fill(server, 2)
    const id = s.addMailbox(server)
    s.make().start()
    await s.settled(id, server)
    expect(s.uids(id)).toEqual(server.uids)
    expect(s.emails.get(s.emailId(id, huge))).toMatchObject({ subject: '', from: { address: null }, receivedAt: daysAgo(1).toISOString(), textTruncated: true })
    expect(s.log.some((l) => /1 not read in full \(headers-too-large\)/.test(l))).toBe(true)
  })

  /** Refuses every fetch that includes this UID. */
  const refuse = (server: ImapTestServer, uid: number, item: RegExp, script: Parameters<ImapTestServer['script']>[1]) => {
    const received = server.received.bind(server)
    server.received = (command) => {
      const set = /^\S+/.exec(command.args)?.[0] ?? ''
      const within = set.split(',').some((r) => {
        const [a = 0, b = a] = r.split(':').map(Number)
        return uid >= a && uid <= b
      })
      const scripted = received(command)
      return command.name === 'UID FETCH' && within && item.test(command.args) ? script : scripted
    }
  }

  it('is not skipped when the server only says it is in trouble', async () => {
    const server = await startServer()
    const s = setup(small)
    const uids = fill(server, 6)
    refuse(server, uids[3]!, /./, { reply: 'NO [SERVERBUG] Cannot' })
    const id = s.addMailbox(server)
    s.make().start()
    await s.untilState(id, 'cannot-connect')
    expect(s.status(id)).toMatchObject({ error: 'server-error' })
    expect(s.uids(id)).toEqual([])
    expect(s.log.join()).not.toContain('skipped')
  })

  it('is skipped alone, and the cursor moves on', async () => {
    const server = await startServer()
    const s = setup(small)
    const uids = fill(server, 6)
    refuse(server, uids[3]!, /./, { reply: 'NO Cannot read this message' })
    const id = s.addMailbox(server)
    s.make().start()
    await s.settled(id, server)
    expect(s.uids(id)).toEqual(uids.filter((u) => u !== uids[3]))
    expect(s.log.some((l) => l.includes('1 skipped'))).toBe(true)

    // A new one whose text is refused, alone in its batch: tried three times, then its headers do.
    const next = server.uids.at(-1)! + 1
    refuse(server, next, /PEEK\[1\]/, { reply: 'NO Cannot read this message' })
    server.add(message('headers only'))
    for (const wait of [10_000, 20_000]) {
      await s.until(() => s.time.waits[0] === wait)
      s.time.advance(wait)
    }
    await s.until(() => s.uids(id).includes(next))
    expect(s.emails.get(s.emailId(id, next))).toMatchObject({ subject: 'Secretword subject headers only', text: '', textTruncated: true })
    await s.settled(id, server)
    expect(s.mailboxes.cursor(id)?.lastUid).toBe(next)
  })

  it('is given up when it ends the connection every time', async () => {
    const server = await startServer()
    const s = setup(small)
    const uids = fill(server, 6)
    refuse(server, uids[4]!, /./, { drop: true })
    const id = s.addMailbox(server)
    s.make().start()
    // Twice with its batch, three times alone.
    for (const wait of [10_000, 20_000, 40_000, 80_000, 160_000]) {
      await s.until(() => s.time.waits[0] === wait)
      s.time.advance(wait)
    }
    await s.settled(id, server)
    expect(s.uids(id)).toEqual(uids.filter((u) => u !== uids[4]))
    expect(s.mailboxes.backfilledAt(id)).not.toBeNull()
  })

  it('or whose triage fails, is stored unsorted', async () => {
    const server = await startServer()
    const s = setup(small)
    fill(server, 6)
    const id = s.addMailbox(server)
    const calls: [number, string][] = []
    const sync = s.make({
      onStored: (ids, mailboxId) => {
        calls.push([ids.length, mailboxId])
        for (const email of ids) s.emails.setTriage(email, { stage: 0, group: 'filtered', reason: 'list-id', category: 'newsletter' })
        if (calls.length === 1) throw new Error('Secretword')
      },
    })
    sync.start()
    await s.settled(id, server)
    expect(calls).toEqual([[4, id], [2, id]])
    // The first batch was undone, the second kept.
    expect(s.emails.list().map((e) => e.triage.group)).toEqual(['unsorted', 'unsorted', 'unsorted', 'unsorted', 'filtered', 'filtered'])
    expectClean(s, server)
  })
})

describe('lending the connection', () => {
  it('is given to one who asks at any moment around the end of a sync', async () => {
    for (let turns = 0; turns <= 12; turns++) {
      const server = await startServer()
      const s = setup()
      const id = s.addMailbox(server)
      const sync = s.make()
      const lent = new Promise<number>((resolve, reject) => {
        s.hooks.onEvent = async (e) => {
          if (e.type !== 'mailbox.status' || e.status?.state !== 'up-to-date') return
          for (let n = 0; n < turns; n++) await Promise.resolve()
          sync.withConnection(id, async ({ uidValidity }) => uidValidity).then(resolve, reject)
        }
      })
      sync.start()
      expect(await lent, `after ${turns} turns`).toBe(1000)
      await sync.stop()
    }
  })

  it('runs between two things the sync does, one at a time', async () => {
    const server = await startServer()
    const s = setup(small)
    server.addFixture('attachments', { receivedAt: daysAgo(1) })
    fill(server, 6)
    const id = s.addMailbox(server)
    const got: (string | undefined)[] = []
    const jobs: Promise<unknown>[] = []
    const fetch = () =>
      sync.withConnection(id, async ({ connection, uidValidity, signal }) => {
        expect(uidValidity).toBe(1000)
        const uid = server.uids[0]!
        const file = await connection.fetchAttachment(uid, { part: '2', name: 'relevé décembre.csv', size: 51 }, { maxBytes: 1000, signal })
        got.push(file?.type)
      })
    // From triage, during the first read; while connecting; and in IDLE.
    const sync = s.make({ onStored: () => void jobs.push(fetch()) })
    sync.start()
    jobs.push(fetch(), fetch())
    await s.settled(id, server)
    await fetch()
    await Promise.all(jobs)
    expect(got).toHaveLength(5)
    expect(new Set(got)).toEqual(new Set(['text/csv']))
    // What it throws is the caller's, and costs the sync nothing.
    await expect(sync.withConnection(id, () => Promise.reject(new Error('mine')))).rejects.toThrow('mine')
    await server.untilIdle()
    expect(server.signIns).toHaveLength(1)
  })

  it('refuses at once when there is no connection to be had', async () => {
    const { s, server, id, sync } = await synced()
    const never = () => expect.fail('not called')
    server.dropAll()
    await s.untilState(id, 'cannot-connect')
    await expect(sync.withConnection(id, never)).rejects.toMatchObject({ code: 'unreachable', reason: 'not-connected' })
    await expect(sync.withConnection('nobody', never)).rejects.toBeInstanceOf(MailConnectorError)
    await sync.stop()
    await expect(sync.withConnection(id, never)).rejects.toMatchObject({ reason: 'not-connected' })
  })
})

describe('stop', () => {
  it.each<[string, (at: { s: Setup; server: ImapTestServer; id: string }) => Promise<void>, { hang?: string }]>([
    ['while connecting', async ({ server }) => server.until(() => server.commands.at(-1)?.name === 'AUTHENTICATE'), { hang: 'AUTHENTICATE' }],
    ['during the first read', async ({ server }) => server.until(() => server.commands.at(-1)?.name === 'UID FETCH'), { hang: 'UID FETCH' }],
    ['during IDLE', async ({ s, server, id }) => s.settled(id, server), {}],
    [
      'before a retry',
      async ({ s, server, id }) => {
        await s.settled(id, server)
        server.dropAll()
        await s.untilState(id, 'cannot-connect')
      },
      {},
    ],
  ])('%s: ends at once, and nothing is written after', async (_when, ready, { hang }) => {
    const server = await startServer()
    const s = setup(small)
    fill(server, 6)
    const id = s.addMailbox(server)
    if (hang !== undefined) server.script(hang, { hang: true })
    const sync = s.make()
    sync.start()
    await ready({ s, server, id })

    const stopping = sync.stop()
    const writes = () => s.db.prepare('SELECT total_changes()').pluck().get()
    const [before, events] = [writes(), s.events.length]
    await stopping
    await server.until(() => server.openConnections === 0)
    expect(s.time.waits).toEqual([])
    server.add(message('after'))
    s.time.advance(DAY)
    sync.syncNow(id)
    sync.restart(id)
    await sync.stop()
    expect(writes()).toBe(before)
    expect(s.events).toHaveLength(events)
    s.db.close()
    expectClean(s, server)
  })
})
