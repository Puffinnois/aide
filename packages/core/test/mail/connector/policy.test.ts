// The promises of the plan: Aide only reads, always over verified TLS, and lets no secret out.
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { inspect } from 'node:util'
import { MAIL_PROVIDERS, MailHostSchema, MailPortSchema } from '@aide/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { READ_COMMANDS } from '../../../src/mail/connector/log.js'
import { connectMailbox, MAIL_PRESETS, type ConnectOptions } from '../../../src/mail/connector/index.js'
import { TEST_PASSWORD, TEST_USER, type ImapServerOptions, type ImapTestServer, type Script } from '../imap-server/index.js'
import { connect, connectTrustingTestCa, failure, optionsFor, startServer } from './helpers.js'

const SRC = fileURLToPath(new URL('../../../src/', import.meta.url))
const sources = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
  .filter((f) => f.endsWith('.ts'))
  .map((f) => ({ file: f.replaceAll('\\', '/'), code: readFileSync(`${SRC}${f}`, 'utf8') }))
const connector = sources.filter((s) => s.file.startsWith('mail/connector/'))

/** Everything the connector does, once. */
async function fullSession(server: ImapTestServer, overrides?: Partial<ConnectOptions>): Promise<void> {
  const uids = ['attachments', 'alternative', 'newsletter', 'nested'].map((name) => server.addFixture(name))
  const c = await connect(server, overrides)
  await c.openInbox()
  await c.listUids({ since: '2026-12-01', above: 100 })
  await c.findMissing(uids)
  await c.fetchTexts(await c.fetchHeads(uids))
  expect(await c.fetchAttachment(uids[0]!, { part: '2', name: 'relevé décembre.csv', size: 51 }, { maxBytes: 1000 })).not.toBeNull()
  const waiting = c.idle()
  // Without IDLE the first NOOP goes out at once.
  if (c.capabilities.has('IDLE')) await server.untilIdle()
  server.addFixture('base64')
  await waiting
  server.expunge(uids[1]!)
  await c.idle({ timeoutMs: 10 })
  await c.close()
}

