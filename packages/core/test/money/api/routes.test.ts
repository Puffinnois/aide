// Contract tests for the money API: every route's answer is checked against its schema from
// `shared`, and every route is tried without the token, with a bad request and with an unknown id.
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { request } from 'node:http'
import { join, parse } from 'node:path'
import {
  AccountAnchorsSchema,
  AccountDeletedSchema,
  AccountListSchema,
  AccountSummarySchema,
  AlertListSchema,
  AlertSchema,
  BankProfileListSchema,
  BankProfileSchema,
  CsvPreviewResultSchema,
  ErrorSchema,
  FOLDER_ERROR_CODES,
  EstimateResponseSchema,
  ForecastResponseSchema,
  ImportResultSchema,
  ImportRunPageSchema,
  ImportRunSchema,
  ImportSettingsSchema,
  ManualBalanceResultSchema,
  MAX_UPLOAD_BYTES,
  MerchantDetachedSchema,
  MerchantPageSchema,
  MerchantSummarySchema,
  RecurringListSchema,
  RecurringSchema,
  ROUTES,
  routePath,
  StatusSchema,
  TransactionPageSchema,
  TransactionSchema,
  WatchStatusSchema,
  IMPORT_OPTIONS_HEADER,
  type CsvProfile,
  type ImportResult,
} from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { unknownCsv } from '../import/helpers.js'
import { apiCore, sixMonthsOfx, tempDir, type ApiCore } from './helpers.js'

const fixture = (...parts: string[]) => new Uint8Array(readFileSync(join(import.meta.dirname, '..', '..', 'fixtures', ...parts)))
const path = (route: string, id: string) => routePath(route, { id })

async function errorCode(res: Response, status: number): Promise<string> {
  const text = await res.text()
  if (res.status !== status) expect.fail(`expected ${status}, got ${res.status}: ${text}`)
  return ErrorSchema.parse(JSON.parse(text)).error.code
}

async function imported(core: ApiCore, bytes: Uint8Array, options?: Parameters<ApiCore['upload']>[1]) {
  const result = await core.json(await core.upload(bytes, options), 200, ImportResultSchema)
  if (result.status !== 'imported') expect.fail(`expected imported, got ${JSON.stringify(result).slice(0, 300)}`)
  return result
}

/** One request with a raw HTTP client, to control the declared length and the streaming. */
function rawPost(
  port: number,
  token: string,
  path: string,
  write: (req: ReturnType<typeof request>) => void,
  headers: Record<string, string | number> = {},
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port, path, method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/octet-stream', ...headers } },
      (res) => {
        let body = ''
        res.on('data', (chunk: Buffer) => (body += chunk.toString()))
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }))
      },
    )
    // The server may answer and close before the whole body is sent: that is the point.
    req.on('error', (e: NodeJS.ErrnoException) => (e.code === 'EPIPE' || e.code === 'ECONNRESET' ? undefined : reject(e)))
    write(req)
  })
}

const ROUTE_CALLS: [string, string][] = [
  ['GET', ROUTES.accounts],
  ['POST', ROUTES.accounts],
  ['GET', path(ROUTES.account, randomUUID())],
  ['PATCH', path(ROUTES.account, randomUUID())],
  ['DELETE', path(ROUTES.account, randomUUID())],
  ['GET', path(ROUTES.accountAnchors, randomUUID())],
  ['POST', path(ROUTES.accountBalance, randomUUID())],
  ['GET', path(ROUTES.accountForecast, randomUUID())],
  ['GET', path(ROUTES.accountEstimate, randomUUID())],
  ['GET', ROUTES.estimate],
  ['GET', ROUTES.transactions],
  ['PATCH', path(ROUTES.transaction, randomUUID())],
  ['POST', ROUTES.imports],
  ['POST', ROUTES.importPreview],
  ['GET', ROUTES.imports],
  ['GET', path(ROUTES.importRun, randomUUID())],
  ['GET', ROUTES.bankProfiles],
  ['GET', path(ROUTES.bankProfile, 'fr/boursorama')],
  ['DELETE', path(ROUTES.bankProfile, randomUUID())],
  ['GET', ROUTES.merchants],
  ['GET', path(ROUTES.merchant, randomUUID())],
  ['PATCH', path(ROUTES.merchant, randomUUID())],
  ['POST', path(ROUTES.merchantMerge, randomUUID())],
  ['POST', path(ROUTES.merchantDetach, randomUUID())],
  ['GET', ROUTES.recurring],
  ['PATCH', path(ROUTES.recurringSeries, randomUUID())],
  ['GET', ROUTES.alerts],
  ['PATCH', path(ROUTES.alert, randomUUID())],
  ['GET', ROUTES.importSettings],
  ['PATCH', ROUTES.importSettings],
  ['GET', ROUTES.watch],
  ['POST', ROUTES.watchRetry],
  ['POST', path(ROUTES.watchWaitingImport, randomUUID())],
  ['POST', path(ROUTES.watchWaitingPreview, randomUUID())],
]

