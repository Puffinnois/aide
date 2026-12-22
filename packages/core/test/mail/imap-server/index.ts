// A small scripted IMAP server for the tests: see README.md. Loopback only, port chosen by the
// system, one account with one inbox.
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net'
import { createServer as createTlsServer, TLSSocket, type SecureVersion } from 'node:tls'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { bodyStructure, findPart, parseMessage, type ServerPart } from './mime.js'

const FIXTURES = fileURLToPath(new URL('../../fixtures/', import.meta.url))
const pem = (name: string) => readFileSync(`${FIXTURES}tls/${name}.pem`, 'utf8')

/** The authority that signed the server's certificates: what a test tells the connector to trust. */
export const TEST_CA = pem('ca')
export const TEST_USER = 'camille@atelier.example'
/** Invented, and with characters an IMAP string must escape. */
export const TEST_PASSWORD = 'fake-Pa"ss\\word-4711'

export interface ImapServerOptions {
  /** `tls`: from the first byte. `starttls`: offered. `none`: in the clear, with nothing offered. */
  security?: 'tls' | 'starttls' | 'none'
  certificate?: 'server' | 'wrong-host' | 'expired'
  maxVersion?: SecureVersion
  user?: string
  password?: string
  /** The access tokens XOAUTH2 accepts for `user`. Looked at each time: change the set to expire one. */
  accessTokens?: ReadonlySet<string>
  /** Replaces the default list. STARTTLS is added by `security`. */
  capabilities?: string[]
  /** The whole line, without CRLF. An empty one sends nothing. */
  greeting?: string
}

export interface ReceivedCommand {
  /** Which connection, from 1. */
  connection: number
  secure: boolean
  /** Upper-cased, with UID: "UID FETCH". */
  name: string
  /** What followed the name, as sent, passwords included. */
  args: string
}

/** What to do with a command instead of answering it normally. */
export type Script =
  /** The tagged answer: "NO [ALERT] Not today". Lines before it, if any, are sent as they are. */
  | { reply: string; before?: string[] }
  /** Cuts the connection: at once, or after this many bytes of the normal answer. */
  | { drop: true; afterBytes?: number }
  /** Never answers. */
  | { hang: true }

interface Message {
  uid: number
  raw: Buffer
  receivedAt: Date
  root: ServerPart
  /** Set by a fetch that does not PEEK: a test can check that it never happens. */
  seen: boolean
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const two = (n: number) => String(n).padStart(2, '0')
const internalDate = (d: Date) =>
  `${two(d.getUTCDate())}-${MONTHS[d.getUTCMonth()]}-${d.getUTCFullYear()} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())}:${two(d.getUTCSeconds())} +0000`
const day = (d: Date) => Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())

export class ImapTestServer {
  readonly host = '127.0.0.1'
  /** Every command received, in order, over every connection. */
  readonly commands: ReceivedCommand[] = []
  /** Sign-ins tried, with what was sent. */
  readonly signIns: { mechanism: string; user: string; secret: string; secure: boolean }[] = []
  uidValidity = 1000
  /** Whether a partial fetch gives the whole part, as a server that does not know them would. */
  ignorePartial = false

  readonly options: Required<Omit<ImapServerOptions, 'maxVersion'>> & Pick<ImapServerOptions, 'maxVersion'>
  private readonly server: Server
  private readonly sessions = new Set<Session>()
  private readonly scripts: { name: string; script: Script; times: number }[] = []
  private readonly waiters = new Set<() => void>()
  private messages: Message[] = []
  private nextUid = 101
  private connections = 0

  private constructor(options: ImapServerOptions) {
    this.options = {
      security: 'tls',
      certificate: 'server',
      user: TEST_USER,
      password: TEST_PASSWORD,
      accessTokens: new Set(),
      capabilities: ['IMAP4rev1', 'AUTH=PLAIN', 'AUTH=XOAUTH2', 'ID', 'NAMESPACE', 'IDLE', 'UIDPLUS', 'ENABLE', 'CONDSTORE', 'QRESYNC', 'MOVE', 'COMPRESS=DEFLATE'],
      greeting: '* OK Test server ready',
      ...options,
    }
    const accept = (socket: Socket) => {
      const session = new Session(this, socket, ++this.connections)
      this.sessions.add(session)
      socket.on('close', () => {
        this.sessions.delete(session)
        this.changed()
      })
    }
    this.server = this.options.security === 'tls' ? createTlsServer(this.tls(), accept) : createServer(accept)
    // A client that refuses the certificate leaves in the middle of the handshake.
    this.server.on('tlsClientError', () => {})
  }

