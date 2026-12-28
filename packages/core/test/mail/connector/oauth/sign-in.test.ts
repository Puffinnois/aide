// The Outlook sign-in from the page to a mailbox, with Microsoft and the mail server scripted.
import { createHash } from 'node:crypto'
import { request } from 'node:http'
import net from 'node:net'
import { MailSignInSchema, type MailSignIn } from '@aide/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { MICROSOFT_APPLICATION_ID_PLACEHOLDER } from '../../../../src/mail/connector/oauth/index.js'
import { MAX_WAITING, SIGN_IN_TIMEOUT_MS } from '../../../../src/mail/connector/oauth/sign-ins.js'
import { T0, uuid } from '../../helpers.js'
import { TEST_USER } from '../../imap-server/index.js'
import { callbackUrl } from '../../imap-server/token-endpoint.js'
import { CLIENT_ID, OWN_CLIENT_ID, setup, type Setup } from './helpers.js'

const params = (url: string) => new URL(url).searchParams
const portOf = (url: string) => Number(new URL(params(url).get('redirect_uri') as string).port)

/** Whether anything still takes a connection there. */
const listens = async (port: number): Promise<boolean> => {
  const tries = ['127.0.0.1', '::1'].map(
    (host) =>
      new Promise<boolean>((resolve) => {
        const socket = net.connect({ host, port })
        socket.once('connect', () => (socket.destroy(), resolve(true))).once('error', () => resolve(false))
      }),
  )
  return (await Promise.all(tries)).includes(true)
}

/** A request as fetch would not send it. */
const raw = (port: number, options: { method?: string; path: string; host?: string }) =>
  new Promise<number>((resolve, reject) => {
    const { method = 'GET', path, host = `localhost:${port}` } = options
    request({ host: '127.0.0.1', port, method, path, headers: { Host: host } }, (res) => (res.resume(), resolve(res.statusCode ?? 0)))
      .once('error', reject)
      .end()
  })

const failed = (id: string, error: string) => ({ id, state: 'failed', error })

describe('a sign-in that goes well', () => {
  it('asks for exactly this', async () => {
    const s = await setup()
    const { id, authorizeUrl, expiresAt } = await s.signIns.start({ address: TEST_USER })
    const { state, code_challenge, redirect_uri, ...rest } = Object.fromEntries(params(authorizeUrl))
    expect(rest).toEqual({
      client_id: CLIENT_ID,
      response_type: 'code',
      response_mode: 'query',
      scope: 'https://outlook.office.com/IMAP.AccessAsUser.All offline_access',
      code_challenge_method: 'S256',
      prompt: 'select_account',
      login_hint: TEST_USER,
    })
    expect(redirect_uri).toMatch(/^http:\/\/localhost:\d+$/)
    expect(state).toMatch(/^[\w-]{43}$/)
    expect(code_challenge).toMatch(/^[\w-]{43}$/)
    expect(authorizeUrl).not.toContain('+')
    expect(expiresAt).toBe('2026-12-21T09:10:00.000Z')
    // The interface can open the page again, and the contract takes the state as it is.
    expect(MailSignInSchema.parse(s.signIns.get(id))).toEqual({ id, state: 'waiting', authorizeUrl, expiresAt })

    await fetch(s.microsoft.authorize(authorizeUrl))
    await s.ended(id)
    const [{ code_verifier = '', code, ...form } = {}] = s.microsoft.requests
    expect(form).toEqual({
      client_id: CLIENT_ID,
      grant_type: 'authorization_code',
      redirect_uri,
      scope: 'https://outlook.office.com/IMAP.AccessAsUser.All offline_access',
    })
    expect(code).toBe('fake-code-1-value')
    expect(code_verifier).toMatch(/^[\w-]{43}$/)
    expect(createHash('sha256').update(code_verifier).digest('base64url')).toBe(code_challenge)
    expect(authorizeUrl).not.toContain(code_verifier)
  })

  it('adds the mailbox, tried out first, and keeps the refresh token', async () => {
    const s = await setup()
    const id = await s.signIn()
    expect(s.mailboxes.get(id)).toMatchObject({
      provider: 'outlook', address: TEST_USER, signInMode: 'oauth', host: 'outlook.office365.com', port: 993, security: 'tls', backfillDays: 30,
      status: { state: 'syncing', lastSyncedAt: null, progress: null },
    })
    expect(s.storedToken(id)).toBe(s.microsoft.refreshToken)
    expect(s.signedIn).toEqual([[id, true]])
    expect(s.imap.signIns).toEqual([{ mechanism: 'XOAUTH2', user: TEST_USER, secret: 'fake-access-2-value', secure: true }])
    expect(s.imap.commands.some((c) => c.name === 'EXAMINE')).toBe(true)
    // The first access token serves the first sync.
    expect(await s.tokens.get(id)).toBe('fake-access-2-value')
    expect(s.microsoft.requests).toHaveLength(1)
    s.expectNoSecret(s.mailboxes.get(id), s.signIns, s.tokens)
    expect(s.log).toContain('microsoft sign-in: started')
  })

  it('signs in again to a mailbox, and keeps its mail and its date', async () => {
    const s = await setup()
    const mailbox = s.signedInBefore()
    s.mailboxes.setStatus(mailbox, { state: 'sign-in-needed', lastSyncedAt: T0, error: 'sign-in-expired' })
    const { id, authorizeUrl } = await s.signIns.start({ mailboxId: mailbox })
    expect(params(authorizeUrl).get('login_hint')).toBe(TEST_USER)
    await fetch(s.microsoft.authorize(authorizeUrl))
    expect(await s.ended(id)).toEqual({ id, state: 'done', mailboxId: mailbox })
    expect(s.mailboxes.get(mailbox)?.status).toEqual({ state: 'syncing', lastSyncedAt: T0, progress: null })
    expect(s.storedToken(mailbox)).toBe(s.microsoft.refreshToken)
    expect(s.signedIn).toEqual([[mailbox, false]])
    expect(s.mailboxes.count()).toBe(1)
  })
})

