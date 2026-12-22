import { MICROSOFT_AUTHORIZE_URL } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { isMicrosoftSignInPage, signInPage } from '../src/microsoft-page.js'

const ID = '11111111-1111-4111-8111-111111111111'
const QUERY = `client_id=${ID}&redirect_uri=http%3A%2F%2Flocalhost%3A50123&scope=a%20b&state=fake-state_1`
const PAGE = `https://login.microsoftonline.com/common/oauth2/v2.0/authorize?${QUERY}`

describe('isMicrosoftSignInPage', () => {
  it("lets Microsoft's sign-in page through", () => {
    expect(PAGE.startsWith(MICROSOFT_AUTHORIZE_URL)).toBe(true)
    expect(isMicrosoftSignInPage(PAGE)).toBe(true)
  })

  it.each([
    ['another host', `https://login.evil.example/common/oauth2/v2.0/authorize?${QUERY}`],
    ['another Microsoft host', `https://login.live.com/common/oauth2/v2.0/authorize?${QUERY}`],
    ['http', PAGE.replace('https:', 'http:')],
    ['a host that starts the same', `https://login.microsoftonline.com.evil.example/common/oauth2/v2.0/authorize?${QUERY}`],
    ['a host that ends the same', `https://evil-login.microsoftonline.com/common/oauth2/v2.0/authorize?${QUERY}`],
    ['the host as a user name', `https://login.microsoftonline.com@evil.example/common/oauth2/v2.0/authorize?${QUERY}`],
    ['the host as a user name, bare', 'https://login.microsoftonline.com@evil.example/'],
    ['a user name', `https://someone@login.microsoftonline.com/common/oauth2/v2.0/authorize?${QUERY}`],
    ['a port', `https://login.microsoftonline.com:8443/common/oauth2/v2.0/authorize?${QUERY}`],
    ['the default port, spelled out', `https://login.microsoftonline.com:443/common/oauth2/v2.0/authorize?${QUERY}`],
    ['a final dot', `https://login.microsoftonline.com./common/oauth2/v2.0/authorize?${QUERY}`],
    ['a look-alike letter', `https://login.micros\u043eftonline.com/common/oauth2/v2.0/authorize?${QUERY}`],
    ['another path', `https://login.microsoftonline.com/common/oauth2/v2.0/logout?${QUERY}`],
    ['a longer path', `https://login.microsoftonline.com/common/oauth2/v2.0/authorize/x?${QUERY}`],
    ['another tenant', `https://login.microsoftonline.com/evil.example/oauth2/v2.0/authorize?${QUERY}`],
    ['a path that climbs', `https://login.microsoftonline.com/x/../common/oauth2/v2.0/authorize?${QUERY}`],
    ['no parameters', MICROSOFT_AUTHORIZE_URL],
    ['an empty query', `${MICROSOFT_AUTHORIZE_URL}?`],
    ['a fragment', `${PAGE}#x`],
    ['backslashes', PAGE.replace('https://', 'https:\\\\')],
    ['a space before', ` ${PAGE}`],
    ['a line break inside', PAGE.replace('common', 'com\nmon')],
    ['upper case', PAGE.replace('login', 'LOGIN')],
    ['a script', `javascript:open("${PAGE}")`],
    ['a file', 'file:///etc/passwd'],
    ['no URL', 'login.microsoftonline.com'],
    ['nothing', ''],
    ['undefined', undefined],
    ['an object', { href: PAGE }],
    ['a list', [PAGE]],
  ])('refuses %s', (_what, text) => {
    expect(isMicrosoftSignInPage(text)).toBe(false)
  })
})

describe('signInPage', () => {
  const core = { apiBase: 'http://127.0.0.1:1', token: 'fake-token' }
  const waiting = { id: ID, state: 'waiting', authorizeUrl: PAGE, expiresAt: '2026-12-21T10:00:00.000Z' }
  const answering = (body: unknown, status = 200) => {
    const asked: { url: string; authorization: string | null }[] = []
    const fetchImpl: typeof fetch = async (input, init) => {
      asked.push({ url: String(input), authorization: new Headers(init?.headers).get('authorization') })
      return new Response(JSON.stringify(body), { status })
    }
    return { asked, fetchImpl }
  }

  it('asks the core for the sign-in, and gives its page', async () => {
    const { asked, fetchImpl } = answering(waiting)
    expect(await signInPage(core, ID, fetchImpl)).toBe(PAGE)
    expect(asked).toEqual([{ url: `http://127.0.0.1:1/v1/mail-sign-ins/${ID}`, authorization: 'Bearer fake-token' }])
  })

  it('gives nothing for a sign-in that is over, unknown, or with another address', async () => {
    for (const [body, status] of [
      [{ id: ID, state: 'done', mailboxId: ID }, 200],
      [{ id: ID, state: 'failed', error: 'cancelled' }, 200],
      [waiting, 404],
      [{ ...waiting, authorizeUrl: 'https://login.microsoftonline.com@evil.example/' }, 200],
      ['nonsense', 200],
    ] as const) {
      expect(await signInPage(core, ID, answering(body, status).fetchImpl)).toBeNull()
    }
    const down: typeof fetch = () => Promise.reject(new Error('down'))
    expect(await signInPage(core, ID, down)).toBeNull()
  })

  it('takes an id and nothing else from the page', async () => {
    const { asked, fetchImpl } = answering(waiting)
    for (const id of [PAGE, '../settings', '', undefined, 3, { id: ID }]) expect(await signInPage(core, id, fetchImpl)).toBeNull()
    expect(asked).toEqual([])
  })
})
