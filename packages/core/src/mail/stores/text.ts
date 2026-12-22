// Cutting what a sender wrote to the size the database keeps.

/** At most `max` UTF-16 units, never half a surrogate pair. */
export function clip(s: string, max: number): string {
  if (s.length <= max) return s
  const last = s.charCodeAt(max - 1)
  return s.slice(0, last >= 0xd800 && last <= 0xdbff ? max - 1 : max)
}

/** At most `max` bytes of UTF-8, never half a character. */
export function capBytes(s: string, max: number): { text: string; cut: boolean } {
  const bytes = Buffer.from(s, 'utf8')
  if (bytes.length <= max) return { text: s, cut: false }
  let end = max
  // Continuation bytes are 10xxxxxx: step back to the start of the character that does not fit.
  while (end > 0 && ((bytes[end] as number) & 0xc0) === 0x80) end--
  return { text: bytes.toString('utf8', 0, end), cut: true }
}

/** Line breaks, control characters and runs of spaces become one space. */
export function oneLine(s: string): string {
  return s.replace(/[\s\p{Cc}]+/gu, ' ').trim()
}
