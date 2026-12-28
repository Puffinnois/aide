// The connector on imapflow. The library can also write, connect without TLS and log what it
// sends; this file is the only one that holds its client, and gives out reading calls alone.
import { ImapFlow, type FetchMessageObject, type FetchQueryObject, type ImapFlowOptions, type SearchObject } from 'imapflow'
import { attachmentPart, decodePart, PARSE_LIMITS, textParts, type FetchedPart } from '../parse/index.js'
import { MailConnectorError, toConnectorError } from './errors.js'
import { CommandLog } from './log.js'
import { partStructure } from './structure.js'
import type {
  CallOptions,
  ConnectOptions,
  ExpectedAttachment,
  FetchedAttachment,
  IdleResult,
  InboxState,
  MailAuth,
  MailConnection,
  MailTimeouts,
  MessageHead,
  UidQuery,
} from './types.js'

const TIMEOUTS: MailTimeouts = { connect: 45_000, command: 60_000, fetch: 120_000, close: 5_000 }

/** Servers may drop a session idle for 30 minutes, and home routers forget one much sooner. */
const IDLE_MS = 9 * 60_000
const MAX_IDLE_MS = 28 * 60_000
/** Before IDLE is sent again to a server that ended it by itself. */
const IDLE_AGAIN_MS = 5_000

/** The parser's limit does not count line ends: this much is always past it, so a longer block is refused there. */
const HEADER_BYTES = Math.ceil((PARSE_LIMITS.headerBytes * 33) / 32) + 2
/** Of one text part, as it travels: eight times the text kept. */
export const TEXT_PART_BYTES = PARSE_LIMITS.textPartBytes
/** Of all the text parts of one message. */
const MESSAGE_TEXT_BYTES = 2 * TEXT_PART_BYTES
const ATTACHMENT_CHUNK = 1024 * 1024
const HEADS_PER_FETCH = 50
const TEXTS_PER_FETCH = 25
const TEXT_BYTES_PER_FETCH = 8 * 1024 * 1024
const UIDS_PER_SEARCH = 500

/** "3:5,9" */
function uidSet(uids: readonly number[]): string {
  const ranges: [number, number][] = []
  for (const uid of [...uids].sort((a, b) => a - b)) {
    const last = ranges.at(-1)
    if (last !== undefined && uid <= last[1] + 1) last[1] = uid
    else ranges.push([uid, uid])
  }
  return ranges.map(([a, b]) => (a === b ? `${a}` : `${a}:${b}`)).join(',')
}

const chunks = <T>(list: readonly T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size))

function credentials(auth: MailAuth): NonNullable<ImapFlowOptions['auth']> {
  switch (auth.kind) {
    case 'password':
      return { user: auth.user, pass: auth.password }
    case 'xoauth2':
      return { user: auth.user, accessToken: auth.accessToken }
  }
}

/** `trustOnly`: for tests alone (index.ts never passes it, and connector/policy.test.ts checks that nothing else calls this). */
export async function openImap(options: ConnectOptions, trustOnly?: string): Promise<MailConnection> {
  const { server, auth, log, signal } = options
  const timeouts = { ...TIMEOUTS, ...options.timeouts }
  signal?.throwIfAborted()
  const commands = new CommandLog()
  const client = new ImapFlow({
    host: server.host,
    port: server.port,
    // Without `doSTARTTLS: true` imapflow would go on in the clear when the server offers no
    // STARTTLS. With it, it fails before any sign-in.
    ...(server.security === 'tls' ? { secure: true } : { secure: false, doSTARTTLS: true }),
    tls: {
      // Said aloud: the default can be switched off from the environment.
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
      ...(trustOnly === undefined ? {} : { ca: trustOnly }),
    },
    auth: credentials(auth),
    logger: commands.logger,
    // Some servers want a name before they answer. No version, no operating system.
    clientInfo: { name: 'Aide', version: '', vendor: '', 'support-url': '', os: '' },
    // No ENABLE and no COMPRESS: neither brings anything to reading a few parts.
    disableAutoEnable: true,
    disableCompression: true,
    disableAutoIdle: true,
    connectionTimeout: timeouts.connect,
    greetingTimeout: timeouts.connect,
    // Every call has its own limit. This one would break a quiet IDLE.
    socketTimeout: MAX_IDLE_MS + 60_000,
    // Above the largest part asked for; imapflow's defaults are 1 GB.
    maxLiteralSize: 2 * TEXT_PART_BYTES,
    maxLineLength: 16 * 1024 * 1024,
    maxResponseSize: 24 * 1024 * 1024,
  })
  const connection = new ImapConnection(client, commands, timeouts, log, auth.kind)
  await connection.start({ signal })
  log(`mail: connected (${server.security === 'tls' ? 'TLS' : 'STARTTLS'})`)
  return connection
}