describe('every money route', () => {
  it('requires the token', async () => {
    const core = await apiCore()
    for (const [method, route] of ROUTE_CALLS) {
      for (const headers of [{}, { Authorization: 'Bearer wrong-token-xxxxxxxx' }] as Record<string, string>[]) {
        const res = await fetch(core.base + route, { method, headers, ...(method === 'GET' ? {} : { body: '{}' }) })
        expect(await errorCode(res, 401), `${method} ${route}`).toBe('UNAUTHORIZED')
      }
    }
  })

  it('refuses a foreign Host header', async () => {
    const core = await apiCore()
    const status = await new Promise<number>((resolve, reject) => {
      const req = request({ host: '127.0.0.1', port: core.port, path: ROUTES.accounts, headers: { Host: 'evil.example', Authorization: `Bearer ${core.token}` } }, (res) => {
        res.resume()
        resolve(res.statusCode ?? 0)
      })
      req.on('error', reject)
      req.end()
    })
    expect(status).toBe(403)
  })

  it('answers unknown ids with 404 and malformed ids with 400, before any SQL', async () => {
    const core = await apiCore()
    for (const [method, route] of ROUTE_CALLS) {
      if (!/[0-9a-f]{8}-[0-9a-f]{4}-/.test(route)) continue
      const res = await core.call(method, route, method === 'GET' || method === 'DELETE' ? undefined : validBody(route))
      const expected = method === 'DELETE' && route.includes('/accounts/') ? 400 : 404
      expect(res.status, `${method} ${route}`).toBe(expected)
    }
    for (const route of [ROUTES.account, ROUTES.transaction, ROUTES.merchant, ROUTES.alert, ROUTES.recurringSeries, ROUTES.importRun]) {
      const res = await core.call('GET', route.replace(':id', "1' OR '1'='1"))
      expect([400, 404]).toContain(res.status)
    }
    expect(await errorCode(await core.call('GET', path(ROUTES.account, 'not-a-uuid')), 400)).toBe('BAD_REQUEST')
    expect(await errorCode(await core.call('PATCH', path(ROUTES.alert, 'x'), { status: 'dismissed' }), 400)).toBe('BAD_REQUEST')
  })

  it('allows CORS preflight for the configured origin with the methods and the upload header', async () => {
    const devOrigin = 'http://localhost:5173'
    const core = await apiCore({ devOrigins: [devOrigin] })
    for (const method of ['POST', 'DELETE', 'PATCH']) {
      const res = await fetch(core.base + ROUTES.imports, {
        method: 'OPTIONS',
        headers: { Origin: devOrigin, 'Access-Control-Request-Method': method, 'Access-Control-Request-Headers': 'x-aide-import-options' },
      })
      expect(res.headers.get('access-control-allow-origin')).toBe(devOrigin)
      expect(res.headers.get('access-control-allow-methods')).toContain(method)
      expect(res.headers.get('access-control-allow-headers')?.toLowerCase()).toContain('x-aide-import-options')
    }
    const evil = await fetch(core.base + ROUTES.imports, { method: 'OPTIONS', headers: { Origin: 'http://evil.example', 'Access-Control-Request-Method': 'POST' } })
    expect(evil.headers.get('access-control-allow-origin')).toBeNull()
  })
})

/** How unknownCsv() files are written, as a user would set it in the column check. */
const HAND_PROFILE: CsvProfile = {
  version: 1,
  delimiter: ';',
  hasHeader: true,
  dateFormat: 'DD/MM/YYYY',
  decimalSeparator: ',',
  columns: { date: 'Jour', description: ['Texte'] },
  amount: { kind: 'signed', column: 'Valeur', expenses: 'negative' },
}

function validBody(route: string): unknown {
  if (route.endsWith('/balance')) return { date: '2026-12-01', amountMinor: 100 }
  if (route.endsWith('/merge')) return { mergedId: randomUUID() }
  if (route.endsWith('/detach')) return { key: 'x' }
  if (route.endsWith('/import')) return {}
  if (route.endsWith('/preview')) return { profile: HAND_PROFILE }
  if (route.includes('/alerts/')) return { status: 'dismissed' }
  if (route.includes('/recurring/')) return { ignored: true }
  if (route.includes('/transactions/')) return { category: 'groceries' }
  if (route.includes('/merchants/')) return { name: 'X' }
  return { name: 'X' }
}