  static async start(options: ImapServerOptions = {}): Promise<ImapTestServer> {
    const server = new ImapTestServer(options)
    await new Promise<void>((resolve, reject) => server.server.once('error', reject).listen(0, server.host, resolve))
    return server
  }

  get port(): number {
    return (this.server.address() as AddressInfo).port
  }

  get uids(): number[] {
    return this.messages.map((m) => m.uid)
  }

  get openConnections(): number {
    return this.sessions.size
  }

  tls() {
    return { key: pem('server-key'), cert: pem(this.options.certificate), minVersion: 'TLSv1' as const, maxVersion: this.options.maxVersion ?? ('TLSv1.3' as const) }
  }

  // The inbox

  /** Adds a message and tells every connection. Lone LFs become CRLF, as in any mail that travelled. */
  add(raw: Uint8Array | string, { receivedAt = new Date('2026-12-10T08:00:00Z'), uid = this.nextUid }: { receivedAt?: Date; uid?: number } = {}): number {
    const wire = Buffer.from(Buffer.from(raw).toString('latin1').replace(/\r?\n/g, '\r\n'), 'latin1')
    // A new array each time: the sessions keep the one they last told their client about.
    this.messages = [...this.messages, { uid, raw: wire, receivedAt, root: parseMessage(wire), seen: false }]
    this.nextUid = Math.max(this.nextUid, uid + 1)
    this.pushToIdle()
    return uid
  }

  /** Adds `fixtures/mail/<name>.eml`. */
  addFixture(name: string, options?: { receivedAt?: Date; uid?: number }): number {
    return this.add(readFileSync(`${FIXTURES}mail/${name}.eml`), options)
  }

  /** The bytes of a message as the server has it. */
  raw(uid: number): Buffer {
    const message = this.find(uid)
    if (message === undefined) throw new Error(`No message ${uid}`)
    return message.raw
  }

  wasMarkedSeen(uid: number): boolean {
    return this.find(uid)?.seen === true
  }

  /** Removes a message, as another client would, and tells every connection. */
  expunge(uid: number): void {
    this.messages = this.messages.filter((m) => m.uid !== uid)
    this.pushToIdle()
  }

  /** The server lost its UIDs: a new validity, and the same messages numbered from `firstUid`. Seen by the next EXAMINE. */
  resetUids(uidValidity: number, firstUid = 1): void {
    this.uidValidity = uidValidity
    this.messages = this.messages.map((m, i) => ({ ...m, uid: firstUid + i }))
    this.nextUid = firstUid + this.messages.length
  }

  // The script

  /** Replaces the answer to the next `times` commands of this name ("LOGIN", "UID FETCH"). First set, first used. */
  script(name: string, script: Script, times = 1): void {
    this.scripts.push({ name, script, times })
  }

  /** Cuts every open connection. */
  dropAll(): void {
    for (const s of this.sessions) s.drop()
  }

  /** Resolves when the condition holds, checked after each command and each closed connection. */
  async until(condition: () => boolean): Promise<void> {
    while (!condition()) await new Promise<void>((resolve) => this.waiters.add(resolve))
  }

  /** Resolves once a client is waiting in IDLE. */
  untilIdle(): Promise<void> {
    return this.until(() => [...this.sessions].some((s) => s.idleTag !== undefined))
  }

  async close(): Promise<void> {
    this.dropAll()
    await new Promise((resolve) => this.server.close(resolve))
  }

  // For the sessions

  received(command: ReceivedCommand): Script | undefined {
    this.commands.push(command)
    const i = this.scripts.findIndex((s) => s.name === command.name)
    const found = this.scripts[i]
    if (found !== undefined && --found.times <= 0) this.scripts.splice(i, 1)
    return found?.script
  }

  changed(): void {
    const waiting = [...this.waiters]
    this.waiters.clear()
    for (const resolve of waiting) resolve()
  }

  inbox(): readonly Message[] {
    return this.messages
  }

  uidNext(): number {
    return this.nextUid
  }

  private find(uid: number): Message | undefined {
    return this.messages.find((m) => m.uid === uid)
  }

