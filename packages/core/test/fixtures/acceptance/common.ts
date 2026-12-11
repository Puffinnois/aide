// The acceptance scenario's generator, shared parts: a seeded random source, the ledger every
// file is cut from, the expected import counts, and writers that lay the ledger out the way
// each bank format does. Everything is invented and written in memory at test time, so the
// dates, the amounts and the analysis thresholds they are meant to cross stay visibly tied.
import { addDays, addMonths, diffDays } from '@aide/shared'

/** A small deterministic generator (mulberry32): the same seed always gives the same data. */
export function seeded(seed: number): { int(min: number, max: number): number; chance(p100: number): boolean } {
  let a = seed >>> 0
  const next = (): number => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return {
    int: (min, max) => min + Math.floor(next() * (max - min + 1)),
    chance: (p100) => next() * 100 < p100,
  }
}

/**
 * What a ledger row is, for the assertions: one of the designed recurring payees, an everyday
 * payee, or one of the planted problems. `payee` names the merchant the row must resolve to.
 */
export interface Entry {
  /** Stable within the scenario, e.g. "fr-012". */
  id: string
  account: string
  date: string
  amountMinor: number
  payee: string
  /** Bank reference written in files that carry one (BPCE CSV, OFX FITID). */
  ref: string
  fitid: string
  /** Per-format wording, filled by the scenario. */
  text: Record<string, string | undefined>
}

export class Ledger {
  readonly entries: Entry[] = []
  private seq = 0
  private readonly taken = new Map<string, string>()

  constructor(private readonly prefix: string) {}

  add(account: string, date: string, amountMinor: number, payee: string, text: Record<string, string | undefined> = {}): Entry {
    // Two payees never share a day and an amount: the assertions map the API's rows back to the
    // ledger by (date, amount), and deduplication across formats pairs by them too.
    const key = `${account}|${date}|${amountMinor}`
    const holder = this.taken.get(key)
    if (holder !== undefined && holder !== payee) throw new Error(`generator: ${key} used by ${holder} and ${payee}`)
    this.taken.set(key, payee)
    const n = ++this.seq
    const e: Entry = {
      id: `${this.prefix}-${String(n).padStart(3, '0')}`,
      account,
      date,
      amountMinor,
      payee,
      ref: refOf(this.prefix, n),
      fitid: `2026${String(n).padStart(6, '0')}FX${this.prefix.toUpperCase()}`,
      text,
    }
    this.entries.push(e)
    return e
  }

  /** Whether (account, date, amount) is free for this payee. */
  free(account: string, date: string, amountMinor: number, payee: string): boolean {
    const holder = this.taken.get(`${account}|${date}|${amountMinor}`)
    return holder === undefined || holder === payee
  }

  of(account: string, from = '0000-00-00', to = '9999-99-99'): Entry[] {
    return this.entries.filter((e) => e.account === account && e.date >= from && e.date <= to).sort(byDate)
  }

  /** Balance at the end of `date`, from an opening balance before the first row. */
  balance(account: string, opening: number, date: string): number {
    return this.entries.filter((e) => e.account === account && e.date <= date).reduce((s, e) => s + e.amountMinor, opening)
  }
}

export const byDate = (a: Entry, b: Entry): number => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

/** A seven-character bank reference, like the ones BPCE writes ("BJRUELN"). Unique per row. */
function refOf(prefix: string, n: number): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let x = (n * 2654435761) >>> 0
  let s = prefix.toUpperCase().slice(0, 1)
  for (let i = 0; i < 6; i++) {
    s += alphabet[x % alphabet.length]
    x = Math.floor(x / alphabet.length) + n * 7 + i
  }
  return s
}

/** One file of the scenario: its bytes, the rows it holds, and the import counts it must give. */
export interface ScenarioFile {
  name: string
  bytes: Uint8Array
  /** Ledger rows the file holds, per account. */
  entries: Entry[]
}

export interface ExpectedCounts {
  newCount: number
  knownCount: number
  conflictCount: number
}

/**
 * The counts each file gives when the files are imported in this order: a row is new the first
 * time any file brings it, known after that. No file carries a conflicting row.
 */
export function expectedCounts(files: readonly ScenarioFile[], seen = new Set<string>()): ExpectedCounts[] {
  return files.map((f) => {
    let newCount = 0
    let knownCount = 0
    for (const e of f.entries) {
      if (seen.has(e.id)) knownCount++
      else {
        seen.add(e.id)
        newCount++
      }
    }
    return { newCount, knownCount, conflictCount: 0 }
  })
}

// Formatting

