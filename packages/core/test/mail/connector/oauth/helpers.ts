import { inspect } from 'node:util'
import { MICROSOFT_AUTHORIZE_URL, type MailSignIn } from '@aide/shared'
import { afterEach, expect, vi } from 'vitest'
import type { Clock } from '../../../../src/clock.js'
import { deriveSecretKeys } from '../../../../src/keys.js'
import { openImap } from '../../../../src/mail/connector/imap.js'
import type { ConnectMailbox } from '../../../../src/mail/connector/index.js'
import { createMicrosoftSignIn, type MicrosoftSignInDeps } from '../../../../src/mail/connector/oauth/index.js'
import { SecretStore } from '../../../../src/mail/stores/secrets.js'
import { randomKey } from '../../../helpers.js'
import { mailStores, newMailbox, T0 } from '../../helpers.js'
import { TEST_CA, TEST_USER } from '../../imap-server/index.js'
import { TokenTestServer } from '../../imap-server/token-endpoint.js'
import { startServer } from '../helpers.js'

export const CLIENT_ID = '11111111-1111-4111-8111-111111111111'
export const OWN_CLIENT_ID = '22222222-2222-4222-8222-222222222222'

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/** A clock the test moves. Timers are not affected. */
export function movableClock(start = '2026-12-21T09:00:00.000Z'): Clock & { advance: (ms: number) => void } {
  let at = Date.parse(start)
  return { now: () => new Date(at).toISOString(), today: () => new Date(at).toISOString().slice(0, 10), advance: (ms) => void (at += ms) }
}

/** Microsoft, the mail server and Aide's side of the sign-in, on the loopback address. */
export async function setup(overrides: Partial<MicrosoftSignInDeps> = {}) {
  const microsoft = await TokenTestServer.start()
  cleanups.push(() => microsoft.close())
  const imap = await startServer({ accessTokens: microsoft.accessTokens })
  const stores = mailStores()
  const secrets = new SecretStore(stores.db, deriveSecretKeys(Buffer.from(randomKey(), 'hex')))
  const log: string[] = []
  const signedIn: [string, boolean][] = []
  const clock = movableClock()
  // Outlook's own server becomes the scripted one.
  const connect: ConnectMailbox = (options) => openImap({ ...options, server: { host: imap.host, port: imap.port, security: 'tls' } }, TEST_CA)
  const outlook = createMicrosoftSignIn({
    db: stores.db,
    stores,
    secrets,
    connect,
    fetch: (url, init) => fetch(url, init),
    clock,
    log: (line) => void log.push(line),
    onSignedIn: (id, added) => void signedIn.push([id, added]),
    endpoints: { authorize: MICROSOFT_AUTHORIZE_URL, token: microsoft.url },
    shippedApplicationId: CLIENT_ID,
    ...overrides,
  })
  cleanups.push(() => outlook.stop())

  /** The state of a sign-in once it is no longer waiting. */
  const ended = (id: string): Promise<MailSignIn> =>
    vi.waitFor(() => {
      const status = outlook.signIns.get(id)
      if (status === undefined || status.state === 'waiting') throw new Error('still waiting')
      return status
    }, { interval: 5, timeout: 10_000 })

  /** The whole sign-in of a new mailbox. */
  const signIn = async (address = TEST_USER): Promise<string> => {
    const { id, authorizeUrl } = await outlook.signIns.start({ address })
    await fetch(microsoft.authorize(authorizeUrl))
    const status = await ended(id)
    if (status.state !== 'done') throw new Error(`ended ${JSON.stringify(status)}`)
    return status.mailboxId
  }

  /** A mailbox signed in earlier, with this refresh token and no access token in memory. */
  const signedInBefore = (refreshToken = 'fake-refresh-0-value', address = TEST_USER): string => {
    const { id } = stores.mailboxes.create(newMailbox({ provider: 'outlook', signInMode: 'oauth', address }), T0)
    secrets.save(id, 'oauth-refresh-token', refreshToken, T0)
    microsoft.refreshToken = refreshToken
    microsoft.secrets.push(refreshToken)
    return id
  }
  const storedToken = (id: string) => secrets.read(id, 'oauth-refresh-token')

  /** No code, token or verifier in any of these, nor in the log. */
  const expectNoSecret = (...things: unknown[]) => {
    const verifiers = microsoft.requests.flatMap((r) => (r.code_verifier === undefined ? [] : [r.code_verifier]))
    const text = [
      ...log,
      ...things.flatMap((t) => [inspect(t, { depth: 9, showHidden: true }), JSON.stringify(t), String(t), ...(t instanceof Error ? [t.message, t.stack ?? ''] : [])]),
    ].join('\n')
    for (const secret of [...microsoft.secrets, ...verifiers]) {
      expect(text).not.toContain(secret)
      expect(text).not.toContain(Buffer.from(secret).toString('base64').replace(/=+$/, '').slice(0, -1))
    }
    expect(log.join('\n')).not.toContain(TEST_USER)
    expect(text).not.toMatch(/AADSTS/)
  }
  return { ...stores, ...outlook, secrets, microsoft, imap, log, signedIn, clock, ended, signIn, signedInBefore, storedToken, expectNoSecret }
}

export type Setup = Awaited<ReturnType<typeof setup>>
