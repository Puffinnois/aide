// Format detection from a file's content. The extension is not consulted: banks name OFX files
// .qfx, .ofx, .txt or nothing, and a watched Downloads folder holds files of every kind.
import type { StatementFormat } from '../types.js'
import { decodeText } from './encoding.js'

// Every signature sits in the first few lines of its format.
const HEAD_BYTES = 64 * 1024

// Control characters other than tab, line feed, form feed and carriage return: a binary file.
function looksBinary(text: string): boolean {
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0c && c !== 0x0d) return true
  }
  return false
}

/**
 * Which statement format a file is, or undefined if it is none of them. `csv` means only
 * "delimited text": whether a bank profile can read it is the CSV reader's question.
 */
export function detectFormat(bytes: Uint8Array): StatementFormat | undefined {
  const head = decodeText(bytes.subarray(0, HEAD_BYTES)).text.replace(/^\uFEFF/, '').trimStart()
  if (head === '') return undefined
  if (/^OFXHEADER\s*:/i.test(head) || /<\?OFX\b/i.test(head) || /<OFX\s*>/i.test(head)) {
    return /<INTU\.BID\s*>/i.test(head) ? 'qfx' : 'ofx'
  }
  if (head.startsWith('<')) {
    if (/<(?:[A-Za-z_][\w.-]*:)?BkToCstmrStmt[\s>]/.test(head) || /urn:iso:std:iso:20022:tech:xsd:camt\.053\./.test(head)) {
      return 'camt053'
    }
    return undefined
  }
  if (/^!(?:type|account|option|clear)\b/i.test(head)) return 'qif'
  if (looksBinary(head)) return undefined
  const lines = head.split(/\r\n|\r|\n/, 20).filter((l) => l.trim() !== '')
  return lines.some((l) => /[,;\t|]/.test(l)) ? 'csv' : undefined
}