/** Sends one command, within a time limit and the caller's signal. */
type Step = <T>(limitMs: number, send: () => Promise<T>) => Promise<T>

class ImapConnection implements MailConnection {
  private busy = false
  private wasClosed = false
  private closing: Promise<void> | undefined
  /** Why the connection ended: the call in flight only learns that it did. */
  private fatal: MailConnectorError | undefined
  private arrived = false
  private expunged = 0
  private wake: (() => void) | undefined

  constructor(
    private readonly client: ImapFlow,
    private readonly commands: CommandLog,
    private readonly timeouts: MailTimeouts,
    private readonly log: (line: string) => void,
    private readonly signIn: MailAuth['kind'],
  ) {
    client.on('error', (error: unknown) => (this.fatal ??= toConnectorError(error, signIn)))
    client.on('close', () => this.end())
    client.on('exists', ({ count, prevCount }) => {
      if (count <= prevCount) return
      this.arrived = true
      this.wake?.()
    })
    client.on('expunge', () => {
      this.expunged++
      this.wake?.()
    })
  }

  get closed(): boolean {
    return this.wasClosed
  }

  get capabilities(): ReadonlySet<string> {
    return new Set([...this.client.capabilities.keys()].map((c) => c.toUpperCase()))
  }

  start(options: CallOptions): Promise<void> {
    return this.call('connect', options, async (step) => {
      try {
        await step(this.timeouts.connect, () => this.client.connect())
      } catch (error) {
        this.client.close()
        throw error
      }
    })
  }

  openInbox(options: CallOptions = {}): Promise<InboxState> {
    return this.call('open', options, async (step) => {
      const box = await step(this.timeouts.command, () => this.client.mailboxOpen('INBOX', { readOnly: true }))
      const uidValidity = Number(box.uidValidity ?? 0)
      // Without it no UID can be trusted from one session to the next.
      if (!Number.isSafeInteger(uidValidity) || uidValidity <= 0) throw new MailConnectorError('server-error', 'bad-answer')
      return { uidValidity, uidNext: box.uidNext || null, count: box.exists }
    })
  }

  listUids({ since, above }: UidQuery, options: CallOptions = {}): Promise<number[]> {
    const query: SearchObject = {
      ...(since === undefined ? {} : { since: new Date(`${since}T00:00:00Z`) }),
      ...(above === undefined ? {} : { uid: `${above + 1}:*` }),
    }
    return this.call('search', options, async (step) => {
      const uids = await this.search(step, query)
      // "*" is the last message, and a range has no order: "101:*" gives 100 when nothing is newer.
      return above === undefined ? uids : uids.filter((uid) => uid > above)
    })
  }

  findMissing(uids: readonly number[], options: CallOptions = {}): Promise<number[]> {
    return this.call('search', options, async (step) => {
      const there = new Set<number>()
      for (const some of chunks(uids, UIDS_PER_SEARCH)) {
        for (const uid of await this.search(step, { uid: uidSet(some) })) there.add(uid)
      }
      return uids.filter((uid) => !there.has(uid))
    })
  }

  private async search(step: Step, query: SearchObject): Promise<number[]> {
    // `strict`: an answer that cannot be read must not pass for "no such message".
    const found = await step(this.timeouts.command, () => this.client.search(query, { uid: true, strict: true }))
    if (!Array.isArray(found)) throw new MailConnectorError('server-error', 'command-refused')
    return found
  }

  /** imapflow fetches with BODY.PEEK, always: reading marks nothing as read. */
  private fetch(step: Step, uids: readonly number[], query: FetchQueryObject): Promise<FetchMessageObject[]> {
    return step(this.timeouts.fetch, () => this.client.fetchAll(uidSet(uids), { uid: true, ...query }, { uid: true }))
  }

  fetchHeads(uids: readonly number[], options: CallOptions = {}): Promise<MessageHead[]> {
    return this.call('fetch', options, async (step) => {
      const heads: MessageHead[] = []
      for (const some of chunks(uids, HEADS_PER_FETCH)) {
        const asked = new Set(some)
        const query = { internalDate: true, size: true, bodyStructure: true, bodyParts: [{ key: 'HEADER', maxLength: HEADER_BYTES }] }
        for (const m of await this.fetch(step, some, query)) {
          if (!asked.delete(m.uid)) continue
          heads.push({
            uid: m.uid,
            receivedAt: m.internalDate instanceof Date ? m.internalDate.toISOString() : null,
            size: m.size ?? 0,
            header: m.headers || new Uint8Array(),
            structure: m.bodyStructure === undefined ? null : partStructure(m.bodyStructure),
          })
        }
      }
      return heads
    })
  }