const pad2 = (n: number | string) => String(n).padStart(2, '0')
export function parts(date: string): [string, string, string] {
  const [y, m, d] = date.split('-') as [string, string, string]
  return [y, m, d]
}
/** 13/07/2026, or 3/7/2026 when `short` (some BPCE exports drop the leading zeros). */
export function ddmmyyyy(date: string, short = false): string {
  const [y, m, d] = parts(date)
  return short ? `${Number(d)}/${Number(m)}/${y}` : `${d}/${m}/${y}`
}
/** 130726: the operation date BPCE writes in a card label. */
export const ddmmyy = (date: string): string => {
  const [y, m, d] = parts(date)
  return `${d}${m}${y.slice(2)}`
}
/** 11/3/2026 (RBC). */
export function mdyyyy(date: string): string {
  const [y, m, d] = parts(date)
  return `${Number(m)}/${Number(d)}/${y}`
}
export const yyyymmdd = (date: string): string => date.replaceAll('-', '')

/** Minor units to "1234,56" / "1234.56", no thousands separator, sign only when negative. */
export function decimal(minor: number, separator: ',' | '.'): string {
  const abs = Math.abs(minor)
  const s = `${Math.floor(abs / 100)}${separator}${pad2(abs % 100)}`
  return minor < 0 ? `-${s}` : s
}

export const FRENCH_MONTHS = ['JANVIER', 'FEVRIER', 'MARS', 'AVRIL', 'MAI', 'JUIN', 'JUILLET', 'AOUT', 'SEPTEMBRE', 'OCTOBRE', 'NOVEMBRE', 'DECEMBRE'] as const
export const FRENCH_MONTHS_ACCENTED = ['JANVIER', 'FÉVRIER', 'MARS', 'AVRIL', 'MAI', 'JUIN', 'JUILLET', 'AOÛT', 'SEPTEMBRE', 'OCTOBRE', 'NOVEMBRE', 'DÉCEMBRE'] as const
export const monthIndex = (date: string): number => Number(parts(date)[1]) - 1

// Encodings

const CP1252_EXTRA: Readonly<Record<string, number>> = {
  '€': 0x80, '‚': 0x82, 'ƒ': 0x83, '„': 0x84, '…': 0x85, '†': 0x86, '‡': 0x87, 'ˆ': 0x88, '‰': 0x89, 'Š': 0x8a, '‹': 0x8b,
  'Œ': 0x8c, 'Ž': 0x8e, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '˜': 0x98, '™': 0x99,
  'š': 0x9a, '›': 0x9b, 'œ': 0x9c, 'ž': 0x9e, 'Ÿ': 0x9f,
}

/** Windows-1252 bytes. Throws on a character the code page does not have, so nothing is silently replaced. */
export function cp1252(text: string): Uint8Array {
  const out = new Uint8Array(text.length)
  let i = 0
  for (const ch of text) {
    const code = ch.codePointAt(0) as number
    if (code < 0x80 || (code >= 0xa0 && code <= 0xff)) out[i++] = code
    else {
      const b = CP1252_EXTRA[ch]
      if (b === undefined) throw new Error(`generator: ${JSON.stringify(ch)} is not in Windows-1252`)
      out[i++] = b
    }
  }
  return out.subarray(0, i)
}

export const ascii = (text: string): Uint8Array => {
  if ([...text].some((ch) => (ch.codePointAt(0) as number) > 0x7f)) throw new Error('generator: non-ASCII text in an ASCII file')
  return new TextEncoder().encode(text)
}

// OFX 1.x (SGML, unclosed tags)

export interface OfxTxn {
  entry: Entry
  name: string
  memo?: string
  checknum?: string
  /** Time and zone after the date, e.g. "120000.000[-5:EST]". */
  time?: string
}

export interface OfxStatementSpec {
  kind: 'bank' | 'card'
  currency: string
  bankId?: string
  branchId?: string
  acctId: string
  acctType?: 'CHECKING' | 'SAVINGS'
  start: string
  end: string
  txns: OfxTxn[]
  ledger: { amountMinor: number; date: string; time?: string }
}

export interface OfxFileSpec {
  /** Header CHARSET: 1252 here, written as Windows-1252 bytes. */
  serverTime: string
  language: 'FRA' | 'ENG'
  fi?: { org: string; fid: string }
  intuBid?: string
  decimal: ',' | '.'
  statement: OfxStatementSpec
  newestFirst?: boolean
}

