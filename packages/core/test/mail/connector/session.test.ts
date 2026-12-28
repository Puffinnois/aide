// Each call of the connector against the scripted server, over both kinds of TLS.
import { describe, expect, it } from 'vitest'
import { attachmentPart, textParts } from '../../../src/mail/parse/index.js'
import type { MailConnection } from '../../../src/mail/connector/index.js'
import { TEST_PASSWORD, TEST_USER } from '../imap-server/index.js'
import { connect, connectToInbox, failure, startServer } from './helpers.js'

const at = (day: string) => ({ receivedAt: new Date(`${day}T10:00:00Z`) })
const utf8 = (b: Uint8Array | undefined) => new TextDecoder().decode(b)

describe.each(['tls', 'starttls'] as const)('over %s', (security) => {
  it('signs in, opens the inbox read-only, and says goodbye', async () => {
    const server = await startServer({ security })
    server.addFixture('base64')
    const c = await connect(server)
    expect(server.signIns).toEqual([{ mechanism: 'PLAIN', user: TEST_USER, secret: TEST_PASSWORD, secure: true }])
    expect(c.capabilities.has('IDLE')).toBe(true)
    expect(await c.openInbox()).toEqual({ uidValidity: 1000, uidNext: 102, count: 1 })
    await c.close()
    await c.close()
    expect(c.closed).toBe(true)
    expect(server.commands.at(-1)?.name).toBe('LOGOUT')
    expect(server.commands.filter((x) => !x.secure).map((x) => x.name)).toEqual(security === 'tls' ? [] : ['CAPABILITY', 'STARTTLS'])
  })

  it('lists UIDs since a date and above a UID', async () => {
    const server = await startServer({ security })
    const uids = ['2026-11-01', '2026-11-20', '2026-12-10'].map((d) => server.addFixture('base64', at(d)))
    const c = await connectToInbox(server)
    expect(await c.listUids({})).toEqual(uids)
    expect(await c.listUids({ since: '2026-11-20' })).toEqual(uids.slice(1))
    expect(await c.listUids({ above: uids[0] })).toEqual(uids.slice(1))
    expect(await c.listUids({ since: '2026-12-01', above: uids[0] })).toEqual(uids.slice(2))
    // The server answers "104:*" with 103.
    expect(await c.listUids({ above: uids[2] })).toEqual([])
    expect(await c.listUids({ since: '2027-01-01' })).toEqual([])
  })

  it('fetches heads and text parts, and leaves the rest on the server', async () => {
    const server = await startServer({ security })
    const uid = server.addFixture('attachments', at('2026-12-09'))
    const gone = server.addFixture('base64')
    const c = await connectToInbox(server)
    server.expunge(gone)
    const [head, ...others] = await c.fetchHeads([uid, gone, 999])
    expect(others).toEqual([])
    expect(head).toMatchObject({ uid, receivedAt: '2026-12-09T10:00:00.000Z', size: server.raw(uid).length })
    expect(utf8(head?.header)).toMatch(/^Message-ID: <att@cabinet\.example>\r\n[^]*\r\n\r\n$/)
    expect(head?.structure?.children.map((p) => p.type)).toEqual(['text/plain', 'text/csv', 'text/plain', 'text/plain', 'text/calendar'])
    expect(head?.structure?.children[1]).toMatchObject({ params: { name: 'relevé décembre.csv' }, disposition: 'attachment', encoding: 'base64', size: 68 })

    const texts = await c.fetchTexts([head!])
    expect([...texts.keys()]).toEqual([uid])
    expect([...texts.get(uid)!].map(([part, p]) => [part, utf8(p.bytes), p.cut])).toEqual([['1', 'Votre relevé est joint.', false]])
    const asked = server.commands.filter((x) => x.name === 'UID FETCH').map((x) => x.args)
    expect(asked[1]).toMatch(/^101 \(UID BODY\.PEEK\[1\]<0\.\d+>\)$/)
    expect(server.wasMarkedSeen(uid)).toBe(false)
  })

  it('fetches one attachment, decoded', async () => {
    const server = await startServer({ security })
    const uid = server.addFixture('attachments')
    const c = await connectToInbox(server)
    const file = await c.fetchAttachment(uid, { part: '2', name: 'relevé décembre.csv', size: 51 }, { maxBytes: 1000 })
    expect(file).toMatchObject({ name: 'relevé décembre.csv', type: 'text/csv' })
    expect(utf8(file?.bytes)).toBe('Date;Libellé;Montant\n10/12/2026;Boulangerie;-3,20\n')
    expect(await c.fetchAttachment(999, { part: '2', name: null, size: null }, { maxBytes: 1000 })).toBeNull()
  })

  it('waits in IDLE for new mail, a removal, the time limit, or the signal', async () => {
    const server = await startServer({ security })
    const first = server.addFixture('base64')
    const c = await connectToInbox(server)

    let waiting = c.idle()
    await server.untilIdle()
    const second = server.addFixture('alternative')
    expect(await waiting).toEqual({ reason: 'changed', arrived: true, expunged: 0 })
    expect(await c.listUids({ above: first })).toEqual([second])

    waiting = c.idle()
    await server.untilIdle()
    server.expunge(first)
    expect(await waiting).toEqual({ reason: 'changed', arrived: false, expunged: 1 })
    expect(await c.findMissing([first, second])).toEqual([first])

    expect(await c.idle({ timeoutMs: 20 })).toEqual({ reason: 'timeout' })

    const stop = new AbortController()
    waiting = c.idle({ signal: stop.signal })
    await server.untilIdle()
    stop.abort()
    expect(await waiting).toEqual({ reason: 'aborted' })
    expect(await c.idle({ signal: stop.signal })).toEqual({ reason: 'aborted' })
    expect(c.closed).toBe(false)
    expect(await c.listUids({})).toEqual([second])
  })
})

