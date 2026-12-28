import type { MailAddress, MailLink } from '@aide/shared'
import type { NewAttachment, NewEmail } from '../stores/index.js'

export interface ParseLimits {
  /** Bytes of the whole message, as it travels. Beyond it only the header block is read. */
  messageBytes: number
  /** Lines of the whole message: postal-mime spends time on each, however short. */
  lines: number
  /** Bytes of the header block, and of all the parts' headers together. A line counts for at least 64. */
  headerBytes: number
  /** How deep multiparts may nest. */
  depth: number
  /** MIME parts, containers included. */
  parts: number
  /** Decoded bytes read of one text or HTML part: the rest is cut. */
  textPartBytes: number
  /** Decoded bytes of a part extractPart hands over. */
  extractBytes: number
}

export const PARSE_LIMITS: ParseLimits = {
  // Gmail and Outlook take 25 MB of attachments, about 34 MB in base64: every message they
  // deliver is read whole.
  messageBytes: 36 * 1024 * 1024,
  // An attachment has about 76 characters a line, so 36 MiB of one is half of this.
  lines: 1_000_000,
  // Real header blocks stay under 64 KiB, long recipient lists and signatures included.
  headerBytes: 256 * 1024,
  // A signed forward with inline images nests about five.
  depth: 10,
  // Twice the attachments the store keeps, and their containers.
  parts: 256,
  // Eight times the text kept: markup is most of a newsletter.
  textPartBytes: 2 * 1024 * 1024,
  // The importer's own limit (MAX_STATEMENT_BYTES): nothing larger is ever imported.
  extractBytes: 16 * 1024 * 1024,
}

/** Codes, with figures at most in `detail`: never a piece of the message, so both can be logged. */
export type ParseErrorCode =
  | 'message-empty'
  | 'headers-too-large'
  /** A bug here or in postal-mime. Never expected. */
  | 'parser-crashed'

export type ParseWarningCode =
  /** These four: only the headers were read. The text is empty and marked as cut. */
  | 'message-too-large'
  | 'too-many-lines'
  | 'too-deep'
  | 'too-many-parts'
  /** A text part was longer than `textPartBytes`. */
  | 'text-part-cut'
  /** Nothing at the start reads as a header. */
  | 'no-headers'
  | 'date-invalid'
  /** A multipart whose boundary never appears: its body is given as it came. */
  | 'parts-missing'
  /** Parts fetched one by one: the server gave no structure, so only the headers were read. */
  | 'structure-missing'
  /** Parts fetched one by one: a text part of the structure was not there. */
  | 'text-part-missing'

export interface ParseError {
  code: ParseErrorCode
  detail?: string
}

export interface ParseWarning {
  code: ParseWarningCode
  detail?: string
}

/** `domain` is what follows the last @, lower-cased. */
export interface ParsedAddress extends MailAddress {
  domain: string | null
}

export interface ParsedLink extends MailLink {
  /** The host the URL really leads to, punycode kept. */
  host: string
  mismatch: boolean
}

export interface ParsedAttachment extends NewAttachment {
  part: string
  size: number
  /** An image the HTML shows in its text (a logo, a pasted picture), not a file sent as such. */
  inline: boolean
}

/** What a message says, ready for EmailStore.insert beside what the server knows of it. */
export interface ParsedMessage extends Omit<NewEmail, 'mailboxId' | 'uidValidity' | 'uid' | 'receivedAt' | 'triage'> {
  from: ParsedAddress
  to: ParsedAddress[]
  cc: ParsedAddress[]
  textTruncated: boolean
  snippet: string
  links: ParsedLink[]
  attachments: ParsedAttachment[]
  triageHeaders: NonNullable<NewEmail['triageHeaders']>
}

export type ParseMessageResult =
  | { ok: true; message: ParsedMessage; warnings: ParseWarning[] }
  | { ok: false; error: ParseError }

export interface ExtractedPart {
  part: string
  name: string | null
  type: string
  bytes: Uint8Array
}

export type ExtractPartResult =
  | { ok: true; part: ExtractedPart }
  | { ok: false; error: { code: ParseErrorCode | ParseWarningCode | 'part-not-found' | 'part-too-large'; detail?: string } }

/**
 * One part as IMAP describes it (BODYSTRUCTURE), with its parameters decoded. Part numbers are
 * not repeated here: they follow from the places in the tree.
 */
export interface PartStructure {
  /** Lower-cased: "text/plain". */
  type: string
  /** Names lower-cased. */
  params: Record<string, string>
  /** "attachment", "inline", or empty. */
  disposition: string
  dispositionParams: Record<string, string>
  contentId: string | null
  /** The transfer encoding, lower-cased: "base64". */
  encoding: string
  /** Bytes as it travels, before decoding. */
  size: number
  /** The parts of a multipart. An attached message has none: it is not opened. */
  children: PartStructure[]
}

/** A part as it travels, before decoding. */
export interface FetchedPart {
  bytes: Uint8Array
  /** There was more on the server. */
  cut: boolean
}

export interface FetchedMessage {
  /** The raw header block. */
  header: Uint8Array
  /** Null when the server gave none. */
  structure: PartStructure | null
  /** By part number: those of `textParts`. */
  parts: ReadonlyMap<string, FetchedPart>
}
