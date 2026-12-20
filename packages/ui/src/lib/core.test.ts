import { afterEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_SETTINGS, type CoreEvent, type Status } from '@aide/shared'
import { CoreError, createCoreClient, resolveEndpoint, toQuery } from './core'

const endpoint = { apiBase: 'http://127.0.0.1:4100/', token: 's3cret' }

const status: Status = {
  name: 'aide-core',
  version: '0.1.0',
  apiVersion: 'v1',
  schemaVersion: 1,
  dataMode: 'sample',
  agent: false,
  startedAt: '2026-12-10T09:00:00.000Z',
}

function fakeFetch(status: number, body: unknown) {
  return vi.fn(async (_url: string | URL | Request, _init?: RequestInit) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }),
  )
}

describe('resolveEndpoint', () => {
  it('prefers the desktop bridge, then the Vite variables, else none', () => {
    const bridge = { apiBase: 'http://127.0.0.1:1', token: 'a', platform: 'linux', appVersion: '0.1.0' }
    const env = { VITE_AIDE_API: 'http://127.0.0.1:2', VITE_AIDE_TOKEN: 'b' }
    expect(resolveEndpoint(bridge, env)).toEqual({ apiBase: 'http://127.0.0.1:1', token: 'a' })
    expect(resolveEndpoint(undefined, env)).toEqual({ apiBase: 'http://127.0.0.1:2', token: 'b' })
    expect(resolveEndpoint(undefined, { VITE_AIDE_API: 'http://127.0.0.1:2' })).toBeNull()
  })
})

describe('HTTP calls', () => {
  it('sends the bearer token and returns a valid status', async () => {
    const fetch = fakeFetch(200, status)
    await expect(createCoreClient(endpoint, { fetch }).getStatus()).resolves.toEqual(status)
    const [url, init] = fetch.mock.calls[0]
    expect(url).toBe('http://127.0.0.1:4100/v1/status')
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer s3cret')
  })

  it('rejects a response that does not match the schema', async () => {
    const fetch = fakeFetch(200, { ...status, apiVersion: 'v2' })
    await expect(createCoreClient(endpoint, { fetch }).getStatus()).rejects.toMatchObject({ code: 'invalid_response' })
  })

  it('rejects settings outside the contract', async () => {
    const fetch = fakeFetch(200, { ...DEFAULT_SETTINGS, safetyBufferMinor: 12.5 })
    await expect(createCoreClient(endpoint, { fetch }).getSettings()).rejects.toBeInstanceOf(CoreError)
  })

  it('surfaces the core error body', async () => {
    const fetch = fakeFetch(401, { error: { code: 'unauthorized', message: 'Bad token' } })
    await expect(createCoreClient(endpoint, { fetch }).getSettings()).rejects.toMatchObject({
      code: 'unauthorized',
      message: 'Bad token',
    })
  })

  it('patches settings with a JSON body', async () => {
    const fetch = fakeFetch(200, { ...DEFAULT_SETTINGS, locale: 'fr' })
    const result = await createCoreClient(endpoint, { fetch }).patchSettings({ locale: 'fr' })
    expect(result.locale).toBe('fr')
    const [, init] = fetch.mock.calls[0]
    expect(init?.method).toBe('PATCH')
    expect(init?.body).toBe('{"locale":"fr"}')
  })

  it('reports an unreachable core', async () => {
    const fetch = vi.fn(async () => {
      throw new TypeError('fetch failed')
    })
    await expect(createCoreClient(endpoint, { fetch }).getStatus()).rejects.toMatchObject({ code: 'unreachable' })
  })
})

class FakeSocket {
  static all: FakeSocket[] = []
  onopen: (() => void) | null = null
  onmessage: ((msg: { data: string }) => void) | null = null
  onclose: (() => void) | null = null
  readonly url: string
  constructor(url: string) {
    this.url = url
    FakeSocket.all.push(this)
  }
  close() {
    this.onclose?.()
  }
  send(data: unknown) {
    this.onmessage?.({ data: typeof data === 'string' ? data : JSON.stringify(data) })
  }
}