describe('signing in', () => {
  it('uses LOGIN where the server has no AUTH=PLAIN', async () => {
    const server = await startServer({ capabilities: ['IMAP4rev1'] })
    server.addFixture('base64')
    const c = await connectToInbox(server)
    expect(server.signIns).toMatchObject([{ mechanism: 'LOGIN', user: TEST_USER, secret: TEST_PASSWORD }])
    expect(await c.listUids({})).toHaveLength(1)
    // Without NAMESPACE, ID or ENABLE none is sent.
    expect(server.commands.map((x) => x.name)).toEqual(['CAPABILITY', 'LOGIN', 'LIST', 'LIST', 'LSUB', 'EXAMINE', 'UID SEARCH'])
  })

  it('gives its name and nothing else of the machine', async () => {
    const server = await startServer()
    await connect(server)
    expect(new Set(server.commands.filter((x) => x.name === 'ID').map((x) => x.args))).toEqual(new Set(['("name" "Aide")']))
  })
})

describe('what a server can do to a session', () => {
  it('changes its UID validity', async () => {
    const server = await startServer()
    server.addFixture('base64')
    await (await connectToInbox(server)).close()
    server.resetUids(2000)
    expect(await (await connect(server)).openInbox()).toEqual({ uidValidity: 2000, uidNext: 2, count: 1 })
  })

  it('has mail arrive while something else runs: the next idle returns at once', async () => {
    const server = await startServer()
    const c = await connectToInbox(server)
    server.addFixture('base64')
    server.script('UID SEARCH', { reply: 'OK Done', before: ['* 1 EXISTS', '* SEARCH'] })
    expect(await c.listUids({})).toEqual([])
    expect(await c.idle()).toEqual({ reason: 'changed', arrived: true, expunged: 0 })
    expect(server.commands.some((x) => x.name === 'IDLE')).toBe(false)
  })

  it('has no IDLE, or refuses it: NOOP finds the new mail', async () => {
    const without = await startServer({ capabilities: ['IMAP4rev1', 'AUTH=PLAIN'] })
    const c = await connectToInbox(without)
    without.addFixture('base64')
    expect(await c.idle()).toEqual({ reason: 'changed', arrived: true, expunged: 0 })
    expect(without.commands.some((x) => x.name === 'IDLE')).toBe(false)

    const refusing = await startServer()
    const d = await connectToInbox(refusing)
    refusing.script('IDLE', { reply: 'NO Not today' })
    expect(await d.idle({ timeoutMs: 20 })).toEqual({ reason: 'timeout' })
    expect(d.closed).toBe(false)
  })

  it('cuts a long text part at the cap, and an attachment comes in pieces', async () => {
    const server = await startServer()
    const long = 'é'.repeat(30) + '\r\n'
    const file = Buffer.from(Array.from({ length: 2_000_000 }, (_, i) => (i * 7) % 251))
    const base64 = file.toString('base64').replace(/.{76}/g, '$&\r\n')
    const uid = server.add(
      Buffer.from(
        `Content-Type: multipart/mixed; boundary=x\r\n\r\n--x\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${long.repeat(40_000)}\r\n--x\r\n` +
          `Content-Type: application/pdf; name=a.pdf\r\nContent-Transfer-Encoding: base64\r\n\r\n${base64}\r\n--x--\r\n`,
      ),
    )
    const c = await connectToInbox(server)
    const [head] = await c.fetchHeads([uid])
    const text = (await c.fetchTexts([head!])).get(uid)?.get('1')
    expect([text?.bytes.length, text?.cut]).toEqual([2 * 1024 * 1024, true])

    const { size } = attachmentPart(head!.structure!, '2')!
    expect(size - file.length).toBeOneOf([0, 1, 2])
    const expected = { part: '2', name: 'a.pdf', size }
    const got = await c.fetchAttachment(uid, expected, { maxBytes: file.length })
    expect(Buffer.from(got!.bytes).equals(file)).toBe(true)
    expect(server.commands.filter((x) => x.args.includes('BODY.PEEK[2]')).map((x) => /<.*>/.exec(x.args)?.[0])).toEqual(['<0.1048576>', '<1048576.1048576>', '<2097152.1048576>'])

    expect(await failure(c.fetchAttachment(uid, expected, { maxBytes: 1_000_000 }))).toMatchObject({ code: 'server-error', reason: 'part-too-large' })
    expect(await failure(c.fetchAttachment(uid, { ...expected, name: 'b.pdf' }, { maxBytes: 1e7 }))).toMatchObject({ reason: 'part-changed' })
    expect(await failure(c.fetchAttachment(uid, { ...expected, size: 5 }, { maxBytes: 1e7 }))).toMatchObject({ reason: 'part-changed' })
    expect(await failure(c.fetchAttachment(uid, { ...expected, part: '1' }, { maxBytes: 1e7 }))).toMatchObject({ reason: 'part-changed' })
    // None of that costs the connection.
    expect(c.closed).toBe(false)
  })

  it('ignores partial fetches: a small part is still right, a large one ends the session', async () => {
    const server = await startServer()
    server.ignorePartial = true
    const uid = server.addFixture('attachments')
    const large = server.add(`Content-Type: text/plain\r\n\r\n${'line\r\n'.repeat(1_000_000)}`)
    const c = await connectToInbox(server)
    const heads = await c.fetchHeads([uid, large])
    expect(utf8((await c.fetchTexts([heads[0]!])).get(uid)?.get('1')?.bytes)).toBe('Votre relevé est joint.')
    expect((await c.fetchAttachment(uid, { part: '2', name: 'relevé décembre.csv', size: 51 }, { maxBytes: 1000 }))?.bytes).toHaveLength(51)
    expect(await failure(c.fetchTexts([heads[1]!]))).toMatchObject({ code: 'server-error', reason: 'bad-answer' })
    expect(c.closed).toBe(true)
  })

  it('groups the messages of a batch by the parts they need', async () => {
    const server = await startServer()
    const uids = Array.from({ length: 60 }, (_, i) => server.addFixture(i % 2 ? 'alternative' : 'base64'))
    const c = await connectToInbox(server)
    const heads = await c.fetchHeads(uids)
    expect(heads.map((h) => h.uid)).toEqual(uids)
    expect(textParts(heads[1]!.structure!).map((p) => p.part)).toEqual(['1', '2'])
    expect((await c.fetchTexts(heads)).size).toBe(60)
    // Two for the heads, and two for each of the two kinds of message.
    expect(server.commands.filter((x) => x.name === 'UID FETCH')).toHaveLength(6)
  })
})

