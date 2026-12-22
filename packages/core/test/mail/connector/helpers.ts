import { afterEach, expect } from 'vitest'
import { openImap } from '../../../src/mail/connector/imap.js'
import { MailConnectorError, type ConnectMailbox, type ConnectOptions, type MailConnection } from '../../../src/mail/connector/index.js'
import { ImapTestServer, TEST_CA, TEST_PASSWORD, TEST_USER, type ImapServerOptions } from '../imap-server/index.js'

/** `connectMailbox`, trusting the test authority and no other. For any code that takes its connector as an option. */
export const connectTrustingTestCa: ConnectMailbox = (options) => openImap(options, TEST_CA)

const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

export async function startServer(options?: ImapServerOptions): Promise<ImapTestServer> {
  const server = await ImapTestServer.start(options)
  cleanups.push(() => server.close())
  return server
}

export const optionsFor = (server: ImapTestServer, overrides: Partial<ConnectOptions> = {}): ConnectOptions => ({
  server: { host: server.host, port: server.port, security: server.options.security === 'tls' ? 'tls' : 'starttls' },
  auth: { kind: 'password', user: TEST_USER, password: TEST_PASSWORD },
  log: () => {},
  ...overrides,
})

export async function connect(server: ImapTestServer, overrides?: Partial<ConnectOptions>): Promise<MailConnection> {
  const connection = await connectTrustingTestCa(optionsFor(server, overrides))
  cleanups.push(() => connection.close())
  return connection
}

export async function connectToInbox(server: ImapTestServer, overrides?: Partial<ConnectOptions>): Promise<MailConnection> {
  const connection = await connect(server, overrides)
  await connection.openInbox()
  return connection
}

/** The error of a call that must fail. */
export async function failure(call: Promise<unknown>): Promise<MailConnectorError> {
  const error = await call.then(
    () => expect.fail('expected a failure'),
    (e: unknown) => e,
  )
  expect(error).toBeInstanceOf(MailConnectorError)
  return error as MailConnectorError
}