export function ofxText(spec: OfxFileSpec): string {
  const s = spec.statement
  const L: string[] = [
    'OFXHEADER:100', 'DATA:OFXSGML', 'VERSION:102', 'SECURITY:NONE', 'ENCODING:USASCII', 'CHARSET:1252', 'COMPRESSION:NONE',
    'OLDFILEUID:NONE', 'NEWFILEUID:NONE', '', '<OFX>', '<SIGNONMSGSRSV1>', '<SONRS>', '<STATUS>', '<CODE>0', '<SEVERITY>INFO',
    '</STATUS>', `<DTSERVER>${spec.serverTime}`, `<LANGUAGE>${spec.language}`,
  ]
  if (spec.fi !== undefined) L.push('<FI>', `<ORG>${spec.fi.org}`, `<FID>${spec.fi.fid}`, '</FI>')
  if (spec.intuBid !== undefined) L.push(`<INTU.BID>${spec.intuBid}`, '<INTU.USERID>FICTIF')
  L.push('</SONRS>', '</SIGNONMSGSRSV1>')
  const card = s.kind === 'card'
  L.push(card ? '<CREDITCARDMSGSRSV1>' : '<BANKMSGSRSV1>', card ? '<CCSTMTTRNRS>' : '<STMTTRNRS>', `<TRNUID>${yyyymmdd(s.end)}01`)
  L.push('<STATUS>', '<CODE>0', '<SEVERITY>INFO', '</STATUS>', card ? '<CCSTMTRS>' : '<STMTRS>', `<CURDEF>${s.currency}`)
  if (card) L.push('<CCACCTFROM>', `<ACCTID>${s.acctId}`, '</CCACCTFROM>')
  else {
    L.push('<BANKACCTFROM>')
    if (s.bankId !== undefined) L.push(`<BANKID>${s.bankId}`)
    if (s.branchId !== undefined) L.push(`<BRANCHID>${s.branchId}`)
    L.push(`<ACCTID>${s.acctId}`, `<ACCTTYPE>${s.acctType ?? 'CHECKING'}`, '</BANKACCTFROM>')
  }
  L.push('<BANKTRANLIST>', `<DTSTART>${yyyymmdd(s.start)}`, `<DTEND>${yyyymmdd(s.end)}`)
  const txns = [...s.txns].sort((a, b) => byDate(a.entry, b.entry))
  if (spec.newestFirst === true) txns.reverse()
  for (const t of txns) {
    const e = t.entry
    L.push('<STMTTRN>', `<TRNTYPE>${e.amountMinor < 0 ? 'DEBIT' : 'CREDIT'}`, `<DTPOSTED>${yyyymmdd(e.date)}${t.time ?? ''}`)
    L.push(`<TRNAMT>${e.amountMinor > 0 && spec.decimal === ',' ? '+' : ''}${decimal(e.amountMinor, spec.decimal)}`, `<FITID>${e.fitid}`)
    if (t.checknum !== undefined) L.push(`<CHECKNUM>${t.checknum}`)
    L.push(`<NAME>${t.name}`)
    if (t.memo !== undefined) L.push(`<MEMO>${t.memo}`)
    L.push('</STMTTRN>')
  }
  L.push('</BANKTRANLIST>', '<LEDGERBAL>', `<BALAMT>${decimal(s.ledger.amountMinor, spec.decimal)}`, `<DTASOF>${yyyymmdd(s.ledger.date)}${s.ledger.time ?? ''}`, '</LEDGERBAL>')
  L.push(card ? '</CCSTMTRS>' : '</STMTRS>', card ? '</CCSTMTTRNRS>' : '</STMTTRNRS>', card ? '</CREDITCARDMSGSRSV1>' : '</BANKMSGSRSV1>', '</OFX>', '')
  return L.join('\r\n')
}

/** A recurring series as the generator designed it: what the API's row must say. */
export interface DesignedSeries {
  payee: string
  cadence: 'monthly' | 'biweekly'
  /** Day of the month (monthly) the series is anchored on. */
  day?: number
  usualAmountMinor: number
  lastAmountMinor: number
  previousAmountMinor: number | null
  firstDate: string
  lastDate: string
  nextExpectedDate: string
  occurrences: number
  state: 'active' | 'overdue'
  category: string
}

export function designed(
  payee: string,
  schedule: { cadence: 'monthly'; day: number } | { cadence: 'biweekly' },
  entries: readonly Entry[],
  next: string,
  state: 'active' | 'overdue',
  category: string,
  usual: number,
  previous: number | null = null,
): DesignedSeries {
  const sorted = [...entries].sort(byDate)
  const first = sorted[0] as Entry
  const last = sorted[sorted.length - 1] as Entry
  return {
    payee,
    ...schedule,
    usualAmountMinor: usual,
    lastAmountMinor: last.amountMinor,
    previousAmountMinor: previous,
    firstDate: first.date,
    lastDate: last.date,
    nextExpectedDate: next,
    occurrences: sorted.length,
    state,
    category,
  }
}