describe('accounts', () => {
  it('creates, lists, renames, retypes and reports dataMode live once one exists', async () => {
    const core = await apiCore()
    expect((await core.get(ROUTES.status, StatusSchema)).dataMode).toBe('sample')
    const created = await core.send('POST', ROUTES.accounts, { name: 'Compte courant', currency: 'EUR' }, AccountSummarySchema, 201)
    expect(created).toMatchObject({ name: 'Compte courant', currency: 'EUR', type: 'checking', balance: null, transactionCount: 0, lastTransactionDate: null })
    expect((await core.get(ROUTES.status, StatusSchema)).dataMode).toBe('live')

    const list = await core.get(ROUTES.accounts, AccountListSchema)
    expect(list.items.map((a) => a.id)).toEqual([created.id])
    const renamed = await core.send('PATCH', path(ROUTES.account, created.id), { name: 'Joint', type: 'savings' }, AccountSummarySchema)
    expect(renamed).toMatchObject({ name: 'Joint', type: 'savings' })
    expect(await core.get(path(ROUTES.account, created.id), AccountSummarySchema)).toMatchObject({ name: 'Joint' })
  })

  it('tells a name the user gave from a default one, and gives the default back on name: null', async () => {
    const core = await apiCore()
    const created = await core.send('POST', ROUTES.accounts, { name: 'Compte courant', currency: 'EUR' }, AccountSummarySchema, 201)
    expect(created.nameIsDefault).toBe(false)
    const reset = await core.send('PATCH', path(ROUTES.account, created.id), { name: null }, AccountSummarySchema)
    expect(reset).toMatchObject({ name: 'Compte courant', nameIsDefault: true })
    const named = await core.send('PATCH', path(ROUTES.account, created.id), { name: 'Joint' }, AccountSummarySchema)
    expect(named).toMatchObject({ name: 'Joint', nameIsDefault: false })
  })

  it.each([
    ['an unknown field', { name: 'A', currency: 'EUR', colour: 'red' }],
    ['a bad currency', { name: 'A', currency: 'euro' }],
    ['an empty name', { name: '  ', currency: 'EUR' }],
    ['a bad type', { name: 'A', currency: 'EUR', type: 'loan' }],
  ])('refuses a create with %s', async (_label, body) => {
    const core = await apiCore()
    expect(await errorCode(await core.call('POST', ROUTES.accounts, body), 400)).toBe('BAD_REQUEST')
    expect((await core.get(ROUTES.accounts, AccountListSchema)).items).toEqual([])
  })

  it('refuses an empty or unknown patch, and answers 404 for an unknown account', async () => {
    const core = await apiCore()
    const a = await core.send('POST', ROUTES.accounts, { name: 'A', currency: 'EUR' }, AccountSummarySchema, 201)
    expect(await errorCode(await core.call('PATCH', path(ROUTES.account, a.id), {}), 400)).toBe('BAD_REQUEST')
    expect(await errorCode(await core.call('PATCH', path(ROUTES.account, a.id), { currency: 'USD' }), 400)).toBe('BAD_REQUEST')
    expect(await errorCode(await core.call('PATCH', path(ROUTES.account, randomUUID()), { name: 'B' }), 404)).toBe('NOT_FOUND')
  })

  it('deletes only with confirm=true, and the delete takes the transactions with it', async () => {
    const core = await apiCore()
    const result = await imported(core, sixMonthsOfx())
    const id = result.accounts[0]!.accountId
    expect(await errorCode(await core.call('DELETE', path(ROUTES.account, id)), 400)).toBe('CONFIRMATION_REQUIRED')
    expect(await errorCode(await core.call('DELETE', `${path(ROUTES.account, id)}?confirm=yes`), 400)).toBe('CONFIRMATION_REQUIRED')
    expect((await core.get(ROUTES.transactions, TransactionPageSchema)).total).toBe(30)

    const deleted = await core.json(await core.call('DELETE', `${path(ROUTES.account, id)}?confirm=true`), 200, AccountDeletedSchema)
    expect(deleted).toEqual({ accountId: id, transactionsDeleted: 30 })
    expect((await core.get(ROUTES.transactions, TransactionPageSchema)).total).toBe(0)
    expect((await core.get(ROUTES.recurring, RecurringListSchema)).items).toEqual([])
    expect((await core.get(ROUTES.status, StatusSchema)).dataMode).toBe('sample')
    expect(await errorCode(await core.call('DELETE', `${path(ROUTES.account, id)}?confirm=true`), 404)).toBe('NOT_FOUND')
  })

  it('takes a typed-in balance, refuses one dated after today, and lists anchors and gaps', async () => {
    const core = await apiCore()
    const a = await core.send('POST', ROUTES.accounts, { name: 'A', currency: 'EUR' }, AccountSummarySchema, 201)
    const forecast = await core.get(path(ROUTES.accountForecast, a.id), ForecastResponseSchema)
    expect(forecast.forecast).toBeNull()
    expect(forecast.notes.map((n) => n.code)).toContain('no-balance')

    const set = await core.send('POST', path(ROUTES.accountBalance, a.id), { date: '2026-12-09', amountMinor: 123456 }, ManualBalanceResultSchema)
    expect(set.anchor).toMatchObject({ date: '2026-12-09', amountMinor: 123456, source: 'manual' })
    expect(set.account.balance).toMatchObject({ amountMinor: 123456, anchorSource: 'manual' })
    expect(await errorCode(await core.call('POST', path(ROUTES.accountBalance, a.id), { date: '2026-12-11', amountMinor: 1 }), 400)).toBe('BAD_REQUEST')
    expect(await errorCode(await core.call('POST', path(ROUTES.accountBalance, a.id), { date: '2026-12-01', amountMinor: 1.5 }), 400)).toBe('BAD_REQUEST')
    expect(await errorCode(await core.call('POST', path(ROUTES.accountBalance, randomUUID()), { date: '2026-12-01', amountMinor: 1 }), 404)).toBe('NOT_FOUND')

    const anchors = await core.get(path(ROUTES.accountAnchors, a.id), AccountAnchorsSchema)
    expect(anchors.anchors).toHaveLength(1)
    expect(anchors.gaps).toEqual([])
  })

  it('lists each account with its balance, dates and transaction count', async () => {
    const core = await apiCore()
    await imported(core, sixMonthsOfx())
    const [account] = (await core.get(ROUTES.accounts, AccountListSchema)).items
    expect(account).toMatchObject({
      transactionCount: 30,
      firstTransactionDate: '2026-06-01',
      lastTransactionDate: '2026-11-20',
      balance: { date: '2026-12-10', amountMinor: 152040, anchorDate: '2026-11-30', anchorSource: 'statement' },
    })
  })
})

