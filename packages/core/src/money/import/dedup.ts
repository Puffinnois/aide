// Deduplication (spec §7.4): which rows of a statement are already stored, which conflict with a
// stored row, and which are new. Pure: the importer loads the candidates and writes the result.
//
// The matching runs in four passes; each one only sees the rows the passes before it left over,
// and every stored row is matched at most once, so N rows of a file never match more than N
// stored rows.
//
// 1. Bank id. A row's bank id is its identity when it appears once in the statement and is not
//    stored on several rows of the account (some banks give every row the same id). A stored row
//    with that id, written from the same id scheme, is the same transaction: known when date and
//    amount agree; a conflict when one of date, amount or wording still agrees, reported and the
//    stored row left alone. When all three differ the bank reused the id for another transaction
//    (seen in real Banque Populaire exports): the row goes on as if it had no id.
// 2. Same content: same date, amount and folded description. Counting per content key is the
//    spec's occurrence index: two identical rows in the file match at most two identical stored
//    rows, and an overlapping export that holds only part of a day matches only what it holds.
//    Two different bank ids of the same scheme are two transactions, except on a provisional
//    row (below).
// 3. Same day, other wording: same date and amount, where the stored row came from another
//    format or CSV profile, which words the same transaction differently (an OFX NAME/MEMO
//    against a CSV label), or where either row is provisional. The most similar description
//    wins a tie.
// 4. Near date, other wording: as 3, up to NEAR_DAYS apart (a booking date in one export and a
//    value or operation date in the other), and only when the descriptions share a word.
// Passes 3 and 4 only consider stored rows dated inside the statement's own date range: a stored
// row outside it is not expected in this file, and pairing with it would lose a genuine row.
//
// Provisional: a row dated on or after the balance date of the file it came from, i.e. on the
// day the file was exported. Banks give such rows temporary ids (and sometimes a temporary
// wording or date) and replace them once booked: real Banque Populaire exports give the last
// day's rows other FITIDs than the next export gives the same rows.
import { createHash } from 'node:crypto'
import { addDays, diffDays, type ImportFormat } from '@aide/shared'
import { foldDescription } from '../merchants/normalise.js'

/** How far apart two exports can date the same transaction (booking against value date). */
export const NEAR_DAYS = 3

export interface IncomingRow {
  date: string
  amountMinor: number
  /** Raw, as the bank wrote it. */
  description: string
  externalId?: string
  /** Dated on or after the file's balance date: its id may be temporary. */
  provisional?: boolean
}

export interface ExistingRow {
  id: string
  date: string
  amountMinor: number
  description: string
  externalId: string | null
  fingerprint: string
  /** idNamespace() of the run that wrote it; null for a manual row or an unknown run. */
  namespace: string | null
  /** Dated on or after the balance date of the file that brought it. */
  provisional?: boolean
}

export interface DedupOptions {
  /** idNamespace() of the file being imported. */
  namespace: string
  /** Bank ids stored on more than one row of the account: not identities. */
  repeatedExternalIds?: ReadonlySet<string>
  /** Overrides NEAR_DAYS; 0 turns pass 4 off. */
  nearDays?: number
}

export type MatchKind = 'external-id' | 'content' | 'same-day' | 'near-date'

/** `idReused`: the row's bank id is stored on another transaction (see pass 1). */
export type RowDecision =
  | { kind: 'new'; fingerprint: string; idReused?: true }
  | { kind: 'known'; transactionId: string; by: MatchKind; idReused?: true }
  | { kind: 'conflict'; transactionId: string; externalId: string; existing: { date: string; amountMinor: number } }

/**
 * Where a row's bank id and wording come from. OFX and QFX share FITIDs and wording; a CSV
 * file's ids and labels depend on the profile that read it. Null when unknown.
 */
export function idNamespace(format: ImportFormat | null, bankProfileId: string | null): string | null {
  if (format === null) return null
  if (format === 'ofx' || format === 'qfx') return 'ofx'
  if (format === 'csv') return `csv:${bankProfileId ?? ''}`
  return format
}

/**
 * The stored fingerprint: date, amount, folded description and the occurrence index among
 * identical rows of that day in the account, hashed. It is the row's unique identity in the
 * account (the database enforces it). Matching does not compare fingerprints: it recomputes the
 * content key from the stored description, so a future change to foldDescription cannot make
 * old rows look new.
 */