/** Median of integers, the two middle ones averaged half away from zero (as the analysis does). */
export function median(values: readonly number[]): number {
  const s = [...values].sort((a, b) => a - b)
  const m = s.length >> 1
  if (s.length % 2 === 1) return s[m] as number
  const sum = (s[m - 1] as number) + (s[m] as number)
  return sum < 0 ? -Math.floor((-sum + 1) / 2) : Math.floor((sum + 1) / 2)
}

// The analysis' month arithmetic, for expectations: the same day each month, clamped.

/** The next date on a monthly schedule anchored on `day`, after `from`. */
export function nextMonthly(from: string, day: number): string {
  const target = addMonths(from, 1)
  const [y, m] = parts(target)
  const last = Number(parts(addDays(addMonths(`${y}-${m}-01`, 1), -1))[2])
  return `${y}-${m}-${pad2(Math.min(day, last))}`
}

/** Nearest-rank percentile of integers. */
export function nearestRank(values: readonly number[], percent: number): number {
  const s = [...values].sort((a, b) => a - b)
  if (s.length === 0) return 0
  const rank = Math.max(1, Math.floor((percent * s.length + 99) / 100))
  return s[Math.min(rank, s.length) - 1] as number
}

/** round(a * b / d) half away from zero, for a non-negative a. */
const mulDivRound = (a: number, b: number, d: number): number => Math.floor((2 * a * b + d) / (2 * d))

export interface ForecastExpectation {
  lowest: { date: string; balanceMinor: number }
  /** The largest projected payment up to the low point. */
  cause: { payee: string; amountMinor: number } | undefined
}

/**
 * The forecast the spec describes (§7.7), worked out independently from the generator's own
 * figures: the balance today, the designed series on their dates (an overdue charge assumed
 * tomorrow), and the day-to-day spending of the last 90 days of data (series and one-off
 * outliers, above twice the 95th percentile, left out) spread evenly. Not a copy of the code: it
 * knows which rows are series because it designed them.
 */
export function expectedForecast(o: {
  rows: readonly Entry[]
  series: readonly DesignedSeries[]
  isSpend: (e: Entry) => boolean
  today: string
  balanceToday: number
  days?: number
}): ForecastExpectation {
  const horizon = o.days ?? 30
  const inSeries = new Set(o.series.map((s) => s.payee))
  const rows = [...o.rows].filter((e) => e.date <= o.today).sort(byDate)
  const to = (rows[rows.length - 1] as Entry).date
  const start = addDays(to, -89)
  const from = (rows[0] as Entry).date > start ? (rows[0] as Entry).date : start
  const spend = rows.filter((e) => e.date >= from && !inSeries.has(e.payee) && o.isSpend(e) && e.amountMinor < 0).map((e) => -e.amountMinor)
  const limit = spend.length >= 20 ? 2 * nearestRank(spend, 95) : Infinity
  const total = spend.filter((a) => a <= limit).reduce((s, a) => s + a, 0)
  const windowDays = diffDays(to, from) + 1

  const end = addDays(o.today, horizon)
  const tomorrow = addDays(o.today, 1)
  const events = new Map<string, { payee: string; amountMinor: number }[]>()
  const at = (date: string, e: { payee: string; amountMinor: number }) => events.set(date, [...(events.get(date) ?? []), e])
  for (const s of o.series) {
    const next = (d: string) => (s.cadence === 'biweekly' ? addDays(d, 14) : nextMonthly(d, s.day as number))
    let date = s.nextExpectedDate
    let pastDue = false
    while (date <= o.today) {
      pastDue = true
      date = next(date)
    }
    const e = { payee: s.payee, amountMinor: s.usualAmountMinor }
    if (pastDue && s.usualAmountMinor < 0) at(tomorrow, e)
    for (; date <= end; date = next(date)) at(date, e)
  }
  let sum = 0
  let lowest: { date: string; balanceMinor: number } | undefined
  for (let k = 1; k <= horizon; k++) {
    const date = addDays(o.today, k)
    for (const e of events.get(date) ?? []) sum += e.amountMinor
    const balanceMinor = o.balanceToday + sum - mulDivRound(total, k, windowDays)
    if (lowest === undefined || balanceMinor < lowest.balanceMinor) lowest = { date, balanceMinor }
  }
  const low = lowest as { date: string; balanceMinor: number }
  let cause: { payee: string; amountMinor: number } | undefined
  for (let d = tomorrow; d <= low.date; d = addDays(d, 1)) {
    for (const e of events.get(d) ?? []) if (e.amountMinor < 0 && (cause === undefined || e.amountMinor < cause.amountMinor)) cause = e
  }
  return { lowest: low, cause }
}

export { addDays, addMonths, diffDays }
