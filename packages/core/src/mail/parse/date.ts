const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
// Hours from UTC of the names RFC 5322 still allows. Any other name says nothing, so it is UTC.
const ZONES: Record<string, number> = { EST: -5, EDT: -4, CST: -6, CDT: -5, MST: -7, MDT: -6, PST: -8, PDT: -7 }

const RFC = /^(?:[a-z]+\.?,?\s*)?(\d{1,2})[\s-]+([a-z]{3,9})\.?[\s-]+(\d{4}|\d{2})[\s,]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(.*)$/i
const ISO = /^(\d{4})-(\d{2})-(\d{2})[T\s]+(\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(.*)$/i

/** Minutes from UTC. */
function offset(zone: string): number {
  const numeric = /^(?:GMT|UTC?)?\s*([+-])(\d{2}):?(\d{2})/i.exec(zone)
  if (numeric) {
    const minutes = Number(numeric[2]) * 60 + Number(numeric[3])
    return minutes >= 24 * 60 ? 0 : numeric[1] === '-' ? -minutes : minutes
  }
  return (ZONES[zone.trim().toUpperCase()] ?? 0) * 60
}

/**
 * A Date header as a UTC timestamp, or null when it is not a date. `new Date(text)` is not used:
 * it reads a date with no zone in this computer's zone, and takes much that is not a date.
 */
export function parseMailDate(header: string): string | null {
  const s = header.slice(0, 200).replace(/\([^()]*\)/g, ' ').trim()
  let fields: (number | string | undefined)[]
  let m = RFC.exec(s)
  if (m) {
    const month = MONTHS.indexOf((m[2] as string).slice(0, 3).toLowerCase()) + 1
    let year = Number(m[3])
    if ((m[3] as string).length === 2) year += year < 50 ? 2000 : 1900
    fields = [year, month, m[1], m[4], m[5], m[6], m[7]]
  } else {
    m = ISO.exec(s)
    if (!m) return null
    fields = m.slice(1)
  }
  const [year, month, day, hour, minute] = fields.slice(0, 5).map(Number) as [number, number, number, number, number]
  const second = Number(fields[5] ?? 0)
  // Within the four-digit years a timestamp has, whatever the zone adds.
  if (year < 1900 || year > 9998 || month < 1 || month > 12 || hour > 23 || minute > 59 || second > 60) return null
  const local = new Date(Date.UTC(year, month - 1, day, hour, minute, Math.min(second, 59)))
  // "31 Feb" would roll over into March.
  if (local.getUTCDate() !== day) return null
  return new Date(local.getTime() - offset(String(fields[6] ?? '')) * 60_000).toISOString()
}