export function fingerprintOf(date: string, amountMinor: number, folded: string, occurrence: number): string {
  const digest = createHash('sha256').update(`${date}\u001f${amountMinor}\u001f${folded}\u001f${occurrence}`).digest('hex')
  return `v1:${digest}`
}

// Words that say how money moved, not who to: they would make every card payment look alike.
const STOP_WORDS = new Set([
  'achat', 'and', 'avec', 'card', 'carte', 'cheque', 'check', 'credit', 'date', 'debit', 'des', 'deposit', 'echeance',
  'for', 'from', 'interac', 'les', 'paiement', 'par', 'payment', 'pos', 'pour', 'preauth', 'prelevement', 'prlv',
  'purchase', 'recu', 'ref', 'retrait', 'sepa', 'sur', 'the', 'transfer', 'vir', 'virement', 'withdrawal',
])

function words(folded: string): Set<string> {
  const out = new Set<string>()
  for (const w of folded.split(' ')) {
    if (w.length >= 3 && !/[0-9]/.test(w) && !STOP_WORDS.has(w)) out.add(w)
  }
  return out
}

function shared(a: Set<string>, b: Set<string>): number {
  let n = 0
  for (const w of a) if (b.has(w)) n++
  return n
}

interface Pair {
  row: number
  existing: number
  distance: number
  similarity: number
}