describe('upload', () => {
  it('imports an OFX file, and the same file again adds nothing', async () => {
    const core = await apiCore()
    const first = await imported(core, sixMonthsOfx(), { filename: 'releve.ofx' })
    expect(first.run).toMatchObject({ source: 'upload', filename: 'releve.ofx', newCount: 30 })
    const again = await imported(core, sixMonthsOfx(), { filename: 'releve.ofx' })
    expect(again.run).toMatchObject({ newCount: 0, knownCount: 30 })
    expect(again.accounts[0]!.accountId).toBe(first.accounts[0]!.accountId)

    const runs = await core.get(ROUTES.imports, ImportRunPageSchema)
    expect(runs.total).toBe(2)
    expect(runs.items[0]!.id).toBe(again.run.id)
    expect(await core.get(path(ROUTES.importRun, first.run.id), ImportRunSchema)).toMatchObject({ id: first.run.id, newCount: 30 })
    const paged = await core.get(`${ROUTES.imports}?limit=1&offset=1`, ImportRunPageSchema)
    expect(paged).toMatchObject({ total: 2, limit: 1, offset: 1 })
    expect(paged.items.map((r) => r.id)).toEqual([first.run.id])
  })

  it('refuses a body declared over the limit before reading it', async () => {
    const core = await apiCore()
    const started = Date.now()
    // Declares 1 byte over the limit and sends almost nothing: an answer proves nothing was buffered.
    const res = await rawPost(core.port, core.token, ROUTES.imports, (req) => req.write('OFXHEADER:100\n'), { 'Content-Length': MAX_UPLOAD_BYTES + 1 })
    expect(res.status).toBe(413)
    expect(ErrorSchema.parse(JSON.parse(res.body)).error.code).toBe('TOO_LARGE')
    expect(Date.now() - started).toBeLessThan(5000)
    expect((await core.get(ROUTES.imports, ImportRunPageSchema)).total).toBe(0)
  })

  it('cuts off a chunked body as soon as it passes the limit', async () => {
    const core = await apiCore()
    const chunk = new Uint8Array(1024 * 1024).fill(0x41)
    const res = await rawPost(core.port, core.token, ROUTES.imports, (req) => {
      let sent = 0
      const pump = () => {
        // Streams up to twice the limit; the server answers once it has seen one byte too many.
        while (sent < 2 * MAX_UPLOAD_BYTES) {
          sent += chunk.length
          if (!req.write(chunk)) return void req.once('drain', pump)
        }
        req.end()
      }
      pump()
    }, { 'Transfer-Encoding': 'chunked' })
    expect(res.status).toBe(413)
    expect((await core.get(ROUTES.imports, ImportRunPageSchema)).total).toBe(0)
  })

  it('keeps the 64 KiB limit on every other route', async () => {
    const core = await apiCore()
    const res = await core.call('POST', ROUTES.accounts, { name: 'A', currency: 'EUR', institution: 'x'.repeat(70 * 1024) })
    expect(await errorCode(res, 413)).toBe('TOO_LARGE')
  })

  it('refuses malformed options, unknown options and an empty body', async () => {
    const core = await apiCore()
    const bytes = sixMonthsOfx()
    expect(await errorCode(await core.upload(bytes, undefined, { 'x-aide-import-options': '%7Bnot json' }), 400)).toBe('BAD_REQUEST')
    expect(await errorCode(await core.upload(bytes, { colour: 'red' } as never), 400)).toBe('BAD_REQUEST')
    expect(await errorCode(await core.upload(bytes, { answers: { accountId: 'nope' } }), 400)).toBe('BAD_REQUEST')
    expect(await errorCode(await core.upload(bytes, { answers: { accountId: randomUUID(), newAccount: { name: 'X' } } }), 400)).toBe('BAD_REQUEST')
    expect(await errorCode(await core.upload(new Uint8Array(0)), 400)).toBe('BAD_REQUEST')
    expect((await core.get(ROUTES.imports, ImportRunPageSchema)).total).toBe(0)
  })

  it('answers a currency mismatch as a failed import, not a server error', async () => {
    const core = await apiCore()
    const usd = await core.send('POST', ROUTES.accounts, { name: 'US', currency: 'USD' }, AccountSummarySchema, 201)
    const result = await core.json(await core.upload(sixMonthsOfx(), { answers: { accountId: usd.id } }), 200, ImportResultSchema)
    expect(result.status).toBe('failed')
    if (result.status === 'failed') expect(result.error.code).toBe('currency-mismatch')
    expect((await core.get(ROUTES.transactions, TransactionPageSchema)).total).toBe(0)
  })

  it('takes a CSV through needs-profile, then the confirmed profile, then imports silently next time', async () => {
    const core = await apiCore()
    const rows = [
      { date: '2026-11-02', label: 'CB BOULANGERIE FICTIVE', amount: '-4,20' },
      { date: '2026-11-05', label: 'VIR EMPLOYEUR EXEMPLE', amount: '2150,00' },
      { date: '2026-11-20', label: 'PRLV LOYER RESIDENCE', amount: '-750,00' },
    ]
    const file = unknownCsv(rows)
    const first = await core.json(await core.upload(file, { filename: 'export.csv' }), 200, ImportResultSchema)
    expect(first.status).toBe('needs-profile')
    if (first.status !== 'needs-profile') return
    expect(first.inference.preview.rows.length).toBeGreaterThan(0)
    expect((await core.get(ROUTES.transactions, TransactionPageSchema)).total).toBe(0)

    const confirmed = await imported(core, file, { filename: 'export.csv', answers: { profile: { profile: first.inference.profile, name: 'Ma banque' }, currency: 'EUR' } })
    expect(confirmed.run.newCount).toBe(3)
    const userProfiles = await core.get(`${ROUTES.bankProfiles}?origin=user`, BankProfileListSchema)
    expect(userProfiles.items.map((p) => p.name)).toEqual(['Ma banque'])
    expect(confirmed.bankProfileId).toBe(userProfiles.items[0]!.id)

    // The next export of that bank needs no confirmation.
    const next = await imported(core, unknownCsv([...rows, { date: '2026-11-28', label: 'CB CAFE EXEMPLE', amount: '-3,10' }]))
    expect(next.run).toMatchObject({ newCount: 1, knownCount: 3 })
  })

  it('asks a QIF file for its currency, then imports it with the answer', async () => {
    const core = await apiCore()
    const qif = fixture('qif', 'fr-day-first-1252.qif')
    const first = await core.json(await core.upload(qif, { filename: 'compte.qif' }), 200, ImportResultSchema)
    expect(first).toMatchObject({ status: 'needs-input', format: 'qif' })
    if (first.status !== 'needs-input') return
    expect(first.needs).toContain('currency')
    expect((await core.get(ROUTES.imports, ImportRunPageSchema)).total).toBe(0)
    const result = await imported(core, qif, { filename: 'compte.qif', answers: { currency: 'EUR', newAccount: { name: 'Compte QIF' } } })
    expect(result.run.newCount).toBeGreaterThan(0)
  })
})