  fetchTexts(heads: readonly MessageHead[], options: CallOptions = {}): Promise<Map<number, Map<string, FetchedPart>>> {
    // Most messages have the same few part numbers: those are asked for together.
    const groups = new Map<string, { uid: number; bytes: number; sizes: Map<string, number> }[]>()
    const texts = new Map<number, Map<string, FetchedPart>>()
    for (const { uid, structure } of heads) {
      const sizes = new Map<string, number>()
      let bytes = 0
      for (const { part, size } of structure === null ? [] : textParts(structure)) {
        if (bytes >= MESSAGE_TEXT_BYTES) break
        sizes.set(part, size)
        bytes += Math.min(size, TEXT_PART_BYTES)
      }
      if (sizes.size === 0) {
        texts.set(uid, new Map())
        continue
      }
      const key = [...sizes.keys()].join(' ')
      groups.set(key, [...(groups.get(key) ?? []), { uid, bytes, sizes }])
    }

    return this.call('fetch', options, async (step) => {
      for (const [key, group] of groups) {
        const bodyParts = key.split(' ').map((part) => ({ key: part, maxLength: TEXT_PART_BYTES }))
        while (group.length > 0) {
          let count = 0
          let bytes = 0
          while (count < Math.min(group.length, TEXTS_PER_FETCH) && (count === 0 || bytes < TEXT_BYTES_PER_FETCH)) bytes += group[count++]?.bytes ?? 0
          const batch = new Map(group.splice(0, count).map((m) => [m.uid, m.sizes]))
          for (const m of await this.fetch(step, [...batch.keys()], { bodyParts })) {
            const sizes = batch.get(m.uid)
            if (sizes === undefined) continue
            const parts = new Map<string, FetchedPart>()
            for (const [part, size] of sizes) {
              const got = m.bodyParts?.get(part)
              // The size is the server's word, and some servers are wrong: it only says whether a part that fills the cap goes on.
              if (got) parts.set(part, { bytes: got.subarray(0, TEXT_PART_BYTES), cut: got.length > TEXT_PART_BYTES || (got.length === TEXT_PART_BYTES && size !== got.length) })
            }
            texts.set(m.uid, parts)
          }
        }
      }
      return texts
    })
  }

  fetchAttachment(uid: number, expected: ExpectedAttachment, options: CallOptions & { maxBytes: number }): Promise<FetchedAttachment | null> {
    const { maxBytes } = options
    return this.call('attachment', options, async (step) => {
      const only = async (query: FetchQueryObject) => (await this.fetch(step, [uid], query)).find((m) => m.uid === uid)
      const structure = (await only({ bodyStructure: true }))?.bodyStructure
      if (structure === undefined) return null
      const listed = attachmentPart(partStructure(structure), expected.part)
      if (listed === undefined || listed.name !== expected.name || (expected.size !== null && listed.size !== expected.size)) {
        throw new MailConnectorError('server-error', 'part-changed')
      }
      // Worked out from the encoded size, it can be two bytes over.
      if (listed.size > maxBytes + 2 && listed.encoding !== 'quoted-printable') throw new MailConnectorError('server-error', 'part-too-large')

      // Base64 is 4/3 and its line ends; quoted-printable at worst three characters a byte, and its own.
      const ratio = listed.encoding === 'base64' ? 1.5 : listed.encoding === 'quoted-printable' ? 3.2 : 1
      const most = Math.ceil(maxBytes * ratio) + 1024
      const pieces: Buffer[] = []
      let total = 0
      for (;;) {
        const m = await only({ bodyParts: [{ key: expected.part, start: total, maxLength: ATTACHMENT_CHUNK }] })
        if (m === undefined) return null
        const got = m.bodyParts?.get(expected.part) || Buffer.alloc(0)
        // A server that does not know partial fetches sends the start each time. imapflow keeps
        // where a piece starts in a field its types leave out.
        const from = (m as { partialOrigins?: Map<string, number> }).partialOrigins?.get(expected.part)
        if (total > 0 && got.length > 0 && from !== total) throw new MailConnectorError('server-error', 'bad-answer')
        pieces.push(got)
        total += got.length
        if (total > most) throw new MailConnectorError('server-error', 'part-too-large')
        // A short piece is the last one, unless the server announced more.
        if (got.length === 0 || (got.length !== ATTACHMENT_CHUNK && total >= listed.encodedSize) || total === listed.encodedSize) break
      }
      const bytes = await decodePart(Buffer.concat(pieces), listed.encoding)
      if (bytes.length > maxBytes) throw new MailConnectorError('server-error', 'part-too-large')
      return { name: listed.name, type: listed.type, bytes }
    })
  }

