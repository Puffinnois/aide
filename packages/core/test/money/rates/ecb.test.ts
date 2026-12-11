// The ECB reader against a recorded response (a real eurofxref-daily.xml, public reference data)
// and against broken ones. Every fetch here is a fake: nothing leaves the machine.
import { describe, expect, it, vi } from 'vitest'
import { ECB_DAILY_URL, fetchEcbRates, MAX_RATES_BYTES, parseEcbXml, type FetchLike } from '../../../src/money/rates/ecb.js'
import { answering, ECB_FIXTURE } from './helpers.js'

const TODAY = '2026-12-11'

const doc = (cubes: string, time = '2026-12-11') =>
  `<?xml version="1.0" encoding="UTF-8"?><gesmes:Envelope xmlns:gesmes="http://www.gesmes.org/xml/2002-08-01" xmlns="http://www.ecb.int/vocabulary/2002-08-01/eurofxref"><Cube><Cube time='${time}'>${cubes}</Cube></Cube></gesmes:Envelope>`

describe('parseEcbXml', () => {
  it('reads the recorded file: one dated set, every rate as written', () => {
    const result = parseEcbXml(ECB_FIXTURE, TODAY)
    if (!result.ok) expect.fail(result.code)
    expect(result.rates.source).toBe('ecb')
    expect(result.rates.base).toBe('EUR')
    expect(result.rates.date).toBe('2026-12-11')
    expect(Object.keys(result.rates.rates)).toHaveLength(29)
    expect(result.rates.rates).toMatchObject({ USD: '1.0820', CAD: '1.5524', JPY: '174.42', GBP: '0.83505', IDR: '19898.95' })
    expect(result.rates.rates['EUR']).toBeUndefined()
  })

  it('accepts a date a day ahead (time zones) and refuses one further ahead or a month old', () => {
    expect(parseEcbXml(ECB_FIXTURE, '2026-12-10').ok).toBe(true)
    expect(parseEcbXml(ECB_FIXTURE, '2026-12-09')).toMatchObject({ ok: false, code: 'bad-date' })
    expect(parseEcbXml(ECB_FIXTURE, '2027-01-20')).toMatchObject({ ok: false, code: 'bad-date' })
    expect(parseEcbXml(doc(`<Cube currency='USD' rate='1.08'/>`, '2026-13-01'), TODAY)).toMatchObject({ ok: false, code: 'bad-date' })
  })

  it('refuses the whole document for one bad rate or currency', () => {
    for (const bad of ['0', '-1.2', '1,08', '1e3', 'abc', '']) {
      expect(parseEcbXml(doc(`<Cube currency='USD' rate='1.08'/><Cube currency='CAD' rate='${bad}'/>`), TODAY), bad).toMatchObject({ ok: false, code: 'bad-rate' })
    }
    for (const currency of ['usd', 'EURO', 'EUR', '__proto__']) {
      expect(parseEcbXml(doc(`<Cube currency='${currency}' rate='1.08'/>`), TODAY), currency).toMatchObject({ ok: false, code: 'bad-rate' })
    }
    expect(parseEcbXml(doc(`<Cube currency='USD' rate='1.08'/><Cube currency='USD' rate='1.09'/>`), TODAY)).toMatchObject({ ok: false, code: 'bad-rate' })
    expect(parseEcbXml(doc(`<Cube rate='1.08'/>`), TODAY)).toMatchObject({ ok: false, code: 'bad-rate' })
  })

  it('refuses a document type, an entity, a malformed or unrelated document, and an empty set', () => {
    const doctype = `<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "1.5">]>${doc(`<Cube currency='USD' rate='&a;'/>`).replace(/^<\?xml[^>]*>/, '')}`
    expect(parseEcbXml(doctype, TODAY)).toMatchObject({ ok: false, code: 'xml-refused' })
    expect(parseEcbXml(doc(`<Cube currency='USD' rate='&foo;'/>`), TODAY)).toMatchObject({ ok: false, code: 'xml-refused' })
    expect(parseEcbXml('<html><body>Maintenance</body></html>', TODAY)).toMatchObject({ ok: false, code: 'no-rates' })
    expect(parseEcbXml(ECB_FIXTURE.slice(0, 400), TODAY)).toMatchObject({ ok: false, code: 'xml-refused' })
    expect(parseEcbXml(doc(''), TODAY)).toMatchObject({ ok: false, code: 'no-rates' })
    expect(parseEcbXml('', TODAY)).toMatchObject({ ok: false })
  })
})

describe('fetchEcbRates', () => {
  it('asks the ECB address once, with nothing but the request, and reads the answer', async () => {
    const fetchFn = answering(ECB_FIXTURE, { headers: { 'Content-Type': 'text/xml' } })
    const result = await fetchEcbRates(fetchFn, TODAY)
    expect(result).toMatchObject({ ok: true, rates: { date: '2026-12-11' } })
    expect(fetchFn).toHaveBeenCalledTimes(1)
    const [url, init] = (fetchFn as ReturnType<typeof vi.fn>).mock.calls[0] as Parameters<FetchLike>
    expect(url).toBe(ECB_DAILY_URL)
    expect(url).toBe('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml')
    expect(Object.keys(init.headers)).toEqual(['Accept'])
    expect(init.redirect).toBe('error')
  })

  it('reports a network failure, an HTTP error and a timeout as codes, never throwing', async () => {
    expect(await fetchEcbRates(vi.fn(async () => Promise.reject(new TypeError('fetch failed'))), TODAY)).toEqual({ ok: false, code: 'network-error' })
    expect(await fetchEcbRates(answering('busy', { status: 503 }), TODAY)).toEqual({ ok: false, code: 'http-error', detail: '503' })
    const hanging: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))
    expect(await fetchEcbRates(hanging, TODAY, { timeoutMs: 20 })).toEqual({ ok: false, code: 'timeout' })
  })

  it('stops reading past the size limit, declared or streamed', async () => {
    const big = new Uint8Array(MAX_RATES_BYTES + 1)
    expect(await fetchEcbRates(answering(big), TODAY)).toEqual({ ok: false, code: 'too-large' })
    expect(await fetchEcbRates(answering('x', { headers: { 'Content-Length': String(MAX_RATES_BYTES * 10) } }), TODAY)).toEqual({ ok: false, code: 'too-large' })
  })

  it('aborts when the caller stops', async () => {
    const stop = new AbortController()
    const hanging: FetchLike = (_url, init) =>
      new Promise((_resolve, reject) => init.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))
    const pending = fetchEcbRates(hanging, TODAY, { signal: stop.signal })
    stop.abort()
    expect(await pending).toEqual({ ok: false, code: 'timeout' })
  })
})