describe('the end of a connection', () => {
  it('is one call at a time', async () => {
    const server = await startServer()
    const c = await connectToInbox(server)
    const waiting = c.idle()
    await expect(c.listUids({})).rejects.toThrow('One call at a time')
    await server.untilIdle()
    await c.close()
    expect(await failure(waiting)).toMatchObject({ code: 'unreachable', reason: 'dropped' })
  })

  it('comes from the server: during a command, in the middle of an answer, in IDLE, or between calls', async () => {
    const server = await startServer()
    const uid = server.addFixture('newsletter')
    const dropped = { code: 'unreachable', reason: 'dropped' }

    let c = await connectToInbox(server)
    server.script('UID SEARCH', { drop: true })
    expect(await failure(c.listUids({}))).toMatchObject(dropped)
    expect(c.closed).toBe(true)
    expect(await failure(c.listUids({}))).toMatchObject(dropped)

    c = await connectToInbox(server)
    server.script('UID FETCH', { drop: true, afterBytes: 300 })
    expect(await failure(c.fetchHeads([uid]))).toMatchObject(dropped)

    c = await connectToInbox(server)
    const waiting = c.idle()
    await server.untilIdle()
    server.dropAll()
    expect(await failure(waiting)).toMatchObject(dropped)

    c = await connectToInbox(server)
    server.dropAll()
    expect(await failure(c.idle())).toMatchObject(dropped)
  })

  it('comes from a time limit', async () => {
    // Long enough for the commands that are answered, on a slow machine too.
    const timeouts = { command: 1000, fetch: 100, close: 100 }
    const calls: [string, (c: MailConnection) => Promise<unknown>][] = [
      ['EXAMINE', (c) => c.openInbox()],
      ['UID SEARCH', (c) => c.listUids({})],
      ['UID FETCH', (c) => c.fetchHeads([1])],
      ['NOOP', (c) => c.idle({ timeoutMs: 1 })],
    ]
    await Promise.all(
      calls.map(async ([name, call]) => {
        const server = await startServer()
        const c = name === 'EXAMINE' ? await connect(server, { timeouts }) : await connectToInbox(server, { timeouts })
        server.script(name, { hang: true })
        expect(await failure(call(c)), name).toMatchObject({ code: 'unreachable', reason: 'timeout' })
        expect(c.closed).toBe(true)
        await server.until(() => server.openConnections === 0)
      }),
    )
    const server = await startServer()
    server.script('LOGOUT', { hang: true })
    const c = await connect(server, { timeouts })
    await c.close()
    expect(c.closed).toBe(true)
    await server.until(() => server.openConnections === 0)
  })

  it('comes from the signal, with its reason', async () => {
    const server = await startServer()
    server.script('UID SEARCH', { hang: true })
    const c = await connectToInbox(server)
    const stop = new AbortController()
    const reason = new Error('shutting down')
    const searching = c.listUids({}, { signal: stop.signal })
    await server.until(() => server.commands.at(-1)?.name === 'UID SEARCH')
    stop.abort(reason)
    await expect(searching).rejects.toBe(reason)
    expect(c.closed).toBe(true)

    server.script('AUTHENTICATE', { hang: true })
    const early = new AbortController()
    const connecting = connect(server, { signal: early.signal })
    await server.until(() => server.commands.at(-1)?.name === 'AUTHENTICATE')
    early.abort(reason)
    await expect(connecting).rejects.toBe(reason)
    await expect(connect(server, { signal: early.signal })).rejects.toBe(reason)
    await server.until(() => server.openConnections === 0)
  })
})