  private pushToIdle(): void {
    for (const s of this.sessions) if (s.idleTag !== undefined) s.tellChanges()
  }
}

/** Unquotes the astrings of a command, literals already put in quotes. */
const astrings = (args: string): string[] => [...args.matchAll(/"((?:\\.|[^"\\])*)"|[^\s"]+/g)].map((m) => m[1]?.replace(/\\(.)/g, '$1') ?? m[0])

class Session {
  idleTag: string | undefined
  private buffer = Buffer.alloc(0)
  /** The start of a command whose literal is still to come. */
  private pending = ''
  private literal: number | undefined
  private secure: boolean
  private signedIn = false
  /** The messages as this client knows them: positions count in it. Undefined before EXAMINE. */
  private view: readonly Message[] | undefined
  private onContinuation: ((line: string) => void) | undefined
  private readonly onData = (data: Buffer) => this.read(data)

  constructor(
    private readonly server: ImapTestServer,
    private socket: Socket,
    private readonly id: number,
  ) {
    this.secure = server.options.security === 'tls'
    socket.setNoDelay(true)
    this.listen(socket)
    if (server.options.greeting !== '') this.send(server.options.greeting)
  }

  drop(): void {
    this.socket.destroy()
  }

  private listen(socket: Socket): void {
    socket.on('data', this.onData)
    // A client that leaves abruptly is part of the tests.
    socket.on('error', () => {})
  }

  /** In latin1: one character for each byte. */
  private send(line: string): void {
    if (this.socket.writable) this.socket.write(Buffer.from(`${line}\r\n`, 'latin1'))
  }

  private read(data: Buffer): void {
    this.buffer = Buffer.concat([this.buffer, data])
    for (;;) {
      if (this.literal !== undefined) {
        if (this.buffer.length < this.literal) return
        this.pending += `"${this.buffer.toString('latin1', 0, this.literal).replace(/["\\]/g, '\\$&')}"`
        this.buffer = this.buffer.subarray(this.literal)
        this.literal = undefined
      }
      const end = this.buffer.indexOf('\r\n')
      if (end < 0) return
      const line = this.buffer.toString('latin1', 0, end)
      this.buffer = this.buffer.subarray(end + 2)
      const literal = /\{(\d+)(\+?)\}$/.exec(line)
      if (literal !== null) {
        this.pending += line.slice(0, literal.index)
        this.literal = Number(literal[1])
        if (literal[2] === '') this.send('+ go on')
        continue
      }
      const whole = this.pending + line
      this.pending = ''
      if (this.onContinuation !== undefined) {
        const then = this.onContinuation
        this.onContinuation = undefined
        then(whole)
      } else this.command(whole)
      this.server.changed()
    }
  }

  private command(line: string): void {
    const m = /^(\S+) ((?:UID )?\S+) ?(.*)$/is.exec(line)
    if (m === null) return this.send('* BAD Not a command')
    const [, tag = '', rawName = '', args = ''] = m
    const name = rawName.toUpperCase()
    const script = this.server.received({ connection: this.id, secure: this.secure, name, args })
    if (script !== undefined) {
      if ('hang' in script) return
      if ('reply' in script) {
        for (const before of script.before ?? []) this.send(before)
        return this.send(`${tag} ${script.reply}`)
      }
      if (script.afterBytes === undefined) return this.drop()
      // What the client gets is the start of the real answer.
      const { socket } = this
      let left = script.afterBytes
      const write = socket.write.bind(socket)
      socket.write = ((data: Buffer) => {
        if (left <= 0) return true
        const some = data.subarray(0, left)
        left -= some.length
        return left > 0 ? write(some) : write(some, () => socket.destroy())
      }) as typeof socket.write
    }
    const answer = this.answer(tag, name, args)
    if (answer !== undefined) this.send(`${tag} ${answer}`)
  }

