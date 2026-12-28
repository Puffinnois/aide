// Access tokens: when they are refreshed, what is kept, and what a refusal does to a mailbox.
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MailConnectorError } from '../../../../src/mail/connector/index.js'
import { TOKEN_TIMEOUT_MS } from '../../../../src/mail/connector/oauth/token-endpoint.js'
import { REFRESH_AHEAD_MS } from '../../../../src/mail/connector/oauth/tokens.js'
import { newEmail, newMailbox, T0, uuid } from '../../helpers.js'
import { TEST_USER } from '../../imap-server/index.js'
import { connect, failure, startServer } from '../helpers.js'
import { CLIENT_ID, OWN_CLIENT_ID, setup } from './helpers.js'

const HOUR = 3_600_000
const server = { host: 'outlook.office365.com', port: 993, security: 'tls' } as const

describe('access tokens', () => {
  afterEach(() => vi.useRealTimers())

  it('are fetched with the refresh token, and kept until a little before they expire', async () => {
    const s = await setup()
    const id = s.signedInBefore()
    const first = await s.tokens.get(id)
    expect(s.microsoft.requests).toEqual([
      {
        client_id: CLIENT_ID,
        grant_type: 'refresh_token',
        refresh_token: 'fake-refresh-0-value',
        scope: 'https://outlook.office.com/IMAP.AccessAsUser.All offline_access',
      },
    ])
    s.clock.advance(HOUR - REFRESH_AHEAD_MS - 1)
    expect(await s.tokens.get(id)).toBe(first)
    s.clock.advance(1)
    expect(await s.tokens.get(id)).not.toBe(first)
    expect(s.microsoft.requests).toHaveLength(2)
    s.expectNoSecret(s.tokens)
  })

  it('that live a few minutes are not refreshed at every call', async () => {
    const s = await setup()
    const id = s.signedInBefore()
    s.microsoft.expiresIn = 120
    const first = await s.tokens.get(id)
    s.clock.advance(59_000)
    expect(await s.tokens.get(id)).toBe(first)
    s.clock.advance(1000)
    expect(await s.tokens.get(id)).not.toBe(first)
  })

  it('store the new refresh token when there is one, and keep the old one when not', async () => {
    const s = await setup()
    const id = s.signedInBefore()
    await s.tokens.get(id)
    const rotated = s.storedToken(id)
    expect(rotated).not.toBe('fake-refresh-0-value')
    expect(rotated).toBe(s.microsoft.refreshToken)
    s.microsoft.rotates = false
    s.clock.advance(HOUR)
    await s.tokens.get(id)
    expect(s.storedToken(id)).toBe(rotated)
    expect(s.microsoft.requests[1]?.refresh_token).toBe(rotated)
    s.expectNoSecret()
  })

  it('share one request between callers, one of which may give up', async () => {
    const s = await setup()
    const id = s.signedInBefore()
    const giveUp = new AbortController()
    const calls = [s.tokens.get(id), s.tokens.get(id, { signal: giveUp.signal }), s.tokens.get(id)]
    const settled = Promise.allSettled(calls)
    giveUp.abort(new Error('enough'))
    const [a, b, c] = await settled
    expect(a).toEqual({ status: 'fulfilled', value: expect.stringMatching(/^fake-access/) })
    expect(b).toMatchObject({ status: 'rejected', reason: { message: 'enough' } })
    expect(c).toEqual(a)
    // Two that were refused the same token need one new one.
    const refused = await s.tokens.get(id)
    const [d, e] = await Promise.all([s.tokens.get(id, { refused }), s.tokens.get(id, { refused })])
    expect(d).toBe(e)
    expect(await s.tokens.get(id, { refused })).toBe(d)
    expect(s.microsoft.requests).toHaveLength(2)
  })

  it('end with the grant: the mailbox needs a sign-in, and the useless token is removed', async () => {
    for (const error of ['invalid_grant', 'interaction_required']) {
      const s = await setup()
      const id = s.signedInBefore()
      if (error === 'invalid_grant') s.microsoft.revoke()
      else s.microsoft.script({ status: 400, body: { error } })
      const refusal = await failure(s.tokens.get(id))
      expect(refusal).toMatchObject({ code: 'sign-in-expired', reason: 'grant-refused' })
      expect(s.storedToken(id)).toBeUndefined()
      // From then on nothing is asked of Microsoft.
      const next = await failure(s.tokens.get(id))
      expect(next).toMatchObject({ code: 'sign-in-expired', reason: 'no-grant' })
      expect(s.microsoft.requests).toHaveLength(1)
      s.expectNoSecret(refusal, next)
    }
  })

  it.each<[string, Parameters<Awaited<ReturnType<typeof setup>>['microsoft']['script']>[0], string, string]>([
    ['Microsoft is down', { status: 500, body: 'down' }, 'server-error', 'busy'],
    ['the connection is cut', { drop: true }, 'unreachable', 'network'],
    ['the answer is no JSON', { body: 'fake-refresh-0-value' }, 'server-error', 'bad-answer'],
    ['the answer is endless', { body: 'x'.repeat(70_000) }, 'server-error', 'bad-answer'],
    ['the request is refused', { status: 400, body: { error: 'invalid_request' } }, 'server-error', 'command-refused'],
    ['the application is refused', { status: 400, body: { error: 'unauthorized_client' } }, 'sign-in-expired', 'client-refused'],
  ])('keep the refresh token when %s', async (_what, script, code, reason) => {
    const s = await setup()
    const id = s.signedInBefore()
    s.microsoft.script(script)
    const error = await failure(s.tokens.get(id))
    expect(error).toMatchObject({ code, reason })
    s.expectNoSecret(error)
    expect(s.storedToken(id)).toBe('fake-refresh-0-value')
    expect(await s.tokens.get(id)).toMatch(/^fake-access/)
  })

  it('do not wait for ever', async () => {
    const s = await setup()
    const id = s.signedInBefore()
    s.microsoft.script({ hang: true })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const refused = failure(s.tokens.get(id))
    await s.microsoft.untilRequests(1)
    vi.advanceTimersByTime(TOKEN_TIMEOUT_MS)
    vi.useRealTimers()
    const error = await refused
    expect(error).toMatchObject({ code: 'unreachable', reason: 'timeout' })
    s.expectNoSecret(error)
  })

  it('are not to be had without a stored token, or with one that does not open', async () => {
    const s = await setup()
    expect(await failure(s.tokens.get(uuid()))).toMatchObject({ code: 'sign-in-expired', reason: 'no-grant' })
    const id = s.signedInBefore()
    s.db.prepare('UPDATE secrets SET tag = zeroblob(16)').run()
    expect(await failure(s.tokens.get(id))).toMatchObject({ code: 'sign-in-expired', reason: 'no-grant' })
    expect(s.microsoft.requests).toEqual([])
  })

  it('from before a new sign-in do not replace those of after', async () => {
    const s = await setup()
    const id = s.signedInBefore()
    s.microsoft.script({ body: { token_type: 'Bearer', access_token: 'fake-late', refresh_token: 'fake-late-refresh', expires_in: 3600 } })
    const refresh = s.tokens.get(id)
    s.tokens.save(id, { accessToken: 'fake-new', refreshToken: 'fake-new-refresh', expiresInSeconds: 3600 })
    expect(await refresh).toBe('fake-new')
    expect(s.storedToken(id)).toBe('fake-new-refresh')
    // Nor does a refusal of the old one remove the new one.
    s.microsoft.script({ status: 400, body: { error: 'invalid_grant' } })
    const second = s.tokens.get(id, { refused: 'fake-new' })
    s.tokens.save(id, { accessToken: 'fake-newer', refreshToken: 'fake-newer-refresh', expiresInSeconds: 3600 })
    expect(await second).toBe('fake-newer')
    expect(s.storedToken(id)).toBe('fake-newer-refresh')
  })

  it('leave the database alone once stopped', async () => {
    const s = await setup()
    const id = s.signedInBefore()
    s.microsoft.script({ hang: true })
    const refused = failure(s.tokens.get(id))
    await s.microsoft.untilRequests(1)
    await s.stop()
    s.db.close()
    expect(await refused).toMatchObject({ code: 'unreachable', reason: 'dropped' })
    expect(await failure(s.tokens.get(id))).toMatchObject({ reason: 'dropped' })
  })
})