describe('event subscription', () => {
  afterEach(() => {
    FakeSocket.all = []
    vi.useRealTimers()
  })

  it('delivers valid events, drops malformed ones, and reconnects with backoff', () => {
    vi.useFakeTimers()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const events: CoreEvent[] = []
    const states: string[] = []
    const client = createCoreClient(endpoint, {
      WebSocket: FakeSocket as unknown as typeof WebSocket,
      minDelay: 100,
      maxDelay: 300,
    })
    const stop = client.subscribe({ onEvent: (e) => events.push(e), onState: (s) => states.push(s) })

    const first = FakeSocket.all[0]
    expect(first.url).toBe('ws://127.0.0.1:4100/v1/events?token=s3cret')
    first.onopen?.()
    first.send({ type: 'hello', status })
    first.send({ type: 'settings.changed', settings: { ...DEFAULT_SETTINGS, theme: 'purple' } })
    first.send('not json')
    expect(events).toEqual([{ type: 'hello', status }])

    // Unexpected drops: 100 ms, then 200 ms, capped at 300 ms.
    first.onclose?.()
    vi.advanceTimersByTime(99)
    expect(FakeSocket.all).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(FakeSocket.all).toHaveLength(2)
    FakeSocket.all[1].onclose?.()
    vi.advanceTimersByTime(200)
    expect(FakeSocket.all).toHaveLength(3)
    FakeSocket.all[2].onclose?.()
    vi.advanceTimersByTime(300)
    expect(FakeSocket.all).toHaveLength(4)

    // A successful open resets the delay.
    FakeSocket.all[3].onopen?.()
    FakeSocket.all[3].onclose?.()
    vi.advanceTimersByTime(100)
    expect(FakeSocket.all).toHaveLength(5)

    stop()
    vi.advanceTimersByTime(10_000)
    expect(FakeSocket.all).toHaveLength(5)
    expect(states.slice(0, 3)).toEqual(['connecting', 'open', 'closed'])
  })
})

