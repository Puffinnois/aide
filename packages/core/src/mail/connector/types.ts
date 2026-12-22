// What the sync needs of a mail server, in terms that name no library.
import type { MailServer } from './presets.js'
import type { FetchedPart, PartStructure } from '../parse/index.js'

/** How to sign in. An access token (oauth/) is short-lived: see `connectWithSignIn`. */
export type MailAuth =
  | { kind: 'password'; user: string; password: string }
  | { kind: 'xoauth2'; user: string; accessToken: string }

/** Milliseconds. */
export interface MailTimeouts {
  /** From the first packet to the end of the sign-in. */
  connect: number
  /** EXAMINE and SEARCH. */
  command: number
  /** One FETCH command: a call may send several. */
  fetch: number
  /** The goodbye. Past it the connection is cut. */
  close: number
}

export interface ConnectOptions {
  server: MailServer
  auth: MailAuth
  /** One line, never with an address, a password, a server's text or a piece of a message. */
  log: (line: string) => void
  signal?: AbortSignal
  timeouts?: Partial<MailTimeouts>
}

export interface CallOptions {
  /** Aborting closes the connection, except in `idle`: a command cannot be taken back. */
  signal?: AbortSignal
}

export interface InboxState {
  /** When it changes, every UID known before is worthless. */
  uidValidity: number
  /** What the next message will at least get; null when the server does not say. */
  uidNext: number | null
  count: number
}

export interface UidQuery {
  /**
   * An ISO date. The server compares days in its own time zone, or to the second with the WITHIN
   * extension: ask for a day more and check `receivedAt` when the edge matters.
   */
  since?: string
  /** Only UIDs greater than this one. */
  above?: number
}

/** A message without its content. */
export interface MessageHead {
  uid: number
  /** When the server received it (INTERNALDATE), ISO 8601 in UTC; null when unreadable. */
  receivedAt: string | null
  /** Bytes of the whole message. */
  size: number
  /** The raw header block, cut a little past the parser's own limit. */
  header: Uint8Array
  /** Null when the server gave none, or one past all limits. */
  structure: PartStructure | null
}

/** An attachment as parseFetched listed it: what the server has now must be the same. */
export interface ExpectedAttachment {
  part: string
  name: string | null
  size: number | null
}

export interface FetchedAttachment {
  /** A label: it must not name a file. */
  name: string | null
  type: string
  /** Decoded. */
  bytes: Uint8Array
}

export type IdleResult =
  /** Something happened, during this call or since the last one. */
  | { reason: 'changed'; arrived: boolean; expunged: number }
  | { reason: 'timeout' }
  | { reason: 'aborted' }

/**
 * One signed-in connection to one mailbox, which can only read. One call at a time. Every call
 * rejects with a MailConnectorError, or with the signal's reason when aborted; after a timeout,
 * an abort or a lost connection it is `closed`, and a new one must be made.
 */
export interface MailConnection {
  readonly closed: boolean
  /** As the server names them, upper-cased: "IDLE", "UIDPLUS". */
  readonly capabilities: ReadonlySet<string>
  /** Opens the inbox read-only (EXAMINE). The other calls need it. */
  openInbox(options?: CallOptions): Promise<InboxState>
  /** Ascending. */
  listUids(query: UidQuery, options?: CallOptions): Promise<number[]>
  /**
   * Which of these UIDs the inbox no longer has. IMAP reports a removal by position, not by UID,
   * so after an `expunged` this is how to learn which.
   */
  findMissing(uids: readonly number[], options?: CallOptions): Promise<number[]>
  /** In the server's order. A message that is gone is left out. */
  fetchHeads(uids: readonly number[], options?: CallOptions): Promise<MessageHead[]>
  /** By UID, the text parts parseFetched wants, each cut at `TEXT_PART_BYTES`. A message that is gone is left out. */
  fetchTexts(heads: readonly MessageHead[], options?: CallOptions): Promise<Map<number, Map<string, FetchedPart>>>
  /** Null when the message is gone. Rejects when the part is another one than expected, or over `maxBytes` decoded. */
  fetchAttachment(uid: number, expected: ExpectedAttachment, options: CallOptions & { maxBytes: number }): Promise<FetchedAttachment | null>
  /** Waits for a change in the inbox. The signal ends the wait and leaves the connection open. */
  idle(options?: CallOptions & { timeoutMs?: number }): Promise<IdleResult>
  /** Says goodbye and closes. Never rejects. */
  close(): Promise<void>
}
