import { describe, expect, it } from 'vitest'
import { deduplicate, fingerprintOf, idNamespace, type ExistingRow, type IncomingRow, type RowDecision } from '../../../src/money/import/index.js'
import { foldDescription } from '../../../src/money/merchants/index.js'

let next = 0
function stored(row: IncomingRow, namespace: string | null, occurrence = 0): ExistingRow {
  return {
    id: `e${next++}`,
    date: row.date,
    amountMinor: row.amountMinor,
    description: row.description,
    externalId: row.externalId ?? null,
    fingerprint: fingerprintOf(row.date, row.amountMinor, foldDescription(row.description), occurrence),
    namespace,
  }
}

const kinds = (ds: RowDecision[]) => ds.map((d) => (d.kind === 'known' ? `known:${d.by}` : d.kind))

describe('idNamespace', () => {
  it('puts OFX and QFX together and keeps each CSV profile apart', () => {
    expect(idNamespace('qfx', null)).toBe('ofx')
    expect(idNamespace('ofx', 'x')).toBe('ofx')
    expect(idNamespace('csv', 'fr/a')).toBe('csv:fr/a')
    expect(idNamespace('camt053', null)).toBe('camt053')
    expect(idNamespace(null, null)).toBeNull()
  })
})

describe('deduplicate', () => {
  const coffee: IncomingRow = { date: '2026-11-20', amountMinor: -210, description: 'CB Café de la Gare' }

  it('gives identical rows of a day distinct fingerprints, and folds case, accents and punctuation', () => {
    const ds = deduplicate([coffee, coffee], [], { namespace: 'csv:p' })
    expect(kinds(ds)).toEqual(['new', 'new'])
    const [a, b] = ds.map((d) => (d.kind === 'new' ? d.fingerprint : ''))
    expect(a).toBe(fingerprintOf('2026-11-20', -210, 'cb cafe de la gare', 0))
    expect(b).toBe(fingerprintOf('2026-11-20', -210, 'cb cafe de la gare', 1))
    const known = stored(coffee, 'csv:p')
    expect(kinds(deduplicate([{ ...coffee, description: 'CB CAFE DE LA GARE.' }], [known], { namespace: 'csv:p' }))).toEqual(['known:content'])
  })

  it('takes the next free occurrence index when a stored row already has the first', () => {
    const withId = { ...coffee, externalId: 'A' }
    const ds = deduplicate([{ ...coffee, externalId: 'B' }], [stored(withId, 'ofx')], { namespace: 'ofx' })
    expect(ds[0]).toEqual({ kind: 'new', fingerprint: fingerprintOf(coffee.date, coffee.amountMinor, foldDescription(coffee.description), 1) })
  })

  it('does not let an unknown bank id take the stored row of a known one, whatever the order in the file', () => {
    const a = stored({ ...coffee, externalId: 'A' }, 'ofx')
    // The file lists the new payment (C) before the known one (A).
    expect(kinds(deduplicate([{ ...coffee, externalId: 'C' }, { ...coffee, externalId: 'A' }], [a], { namespace: 'ofx' }))).toEqual(['new', 'known:external-id'])
  })

  it('treats an id repeated in the file, or stored on several rows, as no identity', () => {
    const rows = [{ ...coffee, externalId: 'X' }, { ...coffee, externalId: 'X' }]
    expect(kinds(deduplicate(rows, [], { namespace: 'ofx' }))).toEqual(['new', 'new'])
    const existing = [stored(rows[0] as IncomingRow, 'ofx', 0), stored(rows[1] as IncomingRow, 'ofx', 1)]
    expect(kinds(deduplicate(rows, existing, { namespace: 'ofx', repeatedExternalIds: new Set(['X']) }))).toEqual(['known:content', 'known:content'])
    // A one-row file with the repeated id is matched on content, not reported as a conflict.
    const other = { ...coffee, amountMinor: -999, externalId: 'X' }
    expect(kinds(deduplicate([other], existing, { namespace: 'ofx', repeatedExternalIds: new Set(['X']) }))).toEqual(['new'])
  })

  it('ignores ids of another format: a CAMT reference is no OFX FITID', () => {
    const e = stored({ ...coffee, externalId: 'R1', amountMinor: -500 }, 'camt053')
    expect(kinds(deduplicate([{ ...coffee, externalId: 'R1' }], [e], { namespace: 'ofx' }))).toEqual(['new'])
  })

  it('matches other wording on the same day and amount only across formats, most similar first', () => {
    const bakery = stored({ date: '2026-11-15', amountMinor: -420, description: 'CB BOULANGERIE FICTIVE', externalId: 'N1' }, 'ofx')
    const kiosk = stored({ date: '2026-11-15', amountMinor: -420, description: 'CB KIOSQUE PRESSE', externalId: 'N2' }, 'ofx')
    const rows = [
      { date: '2026-11-15', amountMinor: -420, description: 'CARTE X1234 14/11 KIOSQUE PRESSE' },
      { date: '2026-11-15', amountMinor: -420, description: 'CARTE X1234 14/11 BOULANGERIE' },
    ]
    const ds = deduplicate(rows, [bakery, kiosk], { namespace: 'csv:p' })
    expect(ds.map((d) => (d.kind === 'known' ? d.transactionId : d.kind))).toEqual([kiosk.id, bakery.id])
    // From the same format, other wording is another transaction.
    expect(kinds(deduplicate(rows, [{ ...bakery, namespace: 'csv:p', externalId: null }], { namespace: 'csv:p' }))).toEqual(['new', 'new'])
  })

  it('matches a row dated a few days apart in another format only when the descriptions share a word', () => {
    const e = stored({ date: '2026-11-05', amountMinor: -1250, description: 'CB CAFE DE LA GARE', externalId: 'N3' }, 'ofx')
    // The file covers the stored row's date (it starts on the 1st).
    const start = { date: '2026-11-01', amountMinor: -100, description: 'FRAIS' }
    const run = (row: IncomingRow, nearDays?: number) =>
      kinds(deduplicate([start, row], [e], { namespace: 'csv:p', ...(nearDays === undefined ? {} : { nearDays }) }))[1]
    expect(run({ date: '2026-11-06', amountMinor: -1250, description: 'CARTE 05/11 CAFE GARE' })).toBe('known:near-date')
    expect(run({ date: '2026-11-06', amountMinor: -1250, description: 'CARTE 05/11 LIBRAIRIE' })).toBe('new')
    expect(run({ date: '2026-11-09', amountMinor: -1250, description: 'CAFE GARE' })).toBe('new')
    expect(run({ date: '2026-11-06', amountMinor: -1250, description: 'CAFE GARE' }, 0)).toBe('new')
    // Once matched, the stored row is not matched again.
    expect(kinds(deduplicate([start, { date: '2026-11-06', amountMinor: -1250, description: 'CAFE GARE' }, { date: '2026-11-07', amountMinor: -1250, description: 'CAFE GARE' }], [e], { namespace: 'csv:p' }))).toEqual(['new', 'known:near-date', 'new'])
  })

  it('does not reach for a stored row outside the file\'s own dates', () => {
    // The stored row is dated before the file starts: the file is not expected to hold it.
    const e = stored({ date: '2026-11-27', amountMinor: -2000, description: 'AMAZON EXEMPLE', externalId: 'N9' }, 'ofx')
    expect(kinds(deduplicate([{ date: '2026-11-28', amountMinor: -2000, description: 'CARTE AMAZON EXEMPLE' }], [e], { namespace: 'csv:p' }))).toEqual(['new'])
  })

  it('reports a conflict for a known id with another date or amount', () => {
    const e = stored({ ...coffee, externalId: 'A' }, 'ofx')
    const [d] = deduplicate([{ ...coffee, amountMinor: -220, externalId: 'A' }], [e], { namespace: 'ofx' })
    expect(d).toEqual({ kind: 'conflict', transactionId: e.id, externalId: 'A', existing: { date: coffee.date, amountMinor: -210 } })
  })

  it('lets a row of the export day match a stored row with another id of the same scheme', () => {
    const final = stored({ ...coffee, externalId: 'F1' }, 'ofx')
    expect(kinds(deduplicate([{ ...coffee, externalId: 'TMP', provisional: true }], [final], { namespace: 'ofx' }))).toEqual(['known:content'])
    expect(kinds(deduplicate([{ ...coffee, externalId: 'F1b' }], [{ ...final, provisional: true }], { namespace: 'ofx' }))).toEqual(['known:content'])
    // Its wording may have changed too.
    expect(kinds(deduplicate([{ ...coffee, description: 'CB CAFE DE LA GARE 19/11', externalId: 'F2' }], [{ ...final, provisional: true }], { namespace: 'ofx' }))).toEqual(['known:same-day'])
    expect(kinds(deduplicate([{ ...coffee, externalId: 'F1b' }], [final], { namespace: 'ofx' }))).toEqual(['new'])
  })

  it('treats a known id whose date, amount and wording all differ as reused for another transaction', () => {
    const e = stored({ ...coffee, externalId: 'A' }, 'ofx')
    const [d] = deduplicate([{ date: '2026-11-27', amountMinor: -5500, description: 'CB GARAGE', externalId: 'A' }], [e], { namespace: 'ofx' })
    expect(d).toMatchObject({ kind: 'new', idReused: true })
    // One of the three still agreeing: a conflict.
    expect(deduplicate([{ ...coffee, date: '2026-11-27', amountMinor: -5500, externalId: 'A' }], [e], { namespace: 'ofx' })[0]?.kind).toBe('conflict')
  })

  it('counts a stored row found by two queries once', () => {
    const e = stored({ ...coffee, externalId: 'A' }, 'csv:other')
    expect(kinds(deduplicate([coffee, coffee], [e, e], { namespace: 'csv:p' }))).toEqual(['known:content', 'new'])
  })
})
