// Turns a statement file's bytes into text. Banks write UTF-8 (with or without a BOM) or
// Windows-1252, and often say so wrongly in their headers, so a declaration is checked against
// the bytes rather than trusted. The Windows-1252 table lives here instead of relying on
// TextDecoder's legacy encodings, which are only present in Node builds with full ICU.
import type { ParseWarning } from '../types.js'

export type TextEncoding = 'utf-8' | 'utf-16le' | 'utf-16be' | 'windows-1252'

export interface DecodedText {
  text: string
  encoding: TextEncoding
  warnings: ParseWarning[]
}

export interface DecodeOptions {
  /**
   * What the file says it is (an OFX header, an XML prolog) or what a bank profile says. A
   * byte-order mark wins over it; bytes that contradict it win too, with a warning.
   */
  declared?: string
}

// Windows-1252 bytes 0x80-0x9F. The five bytes the code page leaves undefined map to the C1
// control of the same value, as the WHATWG encoding standard does.
const CP1252_HIGH = [
  0x20ac, 0x81, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021, 0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0x8d, 0x017d, 0x8f,
  0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0x9d, 0x017e, 0x0178,
]

const CHUNK = 8192

export function decodeWindows1252(bytes: Uint8Array): string {
  const parts: string[] = []
  const codes = new Array<number>(Math.min(CHUNK, bytes.length))
  for (let start = 0; start < bytes.length; start += CHUNK) {
    const end = Math.min(start + CHUNK, bytes.length)
    codes.length = end - start
    for (let i = start; i < end; i++) {
      const b = bytes[i] as number
      codes[i - start] = b >= 0x80 && b <= 0x9f ? (CP1252_HIGH[b - 0x80] as number) : b
    }
    parts.push(String.fromCharCode(...codes))
  }
  return parts.join('')
}