describe('connecting with a token', () => {
  it.each([true, false])('signs in over TLS (token on the command line: %s)', async (saslIr) => {
    const accessTokens = new Set(['fake-access-token'])
    const imap = await startServer({ accessTokens, capabilities: ['IMAP4rev1', 'AUTH=PLAIN', 'AUTH=XOAUTH2', ...(saslIr ? ['SASL-IR'] : [])] })
    const auth = { kind: 'xoauth2', user: TEST_USER, accessToken: 'fake-access-token' } as const
    expect(await (await connect(imap, { auth })).openInbox()).toMatchObject({ count: 0 })
    expect(imap.signIns).toEqual([{ mechanism: 'XOAUTH2', user: TEST_USER, secret: 'fake-access-token', secure: true }])

    const log: string[] = []
    const error = await failure(connect(imap, { auth: { ...auth, accessToken: 'fake-old-token' }, log: (line) => void log.push(line) }))
    expect(error).toMatchObject({ code: 'sign-in-expired', reason: 'token-refused' })
    expect(`${error.stack}${JSON.stringify(error)}${log.join()}`).not.toMatch(/fake-old|camille|bearer/i)
  })

  it('never offers the token to a server that takes none', async () => {
    const imap = await startServer({ capabilities: ['IMAP4rev1', 'AUTH=PLAIN'] })
    const auth = { kind: 'xoauth2', user: TEST_USER, accessToken: 'fake-access-token' } as const
    expect(await failure(connect(imap, { auth }))).toMatchObject({ code: 'server-error', reason: 'no-token-login' })
    expect(imap.signIns).toEqual([])
  })

  it('uses a fresh token as it is', async () => {
    const s = await setup()
    const id = await s.signIn()
    await (await s.connect({ id, address: TEST_USER }, { server, log: s.log.push.bind(s.log) })).close()
    expect(s.microsoft.requests).toHaveLength(1)
  })

  it('refreshes once when the server refuses the token, and goes on', async () => {
    const s = await setup()
    const id = await s.signIn()
    s.microsoft.accessTokens.clear()
    s.imap.signIns.length = 0
    const connection = await s.connect({ id, address: TEST_USER }, { server, log: (line) => void s.log.push(line) })
    expect(await connection.openInbox()).toMatchObject({ count: 0 })
    await connection.close()
    expect(s.imap.signIns.map((i) => i.secret)).toEqual(['fake-access-2-value', 'fake-access-4-value'])
    expect(s.microsoft.requests.map((r) => r.grant_type)).toEqual(['authorization_code', 'refresh_token'])
    s.expectNoSecret()
  })

  it('needs a sign-in when the new token is refused too, or cannot be had, and the mail stays', async () => {
    const s = await setup()
    const id = await s.signIn()
    s.emails.insert(newEmail(id), T0)
    s.imap.script('AUTHENTICATE', { reply: 'NO AUTHENTICATE failed for fake-access-2-value' }, 2)
    const options = { server, log: (line: string) => void s.log.push(line) }
    const refused = await failure(s.connect({ id, address: TEST_USER }, options))
    expect(refused).toMatchObject({ code: 'sign-in-expired', reason: 'token-refused' })
    expect(s.microsoft.requests).toHaveLength(2)
    // The mail server's word is not Microsoft's: the refresh token stays.
    expect(s.storedToken(id)).toBe(s.microsoft.refreshToken)

    s.microsoft.accessTokens.clear()
    s.microsoft.revoke()
    const revoked = await failure(s.connect({ id, address: TEST_USER }, options))
    expect(revoked).toMatchObject({ code: 'sign-in-expired', reason: 'grant-refused' })
    expect(s.mailboxes.get(id)?.emailCount).toBe(1)
    s.expectNoSecret(refused, revoked)
  })

  it('does not refresh for a failure that is not about the token', async () => {
    const s = await setup()
    const id = await s.signIn()
    for (const [name, reply, code] of [
      ['AUTHENTICATE', 'NO [UNAVAILABLE] Later', 'server-error'],
      ['NAMESPACE', 'BAD User is authenticated but not connected.', 'imap-disabled'],
    ] as const) {
      s.imap.script(name, { reply })
      expect(await failure(s.connect({ id, address: TEST_USER }, { server, log: () => {} }))).toMatchObject({ code })
    }
    expect(s.microsoft.requests).toHaveLength(1)
  })
})