describe('only reads', () => {
  const ALLOWED = [
    'AUTHENTICATE', 'CAPABILITY', 'EXAMINE', 'ID', 'IDLE', 'LIST', 'LOGIN', 'LOGOUT', 'LSUB', 'NAMESPACE', 'NOOP', 'STARTTLS', 'UID FETCH', 'UID SEARCH',
  ]

  it.each<ImapServerOptions>([
    {},
    { security: 'starttls' },
    { capabilities: ['IMAP4rev1'] },
    // Everything that tempts imapflow into more commands.
    { capabilities: ['IMAP4rev1', 'IMAP4rev2', 'AUTH=PLAIN', 'SASL-IR', 'ID', 'NAMESPACE', 'IDLE', 'ENABLE', 'CONDSTORE', 'QRESYNC', 'COMPRESS=DEFLATE', 'LIST-EXTENDED', 'LIST-STATUS', 'SPECIAL-USE', 'UTF8=ACCEPT', 'OBJECTID', 'BINARY', 'LITERAL+', 'MOVE'] },
  ])('sends nothing but reading commands (%o)', async (options) => {
    const server = await startServer(options)
    await fullSession(server)

    const sent = [...new Set(server.commands.map((c) => c.name))].sort()
    expect(sent.filter((name) => !ALLOWED.includes(name))).toEqual([])
    expect(sent).toEqual(expect.arrayContaining(['EXAMINE', 'LOGOUT', 'UID FETCH']))
    for (const { args } of server.commands.filter((c) => c.name === 'UID FETCH')) {
      expect(args).not.toMatch(/BODY\[|BINARY\[|RFC822(?!\.SIZE)/i)
      // Never the whole message, and never a part without a limit.
      expect(args).not.toMatch(/PEEK\[\]|PEEK\[TEXT\]|\](?!<\d+\.\d+>)/i)
    }
    expect(server.uids.some((uid) => server.wasMarkedSeen(uid))).toBe(false)
  })

  it('has the same list in the code', () => {
    expect([...READ_COMMANDS].sort()).toEqual(ALLOWED)
  })

  it('calls nothing of imapflow that writes, and has no way to send mail', () => {
    for (const { file, code } of connector) {
      expect(code, file).not.toMatch(/client\.(?:append|message(?:Delete|Copy|Move|Flags\w*)|setFlagColor|mailbox(?:Create|Rename|Delete|Subscribe|Unsubscribe|Close)|getMailboxLock|exec|run)\(/)
      expect(code, file).not.toMatch(/smtp|nodemailer|submission/i)
    }
    expect(connector.flatMap((s) => s.code.match(/mailboxOpen\([^)]*\)/g) ?? [])).toEqual(["mailboxOpen('INBOX', { readOnly: true })"])
    expect(sources.filter((s) => /from 'imapflow'/.test(s.code)).map((s) => s.file).sort()).toEqual(['mail/connector/imap.ts', 'mail/connector/log.ts', 'mail/connector/structure.ts'])
  })
})

describe('always over verified TLS', () => {
  it('trusts the test authority only when a test hands it over', async () => {
    for (const security of ['tls', 'starttls'] as const) {
      const server = await startServer({ security })
      expect(await failure(connectMailbox(optionsFor(server)))).toMatchObject({ code: 'certificate-refused', detail: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' })
      expect(server.signIns).toEqual([])
    }
    // No setting and no route can reach that argument: one call in the code, and it does not have it.
    const calls = sources.flatMap((s) => (s.code.match(/openImap\([^)]*\)/g) ?? []).map((call) => `${s.file}: ${call}`))
    expect(calls.sort()).toEqual(['mail/connector/imap.ts: openImap(options: ConnectOptions, trustOnly?: string)', 'mail/connector/index.ts: openImap(options)'])
  })

  it('still verifies when the environment says not to', async () => {
    vi.stubEnv('NODE_TLS_REJECT_UNAUTHORIZED', '0')
    try {
      expect(await failure(connectMailbox(optionsFor(await startServer())))).toMatchObject({ code: 'certificate-refused' })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('verifies the name typed in, not only the address', async () => {
    const server = await startServer()
    const named = { host: 'localhost', port: server.port, security: 'tls' } as const
    await (await connect(server, { server: named })).close()
    const other = await startServer({ certificate: 'wrong-host' })
    expect(await failure(connect(other, { server: { ...named, port: other.port } }))).toMatchObject({ code: 'certificate-refused' })
  })

  it('has a preset over TLS for every provider but "other"', () => {
    expect(Object.keys(MAIL_PRESETS).sort()).toEqual(MAIL_PROVIDERS.filter((p) => p !== 'other').sort())
    for (const { host, port, security } of Object.values(MAIL_PRESETS)) {
      expect(MailHostSchema.parse(host)).toBe(host)
      expect(MailPortSchema.parse(port)).toBe(993)
      expect(security).toBe('tls')
    }
  })
})

describe('lets no secret out', () => {
  afterEach(() => vi.restoreAllMocks())

  /** The password in every shape it takes on the wire or in a dump. */
  const SHAPES = [
    TEST_PASSWORD,
    TEST_PASSWORD.replace(/["\\]/g, '\\$&'),
    'fake-Pa',
    'word-4711',
    Buffer.from(TEST_PASSWORD).toString('base64').slice(0, -4),
    Buffer.from(`\0${TEST_USER}\0${TEST_PASSWORD}`).toString('base64').slice(0, -4),
  ]
  const clean = (text: string) => {
    for (const shape of SHAPES) expect(text).not.toContain(shape)
    expect(text).not.toContain(TEST_USER)
  }

  /** The log given to the connector, and everything written to the process's own output meanwhile. */
  function capture() {
    const log: string[] = []
    const output: string[] = []
    for (const stream of [process.stdout, process.stderr]) {
      vi.spyOn(stream, 'write').mockImplementation((chunk) => output.push(String(chunk)) > 0)
    }
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args: unknown[]) => void output.push(inspect(args)))
    }
    return { log, output, options: { log: (line: string) => void log.push(line) } }
  }

  it('logs a full session as counts', async () => {
    const seen = capture()
    await fullSession(await startServer(), seen.options)
    expect(seen.output).toEqual([])
    clean(seen.log.join('\n'))
    expect(seen.log).toEqual([
      'mail: connected (TLS)',
      expect.stringMatching(/^mail: connection closed \((?:[A-Z ]+ \d+(?:, |\)$))+/),
    ])
    expect(seen.log[1]).toMatch(/AUTHENTICATE 1, .*EXAMINE 1, UID SEARCH 2, UID FETCH \d+, IDLE 2, NOOP 2, LOGOUT 1/)
  })

  const echo = `NO [${TEST_PASSWORD.replace(/\W/g, '')}] Wrong password "${TEST_PASSWORD}" for ${TEST_USER}`
  it.each<[string, ImapServerOptions, { [command: string]: Script }]>([
    ['a refused sign-in that quotes the password', {}, { AUTHENTICATE: { reply: echo } }],
    ['the same with LOGIN', { capabilities: ['IMAP4rev1'] }, { LOGIN: { reply: echo } }],
    ['a command refused with the password', {}, { EXAMINE: { reply: echo } }],
    ['an app password required', {}, { AUTHENTICATE: { reply: `NO [ALERT] Application-specific password required, not ${TEST_PASSWORD}` } }],
    ['IMAP off', {}, { AUTHENTICATE: { reply: `NO ${TEST_USER} is not enabled for IMAP use` } }],
    ['a refused certificate', { certificate: 'expired' }, {}],
    ['no STARTTLS', { security: 'none' }, {}],
    ['a greeting that says goodbye with the password', { greeting: `* BYE ${TEST_PASSWORD}` }, {}],
    ['a greeting that is not IMAP', { greeting: `HTTP/1.1 ${TEST_PASSWORD}` }, {}],
    ['a cut in the sign-in', {}, { AUTHENTICATE: { drop: true } }],
    ['a server that never answers', {}, { AUTHENTICATE: { hang: true } }],
    ['an answer that cannot be read', {}, { EXAMINE: { reply: 'OK', before: [`* (((${TEST_PASSWORD}`, `* ${TEST_PASSWORD}`] } }],
  ])('%s', async (_what, options, script) => {
    const seen = capture()
    const server = await startServer(options)
    for (const [name, action] of Object.entries(script)) server.script(name, action)
    const timeouts = { connect: 300, command: 300 }
    const attempt = connectTrustingTestCa(optionsFor(server, { ...seen.options, timeouts })).then((c) => c.openInbox())
    const error = await failure(attempt)
    // `inspect` shows what JSON leaves out: a cause, a symbol, a hidden field.
    clean([error.message, error.stack, JSON.stringify(error), String(error), inspect(error, { depth: 9, showHidden: true })].join('\n'))
    clean(seen.log.join('\n'))
    expect(seen.log.some((line) => line.includes('failed'))).toBe(true)
    expect(seen.output).toEqual([])
  })
})