describe('preview of an edited CSV profile', () => {
  const rows = [
    { date: '2026-11-02', label: 'CB BOULANGERIE FICTIVE', amount: '-4,20' },
    { date: '2026-11-05', label: 'VIR EMPLOYEUR EXEMPLE', amount: '2150,00' },
    { date: '2026-11-20', label: 'PRLV LOYER RESIDENCE', amount: '-750,00' },
  ]
  const previewCall = (core: ApiCore, bytes: Uint8Array, header?: string) =>
    fetch(core.base + ROUTES.importPreview, {
      method: 'POST',
      headers: { Authorization: `Bearer ${core.token}`, 'Content-Type': 'application/octet-stream', ...(header === undefined ? {} : { [IMPORT_OPTIONS_HEADER]: header }) },
      body: bytes,
    })
  const encoded = (request: unknown) => encodeURIComponent(JSON.stringify(request))

  it('reads the uploaded bytes with the profile given, and writes nothing', async () => {
    const core = await apiCore()
    const file = unknownCsv(rows)
    const read = await core.json(await previewCall(core, file, encoded({ profile: HAND_PROFILE })), 200, CsvPreviewResultSchema)
    if (read.status !== 'preview') expect.fail(JSON.stringify(read))
    expect(read.preview).toMatchObject({ header: ['Jour', 'Texte', 'Valeur'], currency: null, readableRows: 3, skippedRows: 0, inMinor: 215000, outMinor: -75420 })
    expect(read.preview.rows[0]).toMatchObject({ line: 2, date: '2026-11-02', amountMinor: -420, description: 'CB BOULANGERIE FICTIVE' })

    // An edit: money out written as positive numbers turns the totals round; a currency is shown.
    const edited = { ...HAND_PROFILE, amount: { kind: 'signed', column: 'Valeur', expenses: 'positive' } }
    const turned = await core.json(await previewCall(core, file, encoded({ profile: edited, currency: 'EUR' })), 200, CsvPreviewResultSchema)
    expect(turned).toMatchObject({ status: 'preview', preview: { currency: 'EUR', readableRows: 3, inMinor: 75420, outMinor: -215000 } })

    // Nothing written: no run, no profile, no account, no transaction.
    expect((await core.get(ROUTES.imports, ImportRunPageSchema)).total).toBe(0)
    expect((await core.get(`${ROUTES.bankProfiles}?origin=user`, BankProfileListSchema)).items).toEqual([])
    expect((await core.get(ROUTES.accounts, AccountListSchema)).items).toEqual([])
    expect((await core.get(ROUTES.transactions, TransactionPageSchema)).total).toBe(0)
  })

  it('answers a profile the file cannot be read with as a failed preview, not an error', async () => {
    const core = await apiCore()
    const file = unknownCsv(rows)
    const missing = { ...HAND_PROFILE, columns: { date: 'Date', description: ['Texte'] } }
    const read = await core.json(await previewCall(core, file, encoded({ profile: missing })), 200, CsvPreviewResultSchema)
    expect(read).toMatchObject({ status: 'failed', error: { code: 'csv-header-not-found' } })
    const ofx = await core.json(await previewCall(core, sixMonthsOfx(), encoded({ profile: HAND_PROFILE })), 200, CsvPreviewResultSchema)
    expect(ofx).toMatchObject({ status: 'failed', error: { code: 'profile-not-applicable', detail: 'ofx' } })
    expect((await core.get(ROUTES.imports, ImportRunPageSchema)).total).toBe(0)
  })

  it('refuses an invalid profile, a missing or malformed header and an empty body', async () => {
    const core = await apiCore()
    const file = unknownCsv(rows)
    for (const header of [
      undefined,
      '',
      '%E0%A4%A',
      encoded({}),
      encoded({ profile: { ...HAND_PROFILE, dateFormat: 'nonsense' } }),
      encoded({ profile: { ...HAND_PROFILE, hasHeader: false } }),
      encoded({ profile: HAND_PROFILE, answers: {} }),
      encoded({ profile: HAND_PROFILE, currency: 'eur' }),
    ]) {
      expect(await errorCode(await previewCall(core, file, header), 400), String(header)).toBe('BAD_REQUEST')
    }
    expect(await errorCode(await previewCall(core, new Uint8Array(), encoded({ profile: HAND_PROFILE })), 400)).toBe('BAD_REQUEST')
  })

  it('takes a body as large as an upload', async () => {
    const core = await apiCore()
    const big = unknownCsv(Array.from({ length: 4000 }, (_, i) => ({ date: '2026-11-02', label: `CB COMMERCE FICTIF ${i}`, amount: '-1,00' })))
    expect(big.length).toBeGreaterThan(64 * 1024)
    const read = await core.json(await previewCall(core, big, encoded({ profile: HAND_PROFILE })), 200, CsvPreviewResultSchema)
    expect(read).toMatchObject({ status: 'preview', preview: { readableRows: 4000, outMinor: -400000 } })
    expect(read.status === 'preview' && read.preview.rows.length).toBe(10)
  })
})