describe('the listener', () => {
  it('answers with a plain page, in the language of the browser', async () => {
    const s = await setup()
    const { id, authorizeUrl } = await s.signIns.start({ address: TEST_USER })
    const res = await fetch(s.microsoft.authorize(authorizeUrl), { headers: { 'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.5' } })
    expect(res.status).toBe(200)
    expect(Object.fromEntries(res.headers)).toMatchObject({
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    })
    const html = await res.text()
    expect(html).toContain('<html lang="fr">')
    expect(html).toContain('Vous pouvez fermer cette page')
    expect(html).not.toMatch(/<script|<link|<img|<style|src=|href=|https?:/i)
    await s.ended(id)
    s.expectNoSecret(html)
  })

  it('gives a bare 404 to everything but the answer it waits for, and goes on waiting', async () => {
    const s = await setup()
    const { id, authorizeUrl } = await s.signIns.start({ address: TEST_USER })
    const port = portOf(authorizeUrl)
    const right = new URL(s.microsoft.authorize(authorizeUrl))
    const path = right.pathname + right.search
    const state = params(authorizeUrl).get('state') as string
    const wrong: Parameters<typeof raw>[1][] = [
      { path: '/' },
      { path: '/favicon.ico' },
      { path: `/callback${right.search}` },
      { path: `/${path}` },
      { path: right.href },
      { path: '/?code=fake-stolen' },
      { path: '/?code=fake-stolen&state=' },
      { path: `/?code=fake-stolen&state=${'A'.repeat(state.length)}` },
      { path: `/?code=fake-stolen&state=${state}x` },
      { path: `${path}&state=${state}` },
      { path: '/?error=access_denied&state=x' },
      { path, method: 'POST' },
      { path, method: 'HEAD' },
      { path, host: `evil.example:${port}` },
      { path, host: 'localhost' },
    ]
    for (const attempt of wrong) expect(await raw(port, attempt), JSON.stringify(attempt)).toBe(404)
    const res = await fetch(`http://localhost:${port}/x`)
    expect(await res.text()).toBe('')
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(s.signIns.get(id)?.state).toBe('waiting')
    expect(s.microsoft.requests).toEqual([])
    // The right one still works.
    await fetch(right)
    expect((await s.ended(id)).state).toBe('done')
  })

  it('is on the loopback addresses only, and closed after the answer', async () => {
    const listen = vi.spyOn(net.Server.prototype, 'listen')
    const s = await setup()
    listen.mockClear()
    const { id, authorizeUrl } = await s.signIns.start({ address: TEST_USER })
    const hosts = listen.mock.calls.map((args) => (args as unknown[])[1])
    listen.mockRestore()
    expect(hosts.length).toBeGreaterThanOrEqual(2)
    expect(hosts.every((h) => h === '127.0.0.1' || h === '::1')).toBe(true)

    const port = portOf(authorizeUrl)
    expect(await listens(port)).toBe(true)
    // A browser's spare connection, which says nothing.
    const spare = net.connect({ host: '127.0.0.1', port })
    await new Promise((resolve) => spare.once('connect', resolve))
    const gone = new Promise((resolve) => spare.once('close', resolve).once('error', () => {}))

    s.microsoft.script({ hang: true })
    const callback = s.microsoft.authorize(authorizeUrl)
    expect((await fetch(callback)).status).toBe(200)
    await gone
    // Closed as soon as the answer is there, before the sign-in ends.
    expect(s.signIns.get(id)?.state).toBe('waiting')
    expect(await listens(port)).toBe(false)
    await expect(fetch(callback)).rejects.toThrow()
    await s.microsoft.untilRequests(1)
    expect(s.microsoft.requests).toHaveLength(1)
  })
})