describe('the application id', () => {
  it('when changed, asks for a new sign-in to each Outlook mailbox and no other', async () => {
    const s = await setup()
    const id = await s.signIn()
    s.emails.insert(newEmail(id), T0)
    s.mailboxes.setStatus(id, { state: 'up-to-date', lastSyncedAt: T0 })
    const other = s.mailboxes.create(newMailbox({ address: 'other@atelier.example' }), T0).id
    s.secrets.save(other, 'mail-password', 'fake-password', T0)
    const waiting = await s.signIns.start({ mailboxId: id })

    // The same id, whatever its case, is no change.
    expect(s.setApplicationId(null)).toEqual([])
    expect(s.setApplicationId(CLIENT_ID)).toEqual([])
    expect(s.signIns.get(waiting.id)?.state).toBe('waiting')

    expect(s.setApplicationId(OWN_CLIENT_ID)).toEqual([id])
    expect(s.settings.mail().microsoftClientId).toBe(OWN_CLIENT_ID)
    expect(s.mailboxes.get(id)).toMatchObject({ emailCount: 1, status: { state: 'sign-in-needed', lastSyncedAt: T0, error: 'sign-in-expired' } })
    expect(s.storedToken(id)).toBeUndefined()
    expect(await failure(s.tokens.get(id))).toMatchObject({ reason: 'no-grant' })
    expect(s.signIns.get(waiting.id)).toMatchObject({ state: 'failed', error: 'cancelled' })
    expect(s.mailboxes.get(other)?.status.state).toBe('syncing')
    expect(s.secrets.read(other, 'mail-password')).toBe('fake-password')

    expect(() => s.setApplicationId('not-an-id')).toThrow()
    expect(s.settings.mail().microsoftClientId).toBe(OWN_CLIENT_ID)
  })
})

describe('the code', () => {
  const SRC = fileURLToPath(new URL('../../../../src/', import.meta.url))
  const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((f) => f.endsWith('.ts'))
    .map((f) => ({ file: f.replaceAll('\\', '/'), code: readFileSync(`${SRC}${f}`, 'utf8') }))
  const having = (pattern: RegExp) => sources.filter((s) => pattern.test(s.code)).map((s) => s.file).sort()

  it('names Microsoft in one place, and gives nothing else its endpoints', () => {
    expect(having(/https:\/\/login\.microsoftonline/)).toEqual(['mail/connector/oauth/config.ts'])
    expect(having(/endpoints:|shippedApplicationId:/)).toEqual(['mail/connector/oauth/sign-ins.ts'])
    expect(having(/client_secret/)).toEqual([])
  })

  it('errors carry nothing but fixed words', () => {
    expect(new MailConnectorError('sign-in-expired', 'grant-refused').message).toBe('Mail server: sign-in-expired (grant-refused)')
  })
})