describe('bank profiles', () => {
  it('lists shipped profiles, gets one by its slash id, and protects it from deletion', async () => {
    const core = await apiCore()
    const list = await core.get(ROUTES.bankProfiles, BankProfileListSchema)
    expect(list.items.length).toBeGreaterThanOrEqual(4)
    const shipped = list.items.find((p) => p.origin === 'shipped')!
    expect(await core.get(path(ROUTES.bankProfile, shipped.id), BankProfileSchema)).toMatchObject({ id: shipped.id })
    expect(await errorCode(await core.call('DELETE', path(ROUTES.bankProfile, shipped.id)), 409)).toBe('CONFLICT')
    expect(await errorCode(await core.call('GET', path(ROUTES.bankProfile, 'zz/unknown-bank')), 404)).toBe('NOT_FOUND')
    expect(await errorCode(await core.call('GET', path(ROUTES.bankProfile, randomUUID())), 404)).toBe('NOT_FOUND')
    expect(await errorCode(await core.call('GET', `${ROUTES.bankProfiles}?origin=other`), 400)).toBe('BAD_REQUEST')
  })

  it('deletes a user profile', async () => {
    const core = await apiCore()
    const file = unknownCsv([{ date: '2026-11-02', label: 'CB BOULANGERIE FICTIVE', amount: '-4,20' }])
    const first = (await core.json(await core.upload(file), 200, ImportResultSchema)) as Extract<ImportResult, { status: 'needs-profile' }>
    await imported(core, file, { answers: { profile: { profile: first.inference.profile }, currency: 'EUR' } })
    const [mine] = (await core.get(`${ROUTES.bankProfiles}?origin=user`, BankProfileListSchema)).items
    const res = await core.call('DELETE', path(ROUTES.bankProfile, mine!.id))
    expect(res.status).toBe(204)
    expect((await core.get(`${ROUTES.bankProfiles}?origin=user`, BankProfileListSchema)).items).toEqual([])
    const [account] = (await core.get(ROUTES.accounts, AccountListSchema)).items
    expect(account!.bankProfileId).toBeNull()
  })
})

describe('transactions', () => {
  it('filters, pages and totals per currency', async () => {
    const core = await apiCore()
    const eur = await imported(core, sixMonthsOfx())
    await imported(core, sixMonthsOfx({ acctId: '99999999', currency: 'CAD' }))
    const all = await core.get(ROUTES.transactions, TransactionPageSchema)
    expect(all.total).toBe(60)
    expect(all.totals.map((t) => t.currency)).toEqual(['CAD', 'EUR'])
    expect(all.totals[1]).toEqual({ currency: 'EUR', count: 30, inMinor: 6 * 215000, outMinor: -6 * (75000 + 999 + 6430 + 4110) })

    const eurId = eur.accounts[0]!.accountId
    const page = await core.get(`${ROUTES.transactions}?accountId=${eurId}&limit=5&offset=5`, TransactionPageSchema)
    expect(page).toMatchObject({ total: 30, limit: 5, offset: 5 })
    expect(page.items).toHaveLength(5)
    expect(page.totals).toHaveLength(1)

    const search = await core.get(`${ROUTES.transactions}?accountId=${eurId}&q=supermarche`, TransactionPageSchema)
    expect(search.total).toBe(12)
    const range = await core.get(`${ROUTES.transactions}?accountId=${eurId}&minAmount=-7000&maxAmount=-1000&from=2026-11-01&to=2026-11-30`, TransactionPageSchema)
    expect(range.items.map((t) => t.amountMinor).sort()).toEqual([-4110, -6430])
    // LIKE wildcards in the user's words are literal.
    expect((await core.get(`${ROUTES.transactions}?q=%25`, TransactionPageSchema)).total).toBe(0)
  })

  it.each([
    ['an unknown parameter', '?colour=red'],
    ['a parameter given twice', '?limit=1&limit=2'],
    ['a bad date', '?from=2026-13-01'],
    ['a limit over the maximum', '?limit=100000'],
    ['a decimal amount', '?minAmount=1.5'],
    ['a bad category', '?category=food'],
  ])('refuses a list query with %s', async (_label, query) => {
    const core = await apiCore()
    expect(await errorCode(await core.call('GET', ROUTES.transactions + query), 400)).toBe('BAD_REQUEST')
  })

  it("sets one transaction's category as the user's choice", async () => {
    const core = await apiCore()
    await imported(core, sixMonthsOfx())
    const [t] = (await core.get(`${ROUTES.transactions}?q=streaming&limit=1`, TransactionPageSchema)).items
    const updated = await core.send('PATCH', path(ROUTES.transaction, t!.id), { category: 'shopping' }, TransactionSchema)
    expect(updated).toMatchObject({ id: t!.id, category: 'shopping', categoryByUser: true })
    expect(await errorCode(await core.call('PATCH', path(ROUTES.transaction, t!.id), { category: 'food' }), 400)).toBe('BAD_REQUEST')
    expect(await errorCode(await core.call('PATCH', path(ROUTES.transaction, t!.id), { category: 'shopping', note: 'x' }), 400)).toBe('BAD_REQUEST')
  })
})