describe('a sign-in that does not go through', () => {
  afterEach(() => vi.useRealTimers())

  async function begin(s: Setup, prepare: (s: Setup, page: string) => string = (x, page) => x.microsoft.authorize(page)): Promise<MailSignIn> {
    const { id, authorizeUrl } = await s.signIns.start({ address: TEST_USER })
    const page = await fetch(prepare(s, authorizeUrl))
    expect(page.status).toBe(200)
    s.expectNoSecret(await page.text())
    const status = await s.ended(id)
    // Whatever happened: nothing was added, nothing was kept, nothing listens, nothing leaked.
    expect(s.mailboxes.count()).toBe(0)
    expect(s.db.prepare('SELECT count(*) FROM secrets').pluck().get()).toBe(0)
    expect(s.signedIn).toEqual([])
    expect(await listens(portOf(authorizeUrl))).toBe(false)
    expect(MailSignInSchema.parse(status)).toEqual(status)
    s.expectNoSecret(status, s.signIns)
    return status
  }

  it.each([
    ['access_denied', 'cancelled'],
    ['invalid_request', 'refused'],
    ['consent_required', 'refused'],
    ['temporarily_unavailable', 'server-error'],
    ['<script>alert(1)</script>', 'refused'],
  ])('Microsoft comes back with %s', async (error, code) => {
    const s = await setup()
    const status = await begin(s, (_, page) => callbackUrl(page, { error, error_description: `AADSTS65004: ${error}` }))
    expect(status).toMatchObject({ state: 'failed', error: code })
    expect(s.microsoft.requests).toEqual([])
    expect(s.log.join('\n')).not.toContain('script')
  })

  it('Microsoft comes back with no code, an endless one, or both a code and an error', async () => {
    for (const parameters of [{}, { code: '' }, { code: 'x'.repeat(8193) }, { code: 'fake-code', error: 'invalid_request' }]) {
      const s = await setup()
      expect(await begin(s, (_, page) => callbackUrl(page, parameters as Record<string, string>))).toMatchObject({ error: 'refused' })
      expect(s.microsoft.requests).toEqual([])
    }
  })

  const good = { token_type: 'Bearer', access_token: 'fake-access-x', refresh_token: 'fake-refresh-x', expires_in: 3600 }
  it.each<[string, Parameters<Setup['microsoft']['script']>[0], string]>([
    ['refuses the code', { status: 400, body: { error: 'invalid_grant', error_description: 'AADSTS70000 fake-code-1-value' } }, 'refused'],
    ['does not know the application', { status: 400, body: { error: 'unauthorized_client' } }, 'refused'],
    ['wants a secret', { status: 401, body: { error: 'invalid_client' } }, 'refused'],
    ['answers an error nobody knows', { status: 400, body: { error: 'fake-refresh-x' } }, 'refused'],
    ['answers an error in HTML', { status: 400, body: '<html>fake-code-1-value</html>' }, 'refused'],
    ['is down', { status: 503, body: 'down' }, 'server-error'],
    ['wants less traffic', { status: 429, body: {} }, 'server-error'],
    ['answers no JSON', { body: '{"access_token": "fake-access-x"' }, 'refused'],
    ['answers another type of token', { body: { ...good, token_type: 'mac' } }, 'refused'],
    ['leaves out the access token', { body: { ...good, access_token: undefined } }, 'refused'],
    ['leaves out the refresh token', { body: { ...good, refresh_token: undefined } }, 'refused'],
    ['gives a token with a line break', { body: { ...good, access_token: 'fake\r\nA1 LOGOUT' } }, 'refused'],
    ['gives a life that is no number', { body: { ...good, expires_in: 'soon' } }, 'refused'],
    ['answers too much', { body: { ...good, more: 'x'.repeat(70_000) } }, 'refused'],
    ['redirects', { status: 307, headers: { Location: 'http://127.0.0.1:1/' }, body: '' }, 'unreachable'],
    ['cuts the connection', { drop: true }, 'unreachable'],
  ])('the token endpoint %s', async (_what, script, code) => {
    const s = await setup()
    s.microsoft.secrets.push('fake-access-x', 'fake-refresh-x')
    s.microsoft.script(script)
    expect(await begin(s)).toMatchObject({ state: 'failed', error: code })
    // A code is used once, whatever comes of it.
    expect(s.microsoft.requests).toHaveLength(1)
  })

  it('ignores fields it does not know', async () => {
    const s = await setup()
    s.microsoft.accessTokens.add('fake-access-x')
    s.microsoft.script({ body: { ...good, id_token: 'x', foci: '1', nested: { a: [1] } } })
    expect(s.storedToken(await s.signIn())).toBe('fake-refresh-x')
  })

  it('nothing is at the token endpoint', async () => {
    const s = await setup()
    await s.microsoft.close()
    expect(await begin(s)).toMatchObject({ error: 'unreachable' })
  })

  it.each([
    ['another account', { AUTHENTICATE: 'NO AUTHENTICATE failed.' }, 'other-account'],
    ['IMAP switched off', { NAMESPACE: 'BAD User is authenticated but not connected.' }, 'imap-disabled'],
    ['IMAP switched off, said at once', { AUTHENTICATE: 'NO IMAP is disabled for this account' }, 'imap-disabled'],
    ['IMAP switched off, found at the inbox', { EXAMINE: 'BAD User is authenticated but not connected.' }, 'imap-disabled'],
    ['a mail server that is busy', { AUTHENTICATE: 'NO [UNAVAILABLE] Try again later' }, 'server-error'],
  ])('the mail server says: %s', async (_what, script, code) => {
    const s = await setup()
    for (const [name, reply] of Object.entries(script)) s.imap.script(name, { reply: reply as string })
    expect(await begin(s)).toMatchObject({ state: 'failed', error: code })
  })

  it('the account signed in is not the one of the address', async () => {
    const s = await setup()
    const { id, authorizeUrl } = await s.signIns.start({ address: 'someone-else@atelier.example' })
    await fetch(s.microsoft.authorize(authorizeUrl))
    expect(await s.ended(id)).toEqual(failed(id, 'other-account'))
    expect(s.mailboxes.count()).toBe(0)
    s.expectNoSecret(s.signIns.get(id))
  })

  it('the user cancels, before or after coming back', async () => {
    const s = await setup()
    const first = await s.signIns.start({ address: TEST_USER })
    expect(s.signIns.cancel(first.id)).toEqual(failed(first.id, 'cancelled'))
    expect(await listens(portOf(first.authorizeUrl))).toBe(false)
    await expect(fetch(s.microsoft.authorize(first.authorizeUrl))).rejects.toThrow()

    s.microsoft.script({ hang: true })
    const second = await s.signIns.start({ address: TEST_USER })
    await fetch(s.microsoft.authorize(second.authorizeUrl))
    await s.microsoft.untilRequests(1)
    s.signIns.cancel(second.id)
    // Waits for the abandoned work.
    await s.stop()
    expect(s.signIns.get(second.id)).toEqual(failed(second.id, 'cancelled'))
    expect(s.mailboxes.count()).toBe(0)
    expect(s.signIns.cancel(uuid())).toBeUndefined()
    s.expectNoSecret(s.signIns.get(first.id), s.signIns.get(second.id))
  })

  it('cancelling one that is done changes nothing', async () => {
    const s = await setup()
    const { id, authorizeUrl } = await s.signIns.start({ address: TEST_USER })
    await fetch(s.microsoft.authorize(authorizeUrl))
    const done = await s.ended(id)
    expect(s.signIns.cancel(id)).toEqual(done)
    expect(s.mailboxes.count()).toBe(1)
  })

  it('nobody comes back in ten minutes', async () => {
    const s = await setup()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { id, authorizeUrl } = await s.signIns.start({ address: TEST_USER })
    vi.advanceTimersByTime(SIGN_IN_TIMEOUT_MS - 1)
    expect(s.signIns.get(id)?.state).toBe('waiting')
    vi.advanceTimersByTime(1)
    expect(s.signIns.get(id)).toEqual(failed(id, 'timed-out'))
    vi.useRealTimers()
    expect(await listens(portOf(authorizeUrl))).toBe(false)
    await expect(fetch(s.microsoft.authorize(authorizeUrl))).rejects.toThrow()
    expect(s.microsoft.requests).toEqual([])
  })
})

