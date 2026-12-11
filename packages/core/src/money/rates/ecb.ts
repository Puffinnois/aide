// The European Central Bank's daily reference rates (spec §7.8). This file holds the only
// network request the core makes: one GET of a public, keyless XML file, through a fetch
// function the caller injects (tests pass a fake; startCore passes none unless told to). Nothing
// is sent but the request itself: no cookie, no identifier, no query string.
//
// The answer is read like any other untrusted file: size-limited, parsed by the core's own small
// XML reader (which refuses document types and entities), and every rate is checked. A document
// with one bad rate is refused whole, so the last good set stays in use.
import { addDays, isIsoDate, RateSchema, type ExchangeRates } from '@aide/shared'
import { children, parseMarkup, type Element } from '../parsers/markup.js'

export const ECB_DAILY_URL = 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml'

/** The real file is about 1.6 KB. */
export const MAX_RATES_BYTES = 64 * 1024
export const FETCH_TIMEOUT_MS = 20_000

/** The part of `fetch` used here, so a test can pass a plain function. */
export type FetchLike = (url: string, init: { signal: AbortSignal; headers: Record<string, string>; redirect: 'error' }) => Promise<Response>

/** Codes for the log; never a message or text from the network. */
export type RatesErrorCode =
  | 'network-error'
  | 'timeout'
  | 'http-error'
  | 'too-large'
  | 'xml-refused'
  | 'no-rates'
  | 'bad-date'
  | 'bad-rate'

export type RatesResult = { ok: true; rates: ExchangeRates } | { ok: false; code: RatesErrorCode; detail?: string }

export interface FetchRatesOptions {
  timeoutMs?: number
  /** Aborts the request: the core is stopping. */
  signal?: AbortSignal
}

/** Fetches and parses the daily file. Never throws. `today` bounds the reference date it accepts. */
export async function fetchEcbRates(fetchFn: FetchLike, today: string, options: FetchRatesOptions = {}): Promise<RatesResult> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? FETCH_TIMEOUT_MS)
  const stop = () => controller.abort()
  options.signal?.addEventListener('abort', stop)
  if (options.signal?.aborted === true) controller.abort()
  try {
    let res: Response
    try {
      // A redirect is refused: it would send the request to an address nobody approved.
      res = await fetchFn(ECB_DAILY_URL, { signal: controller.signal, headers: { Accept: 'application/xml, text/xml' }, redirect: 'error' })
    } catch {
      return { ok: false, code: controller.signal.aborted ? 'timeout' : 'network-error' }
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined)
      return { ok: false, code: 'http-error', detail: String(res.status) }
    }
    const text = await readLimited(res, MAX_RATES_BYTES)
    if (text === 'too-large') return { ok: false, code: 'too-large' }
    if (text === undefined) return { ok: false, code: controller.signal.aborted ? 'timeout' : 'network-error' }
    return parseEcbXml(text, today)
  } finally {
    clearTimeout(timer)
    options.signal?.removeEventListener('abort', stop)
  }
}

/** The body as text, cut off past `limit` bytes; undefined when the stream fails. */
async function readLimited(res: Response, limit: number): Promise<string | undefined | 'too-large'> {
  const declared = Number(res.headers.get('content-length') ?? '0')
  if (declared > limit) {
    await res.body?.cancel().catch(() => undefined)
    return 'too-large'
  }
  if (res.body === null) return ''
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) {
        await reader.cancel().catch(() => undefined)
        return 'too-large'
      }
      chunks.push(value)
    }
  } catch {
    return undefined
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    bytes.set(c, at)
    at += c.byteLength
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes)
}

const CURRENCY = /^[A-Z]{3}$/

/**
 * Reads eurofxref-daily.xml:
 *
 *   <gesmes:Envelope …><Cube><Cube time='2026-12-11'><Cube currency='USD' rate='1.0820'/>…
 *
 * One dated set, every currency a three-letter code once, every rate a positive decimal, and a
 * date neither in the future (a day of slack for time zones) nor older than a month. Pure.
 */
export function parseEcbXml(text: string, today: string): RatesResult {
  const parsed = parseMarkup(text, 'xml')
  if (!parsed.ok) return { ok: false, code: 'xml-refused', detail: parsed.code }
  if (parsed.root.name !== 'Envelope') return { ok: false, code: 'no-rates', detail: 'root' }
  const dated = children(parsed.root, 'Cube').flatMap((outer) => children(outer, 'Cube')).filter((c) => c.attrs['time'] !== undefined)
  if (dated.length !== 1) return { ok: false, code: 'no-rates', detail: `${dated.length} dated sets` }
  const set = dated[0] as Element
  const date = set.attrs['time'] as string
  if (!isIsoDate(date) || date > addDays(today, 1) || date < addDays(today, -31)) return { ok: false, code: 'bad-date' }

  const rates: Record<string, string> = {}
  for (const cube of children(set, 'Cube')) {
    const currency = cube.attrs['currency']
    const rate = cube.attrs['rate']?.trim()
    if (currency === undefined || !CURRENCY.test(currency) || currency === 'EUR' || Object.hasOwn(rates, currency)) {
      return { ok: false, code: 'bad-rate', detail: 'currency' }
    }
    if (rate === undefined || !RateSchema.safeParse(rate).success) return { ok: false, code: 'bad-rate', detail: currency }
    rates[currency] = rate
  }
  if (Object.keys(rates).length === 0) return { ok: false, code: 'no-rates', detail: 'empty set' }
  return { ok: true, rates: { source: 'ecb', date, base: 'EUR', rates } }
}