describe('merchants', () => {
  it('lists with counts and totals, renames, notes, categorises, merges and detaches', async () => {
    const core = await apiCore()
    await imported(core, sixMonthsOfx())
    const page = await core.get(ROUTES.merchants, MerchantPageSchema)
    expect(page.total).toBeGreaterThanOrEqual(4)
    const grocer = page.items.find((m) => m.key.includes('supermarche'))!
    expect(grocer.transactionCount).toBe(12)
    expect(grocer.totals).toEqual([{ currency: 'EUR', count: 12, totalMinor: -6 * (6430 + 4110) }])

    const renamed = await core.send('PATCH', path(ROUTES.merchant, grocer.id), { name: 'Mon supermarché', notes: 'le plus proche' }, MerchantSummarySchema)
    expect(renamed).toMatchObject({ name: 'Mon supermarché', notes: 'le plus proche' })
    const categorised = await core.send('PATCH', path(ROUTES.merchant, grocer.id), { category: 'dining' }, MerchantSummarySchema)
    expect(categorised).toMatchObject({ category: 'dining', categorySource: 'user' })
    expect((await core.get(`${ROUTES.transactions}?merchantId=${grocer.id}&category=dining`, TransactionPageSchema)).total).toBe(12)
    const cleared = await core.send('PATCH', path(ROUTES.merchant, grocer.id), { category: null }, MerchantSummarySchema)
    expect(cleared.categorySource).toBe('rule')

    const streaming = page.items.find((m) => m.key.includes('streaming'))!
    expect(await errorCode(await core.call('POST', path(ROUTES.merchantMerge, grocer.id), { mergedId: grocer.id }), 400)).toBe('BAD_REQUEST')
    expect(await errorCode(await core.call('POST', path(ROUTES.merchantMerge, grocer.id), { mergedId: randomUUID() }), 404)).toBe('NOT_FOUND')
    const merged = await core.send('POST', path(ROUTES.merchantMerge, grocer.id), { mergedId: streaming.id }, MerchantSummarySchema)
    expect(merged.aliases).toContain(streaming.key)
    expect(merged.transactionCount).toBe(18)
    expect(await errorCode(await core.call('GET', path(ROUTES.merchant, streaming.id)), 404)).toBe('NOT_FOUND')

    const detached = await core.send('POST', path(ROUTES.merchantDetach, grocer.id), { key: streaming.key }, MerchantDetachedSchema)
    expect(detached.merchant.transactionCount).toBe(12)
    expect(detached.detached).toMatchObject({ key: streaming.key, transactionCount: 6 })
    expect(await errorCode(await core.call('POST', path(ROUTES.merchantDetach, grocer.id), { key: 'not-an-alias' }), 404)).toBe('NOT_FOUND')

    expect(await errorCode(await core.call('PATCH', path(ROUTES.merchant, grocer.id), {}), 400)).toBe('BAD_REQUEST')
    expect(await errorCode(await core.call('PATCH', path(ROUTES.merchant, grocer.id), { category: 'food' }), 400)).toBe('BAD_REQUEST')
    expect((await core.get(`${ROUTES.merchants}?q=streaming`, MerchantPageSchema)).total).toBe(1)
    expect(await errorCode(await core.call('GET', `${ROUTES.merchants}?uncategorised=maybe`), 400)).toBe('BAD_REQUEST')
  })
})

describe('recurring and alerts', () => {
  it('lists series per account and ignores and un-ignores one', async () => {
    const core = await apiCore()
    const result = await imported(core, sixMonthsOfx())
    const accountId = result.accounts[0]!.accountId
    const series = await core.get(`${ROUTES.recurring}?accountId=${accountId}`, RecurringListSchema)
    expect(series.items.length).toBeGreaterThanOrEqual(3)
    const rent = series.items.find((s) => s.usualAmountMinor === -75000)!
    const ignored = await core.send('PATCH', path(ROUTES.recurringSeries, rent.id), { ignored: true }, RecurringSchema)
    expect(ignored.state).toBe('ignored')
    expect((await core.get(`${ROUTES.recurring}?state=ignored`, RecurringListSchema)).items.map((s) => s.id)).toEqual([rent.id])
    const back = await core.send('PATCH', path(ROUTES.recurringSeries, rent.id), { ignored: false }, RecurringSchema)
    expect(back.state).toBe('active')
    expect(await errorCode(await core.call('GET', `${ROUTES.recurring}?state=gone`), 400)).toBe('BAD_REQUEST')
    expect(await errorCode(await core.call('PATCH', path(ROUTES.recurringSeries, rent.id), { ignored: 'yes' }), 400)).toBe('BAD_REQUEST')
  })

  it('lists alerts with filters, dismisses and reopens, and refuses to touch a resolved one', async () => {
    const core = await apiCore()
    await imported(core, sixMonthsOfx({ subscription: '-12.99' }))
    const open = await core.get(`${ROUTES.alerts}?status=open&kind=price-change`, AlertListSchema)
    expect(open.items).toHaveLength(1)
    const alert = open.items[0]!
    expect(await core.send('PATCH', path(ROUTES.alert, alert.id), { status: 'dismissed' }, AlertSchema)).toMatchObject({ status: 'dismissed' })
    expect((await core.get(`${ROUTES.alerts}?status=open,dismissed`, AlertListSchema)).items).toHaveLength(1)
    expect((await core.get(`${ROUTES.alerts}?status=open`, AlertListSchema)).items).toHaveLength(0)
    expect(await core.send('PATCH', path(ROUTES.alert, alert.id), { status: 'open' }, AlertSchema)).toMatchObject({ status: 'open' })
    expect(await errorCode(await core.call('PATCH', path(ROUTES.alert, alert.id), { status: 'resolved' }), 400)).toBe('BAD_REQUEST')
    expect(await errorCode(await core.call('GET', `${ROUTES.alerts}?kind=fire`), 400)).toBe('BAD_REQUEST')

    // A safety buffer above the balance opens a low-balance alert; lowering it resolves it.
    await core.call('PATCH', ROUTES.settings, { safetyBufferMinor: 10_000_000 })
    const low = (await core.get(`${ROUTES.alerts}?kind=low-balance`, AlertListSchema)).items
    expect(low.map((a) => a.status)).toEqual(['open'])
    await core.call('PATCH', ROUTES.settings, { safetyBufferMinor: 0 })
    const resolved = await core.get(`${ROUTES.alerts}?kind=low-balance&status=resolved`, AlertListSchema)
    expect(resolved.items).toHaveLength(1)
    expect(await errorCode(await core.call('PATCH', path(ROUTES.alert, resolved.items[0]!.id), { status: 'dismissed' }), 409)).toBe('CONFLICT')
  })
})

