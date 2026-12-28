// A running core whose mail servers are the scripted ones: a preset leads to the server the test
// gives for it, and a mailbox on another provider names its server itself.
import { ErrorSchema, MailboxSummarySchema, MICROSOFT_AUTHORIZE_URL, routePath, ROUTES, type CoreEvent, type MailboxSummary } from '@aide/shared'
import { expect } from 'vitest'
import type { CoreOptions, MailOptions } from '../../../src/index.js'
import { openImap } from '../../../src/mail/connector/imap.js'
import { MAIL_PRESETS, type ConnectMailbox, type MailTimeouts } from '../../../src/mail/connector/index.js'
import { apiCore, openEvents } from '../../money/api/helpers.js'
import { CLIENT_ID } from '../connector/oauth/helpers.js'
import { TEST_CA, TEST_PASSWORD, TEST_USER, type ImapTestServer } from '../imap-server/index.js'
import type { TokenTestServer } from '../imap-server/token-endpoint.js'

export const path = (route: string, id: string, index?: number | string) => routePath(route, { id, ...(index !== undefined && { index: String(index) }) })

export interface MailCoreOptions {
  presets?: Partial<Record<keyof typeof MAIL_PRESETS, ImapTestServer>>
  microsoft?: TokenTestServer
  applicationId?: string
  timeouts?: Partial<MailTimeouts>
  mail?: Partial<MailOptions>
  core?: Partial<CoreOptions>
}

export async function mailCore({ presets = {}, microsoft, applicationId = CLIENT_ID, timeouts = {}, mail = {}, core: more = {} }: MailCoreOptions = {}) {
  const connectMailbox: ConnectMailbox = (options) => {
    const preset = Object.entries(presets).find(([name]) => MAIL_PRESETS[name as keyof typeof MAIL_PRESETS].host === options.server.host)?.[1]
    return openImap({ ...options, timeouts, ...(preset && { server: { ...options.server, host: preset.host, port: preset.port } }) }, TEST_CA)
  }
  const log: string[] = []
  const core = await apiCore({
    log: (line) => void log.push(line),
    ...(microsoft && { microsoftFetch: (url, init) => fetch(url, init) }),
    mail: {
      connectMailbox,
      ...(microsoft && { microsoft: { endpoints: { authorize: MICROSOFT_AUTHORIZE_URL, token: microsoft.url }, shippedApplicationId: applicationId } }),
      ...mail,
    },
    ...more,
  })
  const socket = await openEvents(core.port, core.token)
  await socket.until((e) => e.type === 'hello')
  socket.clear()

  /** The code of a refusal, after checking the status. */
  const refused = async (res: Response, status: number): Promise<string> => {
    const text = await res.text()
    if (res.status !== status) expect.fail(`expected ${status}, got ${res.status}: ${text}`)
    return ErrorSchema.parse(JSON.parse(text)).error.code
  }
  const statusEvents = (id: string) => socket.events.filter((e) => e.type === 'mailbox.status' && e.mailboxId === id)
  const upToDate = (id: string) => socket.until((e) => e.type === 'mailbox.status' && e.mailboxId === id && e.status?.state === 'up-to-date')
  /** Adds a mailbox on this server, and waits until it is read. */
  const added = async (server: ImapTestServer): Promise<MailboxSummary> => {
    const mailbox = await core.send('POST', ROUTES.mailboxes, onServer(server), MailboxSummarySchema, 201)
    await upToDate(mailbox.id)
    await server.untilIdle()
    return mailbox
  }
  /** Adds a message to the inbox of a server in IDLE, and waits until it is stored. */
  const arrives = async (server: ImapTestServer, raw: string, receivedAt: Date) => {
    await server.untilIdle()
    const before = count(socket.events, 'mail.synced')
    server.add(raw, { receivedAt })
    await socket.until(() => count(socket.events, 'mail.synced') > before)
  }
  return { ...core, socket, log, refused, statusEvents, upToDate, added, arrives }
}

export type MailCore = Awaited<ReturnType<typeof mailCore>>

export const count = (events: readonly CoreEvent[], type: CoreEvent['type']) => events.filter((e) => e.type === type).length

/** The request that adds TEST_USER's mailbox on this server. */
export const onServer = (server: ImapTestServer, more: object = {}) => ({
  provider: 'other',
  address: TEST_USER,
  password: TEST_PASSWORD,
  host: server.host,
  port: server.port,
  security: server.options.security === 'tls' ? 'tls' : 'starttls',
  ...more,
})

/** An invented message, with any headers. */
export const mailFrom = (from: string, subject: string, headers: string[] = []): string =>
  [
    `Message-ID: <${subject.replace(/\W/g, '-')}@api.example>`,
    'Date: Thu, 10 Dec 2026 08:00:00 +0000',
    `From: ${from}`,
    `To: ${TEST_USER}`,
    `Subject: ${subject}`,
    ...headers,
    'Content-Type: text/plain; charset=utf-8',
    '',
    `Secretword text of ${subject}. See https://espace.cabinet.example/file`,
    '',
  ].join('\n')

export const NEWSLETTER = ['List-Unsubscribe: <https://canal.example/stop>', 'List-Id: <canal.example>']