describe('money routes', () => {
  const id = '00000000-0000-4000-8000-000000000001'

  it('writes query strings the core reads: numbers, lists joined by commas, nothing empty', () => {
    expect(toQuery({})).toBe('')
    expect(toQuery({ limit: 25, offset: 0, q: '', status: ['open', 'dismissed'], kind: [], uncategorised: true })).toBe(
      '?limit=25&offset=0&status=open%2Cdismissed&uncategorised=true',
    )
  })

  it('builds the paths and bodies of the money calls', async () => {
    const combined = { currency: 'EUR', rates: null, inMinor: 0, outMinor: 0, convertedCurrencies: [], leftOutCurrencies: [] }
    const fetch = fakeFetch(200, { items: [], total: 0, limit: 25, offset: 50, totals: [], combined })
    const client = createCoreClient(endpoint, { fetch })
    await client.listTransactions({ accountId: id, limit: 25, offset: 50, minAmount: -5000 })
    expect(fetch.mock.calls[0][0]).toBe(`http://127.0.0.1:4100/v1/transactions?accountId=${id}&limit=25&offset=50&minAmount=-5000`)

    const del = fakeFetch(200, { accountId: id, transactionsDeleted: 4 })
    await createCoreClient(endpoint, { fetch: del }).deleteAccount(id)
    expect(del.mock.calls[0][0]).toBe(`http://127.0.0.1:4100/v1/accounts/${id}?confirm=true`)
    expect(del.mock.calls[0][1]?.method).toBe('DELETE')

    const estimate = fakeFetch(200, {
      currency: 'EUR',
      rates: { source: 'ecb', date: '2026-12-11', base: 'EUR', rates: { CAD: '1.5524' } },
      today: '2026-12-11',
      incomeMinor: 0,
      spendMinor: 0,
      committedMinor: 0,
      committedCount: 0,
      dayToDayMinor: 0,
      averageDays: null,
      lines: [],
      accounts: [],
      leftOut: [],
    })
    expect((await createCoreClient(endpoint, { fetch: estimate }).getCombinedEstimate()).rates?.date).toBe('2026-12-11')
    expect(estimate.mock.calls[0][0]).toBe('http://127.0.0.1:4100/v1/estimate')

    const undo = fakeFetch(400, { error: { code: 'BAD_REQUEST', message: 'x' } })
    await createCoreClient(endpoint, { fetch: undo }).patchTransaction(id, { category: null }).catch(() => undefined)
    expect(JSON.parse(String(undo.mock.calls[0][1]?.body))).toEqual({ category: null })
  })

  it('sends the upload options in their header, percent-encoded', async () => {
    const fetch = fakeFetch(200, { status: 'needs-input', needs: ['currency'], format: 'qif', accountCandidates: [], dates: null, bankProfileId: null })
    const result = await createCoreClient(endpoint, { fetch }).uploadImport(new Blob(['!Type:Bank']), { filename: 'relevé.qif' })
    expect(result.status).toBe('needs-input')
    const headers = new Headers(fetch.mock.calls[0][1]?.headers)
    expect(JSON.parse(decodeURIComponent(headers.get('x-aide-import-options') ?? ''))).toEqual({ filename: 'relevé.qif' })
    expect(headers.get('authorization')).toBe('Bearer s3cret')
  })

  it('previews an upload with the profile in the options header, and a waiting file with it as the body', async () => {
    const profile = {
      version: 1 as const,
      hasHeader: true,
      dateFormat: 'DD/MM/YYYY',
      decimalSeparator: ',' as const,
      columns: { date: 'Date', description: ['Libellé'] },
      amount: { kind: 'signed' as const, column: 'Montant', expenses: 'negative' as const },
    }
    const preview = { header: ['Date', 'Libellé', 'Montant'], headerLine: 1, headerSignature: 'date|libelle|montant', rows: [], currency: 'EUR', readableRows: 3, skippedRows: 0, inMinor: 100, outMinor: -50 }
    const upload = fakeFetch(200, { status: 'preview', preview })
    const file = new Blob(['Date;Libellé;Montant'])
    const read = await createCoreClient(endpoint, { fetch: upload }).previewImport(file, { profile, currency: 'EUR' })
    expect(read).toEqual({ status: 'preview', preview })
    const [url, init] = upload.mock.calls[0]
    expect(url).toBe('http://127.0.0.1:4100/v1/imports/preview')
    expect(init?.method).toBe('POST')
    expect(init?.body).toBe(file)
    const headers = new Headers(init?.headers)
    expect(JSON.parse(decodeURIComponent(headers.get('x-aide-import-options') ?? ''))).toEqual({ profile, currency: 'EUR' })

    const waiting = fakeFetch(200, { status: 'failed', error: { code: 'csv-header-not-found' } })
    const failed = await createCoreClient(endpoint, { fetch: waiting }).previewWaiting(id, { profile })
    expect(failed).toEqual({ status: 'failed', error: { code: 'csv-header-not-found' } })
    expect(waiting.mock.calls[0][0]).toBe(`http://127.0.0.1:4100/v1/watch/waiting/${id}/preview`)
    expect(JSON.parse(String(waiting.mock.calls[0][1]?.body))).toEqual({ profile })

    const refused = fakeFetch(409, { error: { code: 'CONFLICT', message: 'The file changed' } })
    await expect(createCoreClient(endpoint, { fetch: refused }).previewWaiting(id, { profile })).rejects.toMatchObject({ code: 'CONFLICT' })
  })

  it('rejects a money answer that does not match its schema', async () => {
    const fetch = fakeFetch(200, { items: [{ id, name: 'Current' }] })
    await expect(createCoreClient(endpoint, { fetch }).listAccounts()).rejects.toMatchObject({ code: 'invalid_response' })
  })

  it('surfaces a refused token on a money call', async () => {
    const fetch = fakeFetch(401, { error: { code: 'UNAUTHORIZED', message: 'Missing or invalid token' } })
    await expect(createCoreClient(endpoint, { fetch }).listAlerts({ status: ['open'] })).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })
})