describe('forecast and estimate', () => {
  it('serve the analysis with its notes', async () => {
    const core = await apiCore()
    const result = await imported(core, sixMonthsOfx())
    const id = result.accounts[0]!.accountId
    const forecast = await core.get(path(ROUTES.accountForecast, id), ForecastResponseSchema)
    expect(forecast).toMatchObject({ accountId: id, today: '2026-12-10' })
    expect(forecast.forecast?.points.length).toBeGreaterThan(0)
    const estimate = await core.get(path(ROUTES.accountEstimate, id), EstimateResponseSchema)
    expect(estimate.estimate.incomeMinor).toBe(215000)
    expect(await errorCode(await core.call('GET', path(ROUTES.accountEstimate, randomUUID())), 404)).toBe('NOT_FOUND')
  })
})

describe('watch routes with watching disabled', () => {
  it('report the watcher off and refuse an unknown waiting file', async () => {
    const core = await apiCore()
    expect(await core.get(ROUTES.watch, WatchStatusSchema)).toEqual({ state: 'off', folders: [], waiting: [] })
    expect(await core.send('POST', ROUTES.watchRetry, undefined, WatchStatusSchema)).toMatchObject({ state: 'off' })
    expect(await errorCode(await core.call('POST', path(ROUTES.watchWaitingImport, randomUUID()), {}), 404)).toBe('NOT_FOUND')
    expect(await errorCode(await core.call('POST', path(ROUTES.watchWaitingImport, randomUUID()), { currency: 'eur' }), 400)).toBe('BAD_REQUEST')
    expect(await errorCode(await core.call('POST', path(ROUTES.watchWaitingPreview, randomUUID()), { profile: HAND_PROFILE }), 404)).toBe('NOT_FOUND')
    expect(await errorCode(await core.call('POST', path(ROUTES.watchWaitingPreview, randomUUID()), { profile: { ...HAND_PROFILE, version: 2 } }), 400)).toBe('BAD_REQUEST')
    expect(await errorCode(await core.call('POST', path(ROUTES.watchWaitingPreview, 'not-a-uuid'), { profile: HAND_PROFILE }), 400)).toBe('BAD_REQUEST')
  })
})

describe('import settings', () => {
  it('refuse each kind of folder with its own code, and a message that names the field, not the path', async () => {
    const dataDir = tempDir()
    const core = await apiCore({ dataDir })
    const base = tempDir()
    const dir = (...parts: string[]) => {
      const p = join(base, ...parts)
      mkdirSync(p, { recursive: true })
      return p
    }
    const file = join(base, 'statement.ofx')
    writeFileSync(file, 'not a folder')
    const seen = new Set<string>()
    const refused = async (patch: Record<string, unknown>, code: (typeof FOLDER_ERROR_CODES)[number], field: string) => {
      const res = await core.call('PATCH', ROUTES.importSettings, patch)
      const text = await res.text()
      expect(res.status, `${code}: ${text}`).toBe(400)
      const { error } = ErrorSchema.parse(JSON.parse(text))
      expect(error.code, JSON.stringify(patch)).toBe(code)
      expect(error.message.startsWith(`${field}: `), error.message).toBe(true)
      expect(error.message).not.toContain(base)
      seen.add(code)
    }

    await refused({ folder: 'Documents/Aide' }, 'FOLDER_NOT_ABSOLUTE', 'folder')
    await refused({ folder: parse(base).root }, 'FOLDER_IS_ROOT', 'folder')
    await refused({ folder: homedir() }, 'FOLDER_IS_HOME', 'folder')
    await refused({ folder: join(dataDir, 'inside') }, 'FOLDER_IS_DATA', 'folder')
    await refused({ folder: dir('same'), extraFolder: dir('same') }, 'FOLDER_SAME', 'folder')
    await refused({ folder: file }, 'FOLDER_NOT_A_FOLDER', 'folder')
    await refused({ folder: join(file, 'below') }, 'FOLDER_CANNOT_CREATE', 'folder')
    await refused({ extraFolder: join(base, 'never-made') }, 'FOLDER_MISSING', 'extraFolder')

    const importFolder = dir('Import')
    await core.send('PATCH', ROUTES.importSettings, { folder: importFolder }, ImportSettingsSchema)
    await refused({ extraFolder: dir('Import', 'sub') }, 'FOLDER_INSIDE_IMPORT', 'extraFolder')
    await core.send('PATCH', ROUTES.importSettings, { extraFolder: dir('outer', 'extra') }, ImportSettingsSchema)
    await refused({ folder: join(base, 'outer') }, 'FOLDER_CONTAINS_EXTRA', 'folder')

    expect([...seen].sort()).toEqual([...FOLDER_ERROR_CODES].sort())
    // A body that does not match the contract is still a plain BAD_REQUEST.
    expect(await errorCode(await core.call('PATCH', ROUTES.importSettings, { folder: 42 }), 400)).toBe('BAD_REQUEST')
  })
})