  /** Sends the untagged part, and returns the tagged one; undefined when it comes later. */
  private answer(tag: string, name: string, args: string): string | undefined {
    const { server } = this
    switch (name) {
      case 'CAPABILITY':
        this.send(`* CAPABILITY ${this.capabilities()}`)
        return 'OK Done'
      case 'NOOP':
        this.tellChanges()
        return 'OK Done'
      case 'ID':
        this.send('* ID ("name" "Aide test server")')
        return 'OK Done'
      case 'LOGOUT':
        this.send('* BYE See you')
        this.send(`${tag} OK Done`)
        this.socket.end()
        return undefined
      case 'STARTTLS':
        if (server.options.security !== 'starttls' || this.secure) return 'BAD Not offered'
        this.send(`${tag} OK Begin TLS`)
        this.startTls()
        return undefined
    }
    if (!this.signedIn) {
      if (name === 'LOGIN') {
        const [user = '', secret = ''] = astrings(args)
        return this.signIn('LOGIN', user, secret)
      }
      if (name === 'AUTHENTICATE') return this.authenticate(tag, args)
      return 'BAD Sign in first'
    }
    switch (name) {
      case 'NAMESPACE':
        this.send('* NAMESPACE (("" "/")) NIL NIL')
        return 'OK Done'
      case 'LIST':
      case 'LSUB':
        this.send(/"" ""$/.test(args) ? `* ${name} (\\Noselect) "/" ""` : `* ${name} (\\HasNoChildren) "/" INBOX`)
        return 'OK Done'
      case 'EXAMINE':
      case 'SELECT':
        return this.open(name, args)
    }
    if (this.view === undefined) return 'BAD Open a mailbox first'
    switch (name) {
      case 'UID SEARCH':
        return this.search(args)
      case 'UID FETCH':
        return this.fetch(args)
      case 'IDLE':
        this.idleTag = tag
        this.send('+ idling')
        this.tellChanges()
        this.onContinuation = (line) => {
          this.idleTag = undefined
          this.send(`${tag} ${line.toUpperCase() === 'DONE' ? 'OK Done' : 'BAD Expected DONE'}`)
        }
        return undefined
      default:
        return 'BAD Not in this server'
    }
  }

  private capabilities(): string {
    return [...this.server.options.capabilities, ...(this.server.options.security === 'starttls' && !this.secure ? ['STARTTLS'] : [])].join(' ')
  }

  private startTls(): void {
    this.socket.off('data', this.onData)
    this.socket = new TLSSocket(this.socket, { isServer: true, ...this.server.tls() })
    this.listen(this.socket)
    this.secure = true
  }

  private signIn(mechanism: string, user: string, secret: string): string {
    const { options, signIns } = this.server
    signIns.push({ mechanism, user, secret, secure: this.secure })
    const right = mechanism === 'XOAUTH2' ? options.accessTokens.has(secret) : secret === options.password
    if (user !== options.user || !right) return 'NO [AUTHENTICATIONFAILED] Invalid credentials'
    this.signedIn = true
    return `OK [CAPABILITY ${this.capabilities()}] Signed in`
  }

  private authenticate(tag: string, args: string): string | undefined {
    const [mechanism = '', initial] = args.split(' ')
    if (mechanism.toUpperCase() === 'PLAIN') {
      const finish = (line: string) => {
        const [, user = '', secret = ''] = Buffer.from(line, 'base64').toString('utf8').split('\0')
        return this.signIn('PLAIN', user, secret)
      }
      if (initial !== undefined) return finish(initial)
      this.onContinuation = (line) => this.send(`${tag} ${finish(line)}`)
      this.send('+ ')
      return undefined
    }
    if (mechanism.toUpperCase() === 'XOAUTH2') {
      const finish = (line: string) => {
        const [user = '', bearer = ''] = Buffer.from(line, 'base64').toString('utf8').split('\x01')
        const answer = this.signIn('XOAUTH2', user.replace(/^user=/, ''), bearer.replace(/^auth=Bearer /, ''))
        if (answer.startsWith('OK')) return this.send(`${tag} ${answer}`)
        // A refusal takes two steps: the reason as base64 JSON, an empty line from the client, then NO.
        this.onContinuation = () => this.send(`${tag} NO AUTHENTICATE failed.`)
        this.send(`+ ${Buffer.from(JSON.stringify({ status: '401', schemes: 'bearer', scope: 'https://mail.example/' })).toString('base64')}`)
      }
      if (initial !== undefined) return void finish(initial)
      this.onContinuation = finish
      this.send('+ ')
      return undefined
    }
    return 'NO Unknown mechanism'
  }