describe('starting', () => {
  it('does not start without an application id', async () => {
    const s = await setup({ shippedApplicationId: MICROSOFT_APPLICATION_ID_PLACEHOLDER })
    await expect(s.signIns.start({ address: TEST_USER })).rejects.toMatchObject({ code: 'application-id-missing' })
    // The placeholder typed in as one's own is no id either.
    s.setApplicationId(MICROSOFT_APPLICATION_ID_PLACEHOLDER)
    await expect(s.signIns.start({ address: TEST_USER })).rejects.toMatchObject({ code: 'application-id-missing' })
    s.setApplicationId(OWN_CLIENT_ID)
    const { authorizeUrl } = await s.signIns.start({ address: TEST_USER })
    expect(params(authorizeUrl).get('client_id')).toBe(OWN_CLIENT_ID)
  })

  it('refuses an address already added, and a mailbox it cannot sign in to', async () => {
    const s = await setup()
    s.signedInBefore()
    await expect(s.signIns.start({ address: TEST_USER.toUpperCase() })).rejects.toMatchObject({ code: 'already-added' })
    await expect(s.signIns.start({ mailboxId: uuid() })).rejects.toMatchObject({ code: 'unknown-mailbox' })
  })

  it('notices an address added, or a mailbox removed, while the user was signing in', async () => {
    const s = await setup()
    const first = await s.signIns.start({ address: TEST_USER })
    const mailbox = s.signedInBefore()
    await fetch(s.microsoft.authorize(first.authorizeUrl))
    expect(await s.ended(first.id)).toEqual(failed(first.id, 'already-added'))

    const again = await s.signIns.start({ mailboxId: mailbox })
    s.mailboxes.delete(mailbox)
    await fetch(s.microsoft.authorize(again.authorizeUrl))
    expect(await s.ended(again.id)).toEqual(failed(again.id, 'cancelled'))
    expect(s.db.prepare('SELECT count(*) FROM secrets').pluck().get()).toBe(0)
  })

  it('keeps one sign-in for an address, and a few in all', async () => {
    const s = await setup()
    const both = await Promise.all([s.signIns.start({ address: TEST_USER }), s.signIns.start({ address: TEST_USER.toUpperCase() })])
    expect(both.map((b) => s.signIns.get(b.id)?.state).sort()).toEqual(['failed', 'waiting'])

    const others = []
    for (let i = 0; i < MAX_WAITING; i++) others.push(await s.signIns.start({ address: `n${i}@atelier.example` }))
    expect(both.map((b) => s.signIns.get(b.id)?.state)).toEqual(['failed', 'failed'])
    expect(others.map((o) => s.signIns.get(o.id)?.state)).toEqual(others.map(() => 'waiting'))
    await s.stop()
    expect(others.map((o) => s.signIns.get(o.id))).toEqual(others.map((o) => failed(o.id, 'cancelled')))
    for (const { authorizeUrl } of others) expect(await listens(portOf(authorizeUrl))).toBe(false)
    await expect(s.signIns.start({ address: TEST_USER })).rejects.toMatchObject({ code: 'stopped' })
  })
})