/** Maps a declared charset label to an encoding this module reads, or undefined if unknown. */
export function normaliseEncodingLabel(label: string): TextEncoding | undefined {
  const l = label.trim().toLowerCase().replace(/[\s_]/g, '-')
  if (l === 'utf-8' || l === 'utf8') return 'utf-8'
  if (l === 'utf-16le') return 'utf-16le'
  if (l === 'utf-16be' || l === 'utf-16') return 'utf-16be'
  // OFX 1.x writes CHARSET:1252 or CHARSET:8859-1; NONE and US-ASCII are ASCII, which
  // Windows-1252 reads identically and which tolerates the accented bytes banks send anyway.
  if (
    ['1252', 'cp1252', 'windows-1252', 'win-1252', 'ansi', 'latin1', 'latin-1', 'iso-8859-1', 'iso8859-1', '8859-1',
      'iso-8859-15', 'iso8859-15', '8859-15', 'latin-9', 'none', 'usascii', 'us-ascii', 'ascii'].includes(l)
  ) {
    return 'windows-1252'
  }
  return undefined
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function tryUtf8(bytes: Uint8Array): string | undefined {
  try {
    return utf8.decode(bytes)
  } catch {
    return undefined
  }
}

function hasHighBytes(bytes: Uint8Array): boolean {
  for (let i = 0; i < bytes.length; i++) if ((bytes[i] as number) >= 0x80) return true
  return false
}

// UTF-16 text of any script but the rarest has NUL bytes: every ASCII character (markup,
// digits, line breaks) carries one. A start of file without any is not UTF-16.
function hasUtf16Nuls(bytes: Uint8Array): boolean {
  const end = Math.min(bytes.length, 4096)
  for (let i = 0; i < end; i++) if (bytes[i] === 0) return true
  return false
}

function utf16(bytes: Uint8Array, encoding: 'utf-16le' | 'utf-16be', skip: number): string {
  // Not fatal: a lone surrogate becomes U+FFFD rather than an exception.
  return new TextDecoder(encoding, { ignoreBOM: true }).decode(bytes.subarray(skip))
}

/**
 * Decodes a statement file. Order: a byte-order mark; an XML document starting in UTF-16
 * without one; the declared encoding, checked against the bytes; otherwise UTF-8 if the bytes
 * are valid UTF-8, else Windows-1252 (which also reads Latin-1). Never throws.
 */
export function decodeText(bytes: Uint8Array, options: DecodeOptions = {}): DecodedText {
  const warnings: ParseWarning[] = []
  const [b0, b1, b2] = [bytes[0], bytes[1], bytes[2]]
  if (b0 === 0xef && b1 === 0xbb && b2 === 0xbf) {
    const text = tryUtf8(bytes.subarray(3))
    if (text !== undefined) return { text, encoding: 'utf-8', warnings }
    warnings.push({ code: 'encoding-mismatch', detail: 'utf-8 byte-order mark, invalid utf-8' })
    return { text: decodeWindows1252(bytes.subarray(3)), encoding: 'windows-1252', warnings }
  }
  if (b0 === 0xff && b1 === 0xfe) return { text: utf16(bytes, 'utf-16le', 2), encoding: 'utf-16le', warnings }
  if (b0 === 0xfe && b1 === 0xff) return { text: utf16(bytes, 'utf-16be', 2), encoding: 'utf-16be', warnings }
  if (b0 === 0x3c && b1 === 0x00) return { text: utf16(bytes, 'utf-16le', 0), encoding: 'utf-16le', warnings }
  if (b0 === 0x00 && b1 === 0x3c) return { text: utf16(bytes, 'utf-16be', 0), encoding: 'utf-16be', warnings }

  let declared: TextEncoding | undefined
  if (options.declared !== undefined) {
    declared = normaliseEncodingLabel(options.declared)
    if (declared === undefined) warnings.push({ code: 'encoding-unsupported', detail: options.declared.slice(0, 40) })
  }

  if ((declared === 'utf-16le' || declared === 'utf-16be') && !hasUtf16Nuls(bytes)) {
    // .NET writes encoding="utf-16" in the prolog when it serialises to a string, then the
    // string is saved as UTF-8: the declaration is wrong whenever the bytes have no NULs.
    warnings.push({ code: 'encoding-mismatch', detail: `declared ${options.declared ?? ''}, no utf-16 bytes`.slice(0, 80) })
    declared = undefined
  }
  if (declared === 'utf-16le' || declared === 'utf-16be') {
    return { text: utf16(bytes, declared, 0), encoding: declared, warnings }
  }
  const asUtf8 = tryUtf8(bytes)
  if (declared === 'utf-8') {
    if (asUtf8 !== undefined) return { text: asUtf8, encoding: 'utf-8', warnings }
    warnings.push({ code: 'encoding-mismatch', detail: 'declared utf-8, read as windows-1252' })
    return { text: decodeWindows1252(bytes), encoding: 'windows-1252', warnings }
  }
  if (declared === 'windows-1252') {
    // Accented French text in Windows-1252 is practically never valid UTF-8 by accident, so
    // valid multi-byte UTF-8 means the declaration is wrong.
    if (asUtf8 !== undefined && hasHighBytes(bytes)) {
      warnings.push({ code: 'encoding-mismatch', detail: `declared ${options.declared ?? ''}, read as utf-8`.slice(0, 80) })
      return { text: asUtf8, encoding: 'utf-8', warnings }
    }
    return { text: decodeWindows1252(bytes), encoding: 'windows-1252', warnings }
  }
  if (asUtf8 !== undefined) return { text: asUtf8, encoding: 'utf-8', warnings }
  return { text: decodeWindows1252(bytes), encoding: 'windows-1252', warnings }
}

/**
 * Reads the encoding a file declares in its first bytes: the OFX 1.x header (`ENCODING:UTF-8`,
 * `CHARSET:1252`) or an XML prolog (`<?xml ... encoding="..."?>`). Header text is ASCII in
 * every encoding these files use, so it is read before the rest is decoded.
 */
export function sniffDeclaredEncoding(bytes: Uint8Array): string | undefined {
  const head = decodeWindows1252(bytes.subarray(0, 1024))
  const prolog = /^\s*<\?xml\b[^>]*?\bencoding\s*=\s*["']([A-Za-z0-9._-]{1,40})["']/.exec(head.replace(/^\uFEFF|^\u00EF\u00BB\u00BF/, ''))
  if (prolog) return prolog[1]
  const encoding = /^\s*ENCODING:\s*([A-Za-z0-9._-]{1,40})\s*$/im.exec(head)?.[1]
  const charset = /^\s*CHARSET:\s*([A-Za-z0-9._-]{1,40})\s*$/im.exec(head)?.[1]
  if (encoding !== undefined && /^utf-?8$/i.test(encoding)) return 'utf-8'
  if (charset !== undefined) return charset
  return encoding
}