  idle({ signal, timeoutMs = IDLE_MS }: CallOptions & { timeoutMs?: number } = {}): Promise<IdleResult> {
    // The signal is not given to `call`: here it only ends the wait.
    return this.call('idle', {}, async (step) => {
      if (signal?.aborted) return { reason: 'aborted' }
      if (!this.changed) {
        const timers = new Set<NodeJS.Timeout>()
        const after = (ms: number, then: () => void) => timers.add(setTimeout(then, ms))
        let onAbort = () => {}
        let waiting = true
        const over = new Promise<void>((resolve) => {
          const stop = () => {
            waiting = false
            resolve()
          }
          this.wake = stop
          onAbort = stop
          signal?.addEventListener('abort', stop, { once: true })
          after(Math.min(timeoutMs, MAX_IDLE_MS), stop)
        })
        try {
          while (waiting && !this.wasClosed) {
            // On a server without IDLE, imapflow asks with NOOP every two minutes instead.
            await Promise.race([over, this.client.idle().catch(() => {})])
            if (waiting && !this.wasClosed) await Promise.race([over, new Promise<void>((resolve) => after(IDLE_AGAIN_MS, resolve))])
          }
        } finally {
          this.wake = undefined
          signal?.removeEventListener('abort', onAbort)
          for (const timer of timers) clearTimeout(timer)
        }
        // Any command ends IDLE. This one also brings what the server still had to say.
        await step(this.timeouts.command, () => this.client.noop())
        if (this.wasClosed) throw new MailConnectorError('unreachable', 'dropped')
      }
      if (!this.changed) return { reason: signal?.aborted ? 'aborted' : 'timeout' }
      const result: IdleResult = { reason: 'changed', arrived: this.arrived, expunged: this.expunged }
      this.arrived = false
      this.expunged = 0
      return result
    })
  }

  private get changed(): boolean {
    return this.arrived || this.expunged > 0
  }

  close(): Promise<void> {
    return (this.closing ??= this.sayGoodbye())
  }

  private async sayGoodbye(): Promise<void> {
    if (this.wasClosed) return
    const timer = setTimeout(() => this.client.close(), this.timeouts.close)
    try {
      // A call still running would keep the goodbye waiting behind it.
      if (!this.busy) await this.client.logout()
    } catch {
      // Gone already.
    } finally {
      clearTimeout(timer)
      this.client.close()
    }
  }

  private end(): void {
    if (this.wasClosed) return
    this.wasClosed = true
    this.log(`mail: connection closed (${this.commands.toString()})`)
    this.wake?.()
  }

  private async call<T>(name: string, { signal }: CallOptions, body: (step: Step) => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('One call at a time on a mail connection')
    if (this.wasClosed) throw this.fatal ?? new MailConnectorError('unreachable', 'dropped')
    this.busy = true
    try {
      return await body((limitMs, send) => this.step(limitMs, signal, send))
    } catch (error) {
      if (signal?.aborted && error === signal.reason) throw error
      let failure = toConnectorError(error, this.signIn)
      if (failure.reason === 'dropped' && this.fatal !== undefined) failure = this.fatal
      this.log(`mail: ${name} failed (${failure.code}, ${failure.reason})`)
      // Never the original as `cause`: it carries the server's text and the command.
      throw failure
    } finally {
      this.busy = false
    }
  }

  private async step<T>(limitMs: number, signal: AbortSignal | undefined, send: () => Promise<T>): Promise<T> {
    let timer: NodeJS.Timeout | undefined
    let onAbort = () => {}
    // Nothing tells a server to stop a command: the connection goes with it.
    const cut = new Promise<never>((_, reject) => {
      const stop = (why: unknown) => {
        reject(why)
        this.client.close()
      }
      onAbort = () => stop(signal?.reason)
      timer = setTimeout(() => stop(new MailConnectorError('unreachable', 'timeout')), limitMs)
      signal?.addEventListener('abort', onAbort, { once: true })
      if (signal?.aborted) onAbort()
    })
    try {
      return await Promise.race([cut, send()])
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
    }
  }
}
