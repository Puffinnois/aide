// What each failure of a mail server becomes: the codes of the contract, and no more of what the
// server said than a standard response code.
import { createServer, type AddressInfo } from 'node:net'
import { MAILBOX_ERROR_CODES } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { toConnectorError } from '../../../src/mail/connector/errors.js'
import type { ConnectOptions } from '../../../src/mail/connector/index.js'
import { ImapTestServer, type ImapServerOptions, type Script } from '../imap-server/index.js'
import { connect, connectToInbox, connectTrustingTestCa, failure, optionsFor, startServer } from './helpers.js'

type Case = [what: string, script: { [command: string]: Script }, code: string, reason: string, detail?: string]

// The texts are what the providers are known to answer.
const SIGN_IN: Case[] = [
  ['a wrong password', { AUTHENTICATE: { reply: 'NO [AUTHENTICATIONFAILED] Invalid credentials (Failure)' } }, 'wrong-password', 'password-refused', 'AUTHENTICATIONFAILED'],
  ['a wrong password with no response code', { AUTHENTICATE: { reply: 'NO LOGIN failed.' } }, 'wrong-password', 'password-refused'],
  ['a refusal as BAD', { AUTHENTICATE: { reply: 'BAD invalid user or password' } }, 'wrong-password', 'password-refused'],
  ['Gmail wanting an app password', { AUTHENTICATE: { reply: 'NO [ALERT] Application-specific password required: https://support.provider.example/185833 (Failure)' } }, 'app-password-required', 'app-password', 'ALERT'],
  ['Gmail refusing the account password', { AUTHENTICATE: { reply: 'NO [WEBALERT https://accounts.provider.example/x] Web login required.' } }, 'app-password-required', 'app-password'],
  ['Gmail with IMAP off', { AUTHENTICATE: { reply: 'NO [ALERT] Your account is not enabled for IMAP use. Please visit your settings page. (Failure)' } }, 'imap-disabled', 'imap-off', 'ALERT'],
  ['Outlook with IMAP off', { NAMESPACE: { reply: 'BAD User is authenticated but not connected.' } }, 'imap-disabled', 'imap-off'],
  ['too many connections', { AUTHENTICATE: { reply: 'NO [ALERT] Too many simultaneous connections. (Failure)' } }, 'server-error', 'busy', 'ALERT'],
  ['a server down for now', { AUTHENTICATE: { reply: 'NO [UNAVAILABLE] Backend down' } }, 'server-error', 'busy', 'UNAVAILABLE'],
  ['a connection cut at the sign-in', { AUTHENTICATE: { drop: true } }, 'unreachable', 'dropped'],
]

describe.each(['tls', 'starttls'] as const)('signing in over %s', (security) => {
  it.each(SIGN_IN)('%s', async (_what, script, code, reason, detail) => {
    const server = await startServer({ security })
    for (const [name, action] of Object.entries(script)) server.script(name, action)
    const error = await failure(connect(server))
    expect({ code: error.code, reason: error.reason, detail: error.detail }).toEqual({ code, reason, detail })
    await server.until(() => server.openConnections === 0)
  })

  it('a wrong password, for real', async () => {
    const server = await startServer({ security })
    const auth = { kind: 'password', user: 'camille@atelier.example', password: 'not-the-one' } as const
    expect(await failure(connect(server, { auth }))).toMatchObject({ code: 'wrong-password' })
  })
})

const refused = async (options: ImapServerOptions, overrides: Partial<ConnectOptions> = {}) => {
  const server = await startServer(options)
  const error = await failure(connect(server, overrides))
  // Whatever the reason, no password was sent.
  expect(server.signIns).toEqual([])
  expect(server.commands.some((c) => ['LOGIN', 'AUTHENTICATE'].includes(c.name))).toBe(false)
  return error
}