/** One decision per incoming row, in order. */
export function deduplicate(rows: readonly IncomingRow[], existingRows: readonly ExistingRow[], options: DedupOptions): RowDecision[] {
  const ns = options.namespace
  const repeated = options.repeatedExternalIds ?? new Set<string>()
  const nearDays = options.nearDays ?? NEAR_DAYS
  const decisions: (RowDecision | undefined)[] = new Array<RowDecision | undefined>(rows.length).fill(undefined)
  const consumed = new Set<string>()

  const folds = new Map<string, string>()
  const fold = (description: string): string => {
    let f = folds.get(description)
    if (f === undefined) {
      f = foldDescription(description)
      folds.set(description, f)
    }
    return f
  }

  // The importer passes rows from two queries; a row found by both counts once.
  const existing: ExistingRow[] = []
  const seen = new Set<string>()
  for (const e of existingRows) {
    if (seen.has(e.id)) continue
    seen.add(e.id)
    existing.push(e)
  }

  const idCount = new Map<string, number>()
  for (const r of rows) if (r.externalId !== undefined) idCount.set(r.externalId, (idCount.get(r.externalId) ?? 0) + 1)
  const identity = rows.map((r) =>
    r.externalId !== undefined && idCount.get(r.externalId) === 1 && !repeated.has(r.externalId) ? r.externalId : undefined,
  )
  /** The stored row carries an identity in this file's id scheme. */
  const holdsId = (e: ExistingRow): boolean => e.externalId !== null && !repeated.has(e.externalId) && e.namespace === ns

  // Pass 1: bank id.
  const byId = new Map<string, ExistingRow>()
  for (const e of existing) if (holdsId(e) && !byId.has(e.externalId as string)) byId.set(e.externalId as string, e)
  const reused = new Set<number>()
  rows.forEach((r, i) => {
    const id = identity[i]
    const e = id === undefined ? undefined : byId.get(id)
    if (id === undefined || e === undefined) return
    const sameDate = e.date === r.date
    const sameAmount = e.amountMinor === r.amountMinor
    if (!sameDate && !sameAmount && fold(e.description) !== fold(r.description)) {
      identity[i] = undefined
      reused.add(i)
      return
    }
    consumed.add(e.id)
    decisions[i] =
      sameDate && sameAmount
        ? { kind: 'known', transactionId: e.id, by: 'external-id' }
        : { kind: 'conflict', transactionId: e.id, externalId: id, existing: { date: e.date, amountMinor: e.amountMinor } }
  })

  if (rows.length === 0) return []
  let from = rows[0]?.date as string
  let to = from
  for (const r of rows) {
    if (r.date < from) from = r.date
    if (r.date > to) to = r.date
  }
  const window = existing.filter((e) => e.date >= from && e.date <= to)

  // Pass 2: same content. Rows with a bank id go first: they can only take stored rows without
  // one in this scheme, whereas a row without an id can take either.
  const key = (date: string, amountMinor: number, description: string) => `${date}\u001f${amountMinor}\u001f${fold(description)}`
  const groups = new Map<string, ExistingRow[]>()
  for (const e of window) {
    if (consumed.has(e.id)) continue
    const k = key(e.date, e.amountMinor, e.description)
    const g = groups.get(k)
    if (g === undefined) groups.set(k, [e])
    else g.push(e)
  }
  const take = (group: ExistingRow[] | undefined, accept: (e: ExistingRow) => boolean): ExistingRow | undefined => {
    const e = group?.find((x) => !consumed.has(x.id) && accept(x))
    if (e !== undefined) consumed.add(e.id)
    return e
  }
  const pending = (): number[] => rows.flatMap((_, i) => (decisions[i] === undefined ? [i] : []))
  const order = pending().sort((a, b) => Number(identity[a] === undefined) - Number(identity[b] === undefined) || a - b)
  for (const i of order) {
    const r = rows[i] as IncomingRow
    const group = groups.get(key(r.date, r.amountMinor, r.description))
    const e =
      identity[i] !== undefined
        ? (take(group, (x) => !holdsId(x)) ?? take(group, (x) => r.provisional === true || x.provisional === true))
        : (take(group, holdsId) ?? take(group, () => true))
    if (e !== undefined) decisions[i] = { kind: 'known', transactionId: e.id, by: 'content' }
  }

  // Passes 3 and 4: the same transaction worded by another format or profile, or provisional.
  const anyProvisional = rows.some((r) => r.provisional === true)
  const foreign = window.filter((e) => !consumed.has(e.id) && (e.namespace !== ns || anyProvisional || e.provisional === true))
  if (foreign.length > 0) {
    const foreignWords = foreign.map((e) => words(fold(e.description)))
    // Indexed by amount and day, so a pass looks at one bucket per day it may reach.
    const byAmountDay = new Map<string, number[]>()
    foreign.forEach((e, j) => {
      const k = `${e.amountMinor}\u001f${e.date}`
      const list = byAmountDay.get(k)
      if (list === undefined) byAmountDay.set(k, [j])
      else list.push(j)
    })
    const nearby = (r: IncomingRow, maxDistance: number): number[] => {
      const out: number[] = []
      for (let d = -maxDistance; d <= maxDistance; d++) out.push(...(byAmountDay.get(`${r.amountMinor}\u001f${d === 0 ? r.date : addDays(r.date, d)}`) ?? []))
      return out
    }
    const assign = (maxDistance: number, minDistance: number, minSimilarity: number, by: MatchKind) => {
      const pairs: Pair[] = []
      for (const i of pending()) {
        const r = rows[i] as IncomingRow
        const rowWords = words(fold(r.description))
        for (const j of nearby(r, maxDistance)) {
          const e = foreign[j] as ExistingRow
          if (consumed.has(e.id)) continue
          if (e.namespace === ns && r.provisional !== true && e.provisional !== true) continue
          const distance = Math.abs(diffDays(r.date, e.date))
          if (distance < minDistance || distance > maxDistance) continue
          const similarity = shared(rowWords, foreignWords[j] as Set<string>)
          if (similarity < minSimilarity) continue
          pairs.push({ row: i, existing: j, distance, similarity })
        }
      }
      pairs.sort((a, b) => a.distance - b.distance || b.similarity - a.similarity || a.row - b.row || a.existing - b.existing)
      for (const p of pairs) {
        const e = foreign[p.existing] as ExistingRow
        if (decisions[p.row] !== undefined || consumed.has(e.id)) continue
        consumed.add(e.id)
        decisions[p.row] = { kind: 'known', transactionId: e.id, by }
      }
    }
    assign(0, 0, 0, 'same-day')
    if (nearDays > 0) assign(nearDays, 1, 1, 'near-date')
  }

  // New rows: the first occurrence index whose fingerprint is free on that day. Every stored row
  // of the statement's dates is in `window`, so a free fingerprint cannot collide on insert.
  const taken = new Set(existing.map((e) => e.fingerprint))
  return rows.map((r, i): RowDecision => {
    const d = decisions[i]
    if (d !== undefined) return d.kind === 'known' && reused.has(i) ? { ...d, idReused: true } : d
    const folded = fold(r.description)
    let n = 0
    let fp = fingerprintOf(r.date, r.amountMinor, folded, n)
    while (taken.has(fp)) fp = fingerprintOf(r.date, r.amountMinor, folded, ++n)
    taken.add(fp)
    return reused.has(i) ? { kind: 'new', fingerprint: fp, idReused: true } : { kind: 'new', fingerprint: fp }
  })
}