  private open(name: string, args: string): string {
    if (astrings(args)[0]?.toUpperCase() !== 'INBOX') return 'NO [NONEXISTENT] No such mailbox'
    this.view = this.server.inbox()
    this.send(`* ${this.view.length} EXISTS`)
    this.send('* 0 RECENT')
    this.send('* FLAGS (\\Answered \\Flagged \\Deleted \\Seen \\Draft)')
    this.send(`* OK [UIDVALIDITY ${this.server.uidValidity}] Valid`)
    this.send(`* OK [UIDNEXT ${this.server.uidNext()}] Next`)
    return `OK [${name === 'EXAMINE' ? 'READ-ONLY' : 'READ-WRITE'}] Opened`
  }

  /** The EXPUNGE and EXISTS lines that bring this client's view up to date. */
  tellChanges(): void {
    if (this.view === undefined) return
    const now = this.server.inbox()
    const known = [...this.view]
    for (let i = known.length - 1; i >= 0; i--) {
      if (now.includes(known[i] as Message)) continue
      known.splice(i, 1)
      this.send(`* ${i + 1} EXPUNGE`)
    }
    if (now.length !== known.length) this.send(`* ${now.length} EXISTS`)
    this.view = now
  }

  /** UIDs of a set, "*" being the last message. A range has no order. */
  private uidsIn(set: string): (uid: number) => boolean {
    const last = this.server.uids.at(-1) ?? 0
    const ranges = set.split(',').map((r) => {
      const [a = 0, b = a] = r.split(':').map((n) => (n === '*' ? last : Number(n)))
      return [Math.min(a, b), Math.max(a, b)] as const
    })
    return (uid) => ranges.some(([a, b]) => uid >= a && uid <= b)
  }

  private search(args: string): string {
    const words = astrings(args)
    const tests: ((m: Message) => boolean)[] = []
    while (words.length > 0) {
      const key = words.shift()?.toUpperCase()
      if (key === 'ALL') continue
      const value = words.shift() ?? ''
      if (key === 'UID') {
        const match = this.uidsIn(value)
        tests.push((m) => match(m.uid))
      } else if (key === 'SINCE') {
        const since = day(new Date(`${value} UTC`))
        tests.push((m) => day(m.receivedAt) >= since)
      } else return 'BAD Not a search this server knows'
    }
    const found = this.server.inbox().filter((m) => tests.every((t) => t(m)))
    this.send(`* SEARCH${found.map((m) => ` ${m.uid}`).join('')}`)
    return 'OK Done'
  }

  private fetch(args: string): string {
    const [, set = '', items = ''] = /^(\S+) (.*)$/s.exec(args) ?? []
    const match = this.uidsIn(set)
    for (const [i, m] of (this.view as readonly Message[]).entries()) {
      // One removed meanwhile is simply not in the answer.
      if (!match(m.uid) || !this.server.inbox().includes(m)) continue
      const out: string[] = []
      for (const [item, peek, section = '', start, length] of items.matchAll(/BODY(\.PEEK)?\[([^\]]*)\](?:<(\d+)\.(\d+)>)?|[A-Z][A-Z0-9.-]*/gi)) {
        const name = item.toUpperCase()
        if (name === 'UID') out.push(`UID ${m.uid}`)
        else if (name === 'INTERNALDATE') out.push(`INTERNALDATE "${internalDate(m.receivedAt)}"`)
        else if (name === 'RFC822.SIZE') out.push(`RFC822.SIZE ${m.raw.length}`)
        // Asked for as soon as OBJECTID is among the capabilities.
        else if (name === 'EMAILID') out.push(`EMAILID (M${m.uid})`)
        else if (name === 'BODYSTRUCTURE') out.push(`BODYSTRUCTURE ${bodyStructure(m.root)}`)
        else if (name.startsWith('BODY')) {
          if (peek === undefined) m.seen = true
          const whole = section === '' ? m.raw : section.toUpperCase() === 'HEADER' ? m.root.header : findPart(m.root, section)?.body
          const partial = start !== undefined && !this.server.ignorePartial
          const some = partial ? whole?.subarray(Number(start), Number(start) + Number(length)) : whole
          const label = `BODY[${section}]${partial ? `<${start}>` : ''}`
          out.push(some === undefined ? `${label} NIL` : `${label} {${some.length}}\r\n${some.toString('latin1')}`)
        } else return `BAD Unknown item ${name}`
      }
      this.send(`* ${i + 1} FETCH (${out.join(' ')})`)
    }
    return 'OK Done'
  }
}