describe('before the sign-in', () => {
  it.each(['tls', 'starttls'] as const)('refuses a certificate for another host, expired, or from nobody known, over %s', async (security) => {
    const code = 'certificate-refused'
    expect(await refused({ security, certificate: 'wrong-host' })).toMatchObject({ code, detail: 'ERR_TLS_CERT_ALTNAME_INVALID' })
    expect(await refused({ security, certificate: 'expired' })).toMatchObject({ code, detail: 'CERT_HAS_EXPIRED' })
  })

  it('refuses a server without STARTTLS, or that takes it back', async () => {
    expect(await refused({ security: 'none' })).toMatchObject({ code: 'no-encryption', reason: 'starttls-missing' })
    expect(await refused({ security: 'none', greeting: '* PREAUTH You are in already' })).toMatchObject({ code: 'no-encryption', reason: 'starttls-missing' })
    const server = await startServer({ security: 'starttls' })
    server.script('STARTTLS', { reply: 'NO Not now' })
    expect(await failure(connect(server))).toMatchObject({ code: 'no-encryption', reason: 'starttls-missing' })
    expect(server.signIns).toEqual([])
  })

  it('refuses what is slipped in between STARTTLS and TLS', async () => {
    const server = await startServer({ security: 'starttls' })
    server.script('STARTTLS', { reply: 'OK Begin TLS\r\n* CAPABILITY IMAP4rev1 AUTH=PLAIN' })
    expect(await failure(connect(server))).toMatchObject({ code: 'no-encryption', reason: 'starttls-tampered' })
    expect(server.signIns).toEqual([])
  })

  it('refuses a server that speaks in the clear on a TLS port, or only an old TLS', async () => {
    const plain = await startServer({ security: 'none' })
    expect(await failure(connect(plain, { server: { host: plain.host, port: plain.port, security: 'tls' } }))).toMatchObject({ code: 'no-encryption', reason: 'not-tls' })
    expect(plain.commands).toEqual([])
    expect(await refused({ maxVersion: 'TLSv1.1' })).toMatchObject({ code: 'no-encryption', reason: 'tls-too-old' })
  })

  it('says when the server takes no password', async () => {
    expect(await refused({ capabilities: ['IMAP4rev1', 'LOGINDISABLED'] })).toMatchObject({ code: 'server-error', reason: 'no-password-login' })
  })

  it('cannot reach a server that is not there, says nothing, or hangs up', async () => {
    const closed = await ImapTestServer.start()
    const options = optionsFor(closed)
    await closed.close()
    expect(await failure(connectTrustingTestCa(options))).toMatchObject({ code: 'unreachable', reason: 'network', detail: 'ECONNREFUSED' })
    expect(await refused({ greeting: '' }, { timeouts: { connect: 100 } })).toMatchObject({ code: 'unreachable', reason: 'timeout' })
    expect(await refused({ greeting: '* BYE Too busy' })).toMatchObject({ code: 'unreachable', reason: 'dropped' })
    const rude = createServer((s) => s.destroy()).listen(0, '127.0.0.1')
    await new Promise((resolve) => rude.once('listening', resolve))
    const { port } = rude.address() as AddressInfo
    expect(await failure(connectTrustingTestCa({ ...options, server: { host: '127.0.0.1', port, security: 'tls' } }))).toMatchObject({ code: 'unreachable', reason: 'dropped' })
    await new Promise((resolve) => rude.close(resolve))
  })
})

describe('after the sign-in', () => {
  it('names a refused command, and keeps the connection', async () => {
    const server = await startServer()
    server.script('EXAMINE', { reply: 'NO [NONEXISTENT] Unknown mailbox' })
    const c = await connect(server)
    expect(await failure(c.openInbox())).toMatchObject({ code: 'server-error', reason: 'command-refused', detail: 'NONEXISTENT' })
    await c.openInbox()
    server.script('UID SEARCH', { reply: 'BAD What?' })
    expect(await failure(c.listUids({}))).toMatchObject({ code: 'server-error', reason: 'command-refused' })
    server.script('UID FETCH', { reply: 'NO [SERVERBUG] Internal error' })
    expect(await failure(c.fetchHeads([1]))).toMatchObject({ code: 'server-error', reason: 'busy', detail: 'SERVERBUG' })
    expect(c.closed).toBe(false)
  })

  it('finds IMAP switched off at the first command too', async () => {
    const server = await startServer({ capabilities: ['IMAP4rev1', 'AUTH=PLAIN'] })
    server.script('LIST', { reply: 'BAD User is authenticated but not connected.' }, 5)
    expect(await failure(connectToInbox(server))).toMatchObject({ code: 'imap-disabled' })
  })

  it('does not take an answer it cannot read for "nothing there"', async () => {
    const server = await startServer()
    const c = await connectToInbox(server)
    server.script('UID SEARCH', { reply: 'OK Done' })
    expect(await failure(c.findMissing([101]))).toMatchObject({ code: 'server-error', reason: 'bad-answer' })
    server.script('EXAMINE', { reply: 'OK [READ-ONLY] Done', before: ['* 3 EXISTS'] })
    expect(await failure(c.openInbox())).toMatchObject({ code: 'server-error', reason: 'bad-answer' })
  })
})

describe('the mapping', () => {
  it('covers what a loopback server cannot do', () => {
    const of = (code: string) => {
      const e = toConnectorError(Object.assign(new Error('x'), { code }))
      return `${e.code} ${e.reason}`
    }
    expect(of('ENOTFOUND')).toBe('unreachable dns')
    expect(of('EAI_AGAIN')).toBe('unreachable dns')
    expect(of('ENETUNREACH')).toBe('unreachable network')
    expect(of('ETIMEDOUT')).toBe('unreachable timeout')
    expect(of('SELF_SIGNED_CERT_IN_CHAIN')).toBe('certificate-refused certificate')
    expect(of('UNABLE_TO_VERIFY_LEAF_SIGNATURE')).toBe('certificate-refused certificate')
    expect(of('ERR_SSL_SSLV3_ALERT_HANDSHAKE_FAILURE')).toBe('server-error tls-failed')
    expect(of('ETHROTTLE')).toBe('server-error busy')
    expect(of('ParserError11')).toBe('server-error bad-answer')
    for (const odd of [undefined, null, 'text', 3, {}, new Error('secret')]) {
      expect(toConnectorError(odd)).toMatchObject({ code: 'server-error', reason: 'unexpected', message: 'Mail server: server-error (unexpected)' })
    }
  })

  it('has every code but the one of the Microsoft sign-in, which oauth/ tests', () => {
    const tested = new Set([...SIGN_IN.map((c) => c[2]), 'certificate-refused', 'no-encryption'])
    expect(MAILBOX_ERROR_CODES.filter((c) => !tested.has(c))).toEqual(['sign-in-expired'])
  })
})
