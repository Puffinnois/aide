// The import service (spec §7.1, §7.4): one statement file in, its transactions, balances and
// accounts stored, or the reason it cannot be yet. The watched folder and the upload route read
// the file and pass its bytes; nothing here touches the file system.
//
// Everything one file writes happens in one database transaction: the run, any new account,
// a confirmed profile, merchants, transactions and anchors. A failure part way rolls all of it
// back, then a `failed` run is written on its own so the history shows what happened.
//
// No short cut for a file already imported (same SHA-256): deduplication makes a repeat add
// nothing anyway, and skipping it would be wrong when the account it went to has since been
// deleted, or when the first run put a CSV into another account at the caller's request.
import { createHash, randomUUID } from 'node:crypto'
import {
  CsvProfileSchema,
  ImportResultSchema,
  MAX_REPORTED_CONFLICTS,
  TimestampSchema,
  type Account,
  type BankProfile,
  type CsvProfile,
  type ImportConflict,
  type ImportedAccount,
  type ImportFormat,
  type ImportNeed,
  type ImportResult,
  type ImportSource,
  type ImportWarning,
} from '@aide/shared'
import type { Db } from '../../db/open.js'
import { MerchantResolver } from '../merchants/resolve.js'
import { BUILTIN_RULES } from '../merchants/rules.js'
import type { MerchantRule } from '../merchants/types.js'
import { MAX_STATEMENT_BYTES, type DateOrder } from '../parsers/common.js'
import { parseCsv, previewCsv } from '../parsers/csv.js'
import { detectFormat } from '../parsers/detect.js'
import { parseStatementFile } from '../parsers/index.js'
import { readCsvStatement } from '../profiles/match.js'
import { createMoneyStores, type MoneyStores } from '../stores/index.js'
import type { NewImportRun } from '../stores/import-runs.js'
import type { ParsedStatement, ParseError, ParseResult } from '../types.js'
import { resolveAccount, type AccountContext, type AccountDecision, type ContentEvidence, type NewAccountRequest } from './accounts.js'
import { deduplicate, idNamespace, type ExistingRow, type IncomingRow } from './dedup.js'

/** Warnings kept on one run, all statements together. CSV parsing already caps its own at 500. */
export const MAX_RUN_WARNINGS = 500

export interface ImportOptions {
  source: ImportSource
  /** UTC ISO timestamp of the import: the run's times and every row's created_at. */
  now: string
  /** Kept on the run for the history; never opened. */
  filename?: string
  /**
   * The account the file goes to. Applies to every statement without an account number and,
   * when the file holds one statement, to that statement: a number naming another account is
   * refused, and an account without a number yet takes the file's. In a file of several
   * statements, a numbered statement that was asked about takes it when it has no number yet.
   */
  accountId?: string
  /**
   * A new account, instead of `accountId`: for a statement without an account number, or for a
   * numbered one that was asked about (it matched none of the accounts without a number). The
   * new account keeps the number, so later files of it are matched without asking.
   */
  newAccount?: NewAccountRequest
  /** ISO 4217 for a file that names none. Defaults to the caller's account's currency. */
  currency?: string
  /** QIF only, when its dates read both ways. */
  dateOrder?: DateOrder
  /**
   * CSV: read with this saved or shipped profile (one of a needs-profile result's suggestions).
   * When the file's header differs from the profile's, a user copy under the file's header is
   * saved and bound, as with `profile`, so the next export of that layout needs no choice.
   */
  profileId?: string
  /**
   * CSV: the profile the user confirmed (a needs-profile result's proposal, possibly edited). It
   * is saved as a user profile and bound to the accounts the file goes to, in the same
   * transaction as the import.
   */
  profile?: { profile: CsvProfile; name?: string; institution?: string; country?: string }
  /** Overrides MAX_STATEMENT_BYTES. */
  maxBytes?: number
}

export interface ImporterDeps {
  /** For tests that inject a failing store. Must be over the same database. */
  stores?: MoneyStores
  rules?: readonly MerchantRule[]
}

/** Thrown inside the import transaction to roll it back and fail the run with a code. */
class Refusal extends Error {
  constructor(
    readonly code: string,
    readonly detail?: string,
  ) {
    super(code)
  }
}

interface ReadStatements {
  statements: ParsedStatement[]
  format: ImportFormat
  /** The CSV profile that read the file. */
  profile?: { id: string; name: string; institution: string | null }
  /** A confirmed profile to save with the import. */
  save?: { id: string; name: string; institution: string | null; country: string | null; headerSignature: string | null; profile: CsvProfile }
  /** Statements left out because they hold nothing (see `run`). */
  emptySkipped?: number
}

type Early = { result: ImportResult }

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

function stem(filename: string | undefined): string | undefined {
  if (filename === undefined) return undefined
  const base = filename.split(/[\\/]/).pop() ?? ''
  const s = base.replace(/\.[^.]*$/, '').trim()
  return s === '' ? undefined : s
}

function capWarnings(warnings: ImportWarning[]): ImportWarning[] {
  if (warnings.length <= MAX_RUN_WARNINGS) return warnings
  return [...warnings.slice(0, MAX_RUN_WARNINGS), { code: 'warnings-truncated', detail: `${warnings.length - MAX_RUN_WARNINGS} more` }]
}

export class StatementImporter {
  private readonly stores: MoneyStores
  private readonly rules: readonly MerchantRule[]

  constructor(
    private readonly db: Db,
    deps: ImporterDeps = {},
  ) {
    this.stores = deps.stores ?? createMoneyStores(db)
    this.rules = deps.rules ?? BUILTIN_RULES
  }

  /**
   * Imports one statement file. Never throws on anything the file contains; throws only on a
   * caller's bug (an invalid `now`) or when the database itself fails.
   */
  import(bytes: Uint8Array, options: ImportOptions): ImportResult {
    if (!TimestampSchema.safeParse(options.now).success) throw new TypeError('ImportOptions.now must be a UTC ISO timestamp')
    const run: NewImportRun = { source: options.source, filename: options.filename ?? null, fileHash: sha256(bytes) }
    const result = this.run(bytes, options, run)
    return ImportResultSchema.parse(result)
  }

  private run(bytes: Uint8Array, options: ImportOptions, runInput: NewImportRun): ImportResult {
    const { now } = options
    const fail = (error: ParseError, format: ImportFormat | null = null, bankProfileId: string | null = null): ImportResult => {
      const run = this.stores.importRuns.record({ ...runInput, format, bankProfileId }, { status: 'failed', error, format, bankProfileId }, now, now)
      return { status: 'failed', run, error }
    }

    let target: Account | undefined
    if (options.accountId !== undefined) {
      target = this.stores.accounts.get(options.accountId)
      if (target === undefined) return fail({ code: 'account-not-found' })
    }
    if (options.profile !== undefined && options.profileId !== undefined) return fail({ code: 'options-conflict', detail: 'profile and profileId' })
    const maxBytes = options.maxBytes ?? MAX_STATEMENT_BYTES
    if (bytes.length > maxBytes) return fail({ code: 'file-too-large', detail: `${bytes.length} bytes, limit ${maxBytes}` })

    const read = this.read(bytes, options, target, runInput, fail)
    if ('result' in read) return read.result
    // A statement with no account number, no row and no balance says nothing about any account.
    // It used to create an empty account (none of that currency existing yet), and the identical
    // file re-imported then asked which account, since the first run wrote no row to remember it
    // by. It is left out instead: the run succeeds with nothing to write, and so does a repeat.
    const kept = read.statements.filter((s) => s.transactions.length > 0 || s.balances.length > 0 || (s.account.externalId ?? '').trim() !== '')
    if (kept.length < read.statements.length) {
      read.emptySkipped = read.statements.length - kept.length
      read.statements = kept
    }
    const accounts = this.stores.accounts.list()
    const ctx: AccountContext = { accounts, single: read.statements.length === 1 }
    if (target !== undefined) ctx.target = target
    if (options.newAccount !== undefined) ctx.newAccount = options.newAccount
    if (read.profile !== undefined) ctx.profile = read.profile
    const fallbackName = stem(options.filename)
    if (fallbackName !== undefined) ctx.fallbackName = fallbackName
    ctx.evidence = (statement, account) => this.evidence(statement, account, idNamespace(read.format, read.profile?.id ?? null) as string)

    let decisions = read.statements.map((s) => resolveAccount(s, ctx))
    if (decisions.some((d) => d.kind === 'ask')) decisions = this.sameFile(decisions, runInput.fileHash as string, accounts)
    const refused = decisions.find((d) => d.kind === 'refuse')
    const bankProfileId = read.profile?.id ?? null
    if (refused?.kind === 'refuse') return fail({ code: refused.code, detail: refused.detail }, read.format, read.save ? null : bankProfileId)
    const callerUses = decisions.filter(
      (d) => (d.kind === 'existing' && d.how === 'caller') || (d.kind === 'learn' && d.evidence === undefined && d.account.id === target?.id),
    ).length
    if (callerUses > 1) return fail({ code: 'accounts-ambiguous', detail: 'several statements without an account number' }, read.format)
    const asks = decisions.flatMap((d) => (d.kind === 'ask' ? d.candidates : []))
    if (decisions.some((d) => d.kind === 'ask')) {
      return { status: 'needs-input', needs: ['account'], format: read.format, accountCandidates: [...new Set(asks)], dates: dateSpan(read.statements), bankProfileId }
    }

    try {
      return this.db.transaction(() => this.write(read, decisions, options, runInput))()
    } catch (e) {
      if (e instanceof Refusal) return fail({ code: e.code, ...(e.detail === undefined ? {} : { detail: e.detail }) }, read.format)
      const detail = e instanceof Error ? e.message.slice(0, 200) : undefined
      return fail(detail === undefined ? { code: 'import-failed' } : { code: 'import-failed', detail }, read.format)
    }
  }

  /**
   * How many of the statement's rows dated within the account's stored range deduplication would
   * find stored there: the same matching an import runs, so other wording and dates a few days
   * apart count as they would. Two indexed reads per candidate account.
   */
  private evidence(statement: ParsedStatement, account: Account, namespace: string): ContentEvidence {
    const span = this.stores.transactions.span(account.id)
    if (span === undefined) return { overlap: 0, matched: 0 }
    const rows: IncomingRow[] = statement.transactions
      .filter((t) => t.date >= span.first && t.date <= span.last)
      .map((t) => (t.externalId === undefined ? { date: t.date, amountMinor: t.amountMinor, description: t.description } : { date: t.date, amountMinor: t.amountMinor, description: t.description, externalId: t.externalId }))
    if (rows.length === 0) return { overlap: 0, matched: 0 }
    let from = (rows[0] as IncomingRow).date
    let to = from
    for (const r of rows) {
      if (r.date < from) from = r.date
      if (r.date > to) to = r.date
    }
    const existing: ExistingRow[] = this.stores.transactions
      .dedupCandidates(account.id, from, to)
      .map((r) => ({ ...r, namespace: idNamespace(r.format, r.bankProfileId), provisional: r.provisional === 1 }))
    const matched = deduplicate(rows, existing, { namespace }).filter((d) => d.kind === 'known').length
    return { overlap: rows.length, matched }
  }

  /**
   * These exact bytes were imported before into one account that still exists: a question about
   * which account is answered by that. Dropping the same QIF file twice asks nothing the second time.
   */
  private sameFile(decisions: AccountDecision[], fileHash: string, accounts: readonly Account[]): AccountDecision[] {
    const previous = this.stores.importRuns.succeededByHash(fileHash).find((r) => r.accountIds.length === 1)
    const account = previous === undefined ? undefined : accounts.find((a) => a.id === previous.accountIds[0])
    if (account === undefined) return decisions
    return decisions.map((d) => (d.kind === 'ask' && d.candidates.includes(account.id) ? { kind: 'existing', account, how: 'same-file' } : d))
  }

  /** The file's statements, or the result that ends the import before anything is written. */
  private read(
    bytes: Uint8Array,
    options: ImportOptions,
    target: Account | undefined,
    runInput: NewImportRun,
    fail: (error: ParseError, format?: ImportFormat | null, bankProfileId?: string | null) => ImportResult,
  ): ReadStatements | Early {
    const currency = options.currency ?? target?.currency
    const maxBytes = options.maxBytes
    const base = { ...(maxBytes === undefined ? {} : { maxBytes }), ...(currency === undefined ? {} : { currency }) }
    const format = detectFormat(bytes)
    const needs = (list: ImportNeed[], f: ImportFormat | null, profileId: string | null = null): Early => ({
      result: { status: 'needs-input', needs: list, format: f, accountCandidates: [], dates: null, bankProfileId: profileId },
    })

    if (format !== 'csv') {
      if (options.profile !== undefined || options.profileId !== undefined) {
        if (format !== undefined) return { result: fail({ code: 'profile-not-applicable', detail: format }, format) }
      }
      const parsed = parseStatementFile(bytes, { ...base, ...(options.dateOrder === undefined ? {} : { dateOrder: options.dateOrder }) })
      if (parsed.ok) return { statements: parsed.statements, format: (parsed.statements[0] as ParsedStatement).format }
      const f = format ?? null
      if (parsed.error.code === 'currency-required') {
        // Ask everything at once: with a placeholder currency, does the file also need a date order?
        if (f === 'qif' && options.dateOrder === undefined) {
          const probe = parseStatementFile(bytes, { ...base, currency: 'XXX' })
          if (!probe.ok && probe.error.code === 'date-order-ambiguous') return needs(['currency', 'date-order'], f)
        }
        return needs(['currency'], f)
      }
      if (parsed.error.code === 'date-order-ambiguous') return needs(['date-order'], f)
      return { result: fail(parsed.error, f) }
    }

    // CSV: a confirmed profile, or the bound, chosen or matching one, or a proposal.
    if (options.profile !== undefined) {
      const checked = CsvProfileSchema.safeParse(options.profile.profile)
      if (!checked.success) return { result: fail({ code: 'profile-invalid', detail: checked.error.issues[0]?.message.slice(0, 200) }, 'csv') }
      const profile = checked.data
      const parsed = parseCsv(bytes, profile, base)
      if (!parsed.ok) {
        if (parsed.error.code === 'currency-required') return needs(['currency'], 'csv')
        return { result: fail(parsed.error, 'csv') }
      }
      const preview = previewCsv(bytes, profile, { ...base, rows: 1 })
      const id = randomUUID()
      const name = options.profile.name?.trim() || options.profile.institution?.trim() || stem(options.filename) || 'CSV'
      const institution = options.profile.institution?.trim() || null
      return {
        statements: parsed.statements,
        format: 'csv',
        profile: { id, name, institution },
        save: {
          id,
          name: name.slice(0, 120),
          institution,
          country: options.profile.country ?? null,
          headerSignature: preview.ok ? preview.preview.headerSignature : null,
          profile,
        },
      }
    }

    const profiles = this.stores.bankProfiles.list()
    if (options.profileId !== undefined && !profiles.some((p) => p.id === options.profileId)) {
      return { result: fail({ code: 'profile-not-found' }, 'csv') }
    }
    const profileId = options.profileId ?? target?.bankProfileId ?? null
    const csv = readCsvStatement(bytes, { ...base, profiles, profileId })
    if (csv.status === 'failed') return { result: fail(csv.error, 'csv') }
    if (csv.status === 'needs-profile') {
      const run = this.stores.importRuns.record({ ...runInput, format: 'csv' }, { status: 'needs-profile', format: 'csv' }, options.now, options.now)
      return { result: { status: 'needs-profile', run, inference: csv.inference, suggestions: csv.suggestions } }
    }
    const profile = csv.profile
    let parsed: ParseResult = csv.result
    if (!parsed.ok && parsed.error.code === 'currency-required') {
      // The account this profile is bound to knows the currency, when there is only one.
      const bound = this.stores.accounts.list().filter((a) => a.bankProfileId === profile.id)
      const currencies = new Set(bound.map((a) => a.currency))
      if (currencies.size === 1) parsed = parseCsv(bytes, profile.profile, { ...base, currency: [...currencies][0] as string })
      if (!parsed.ok && parsed.error.code === 'currency-required') return needs(['currency'], 'csv', profile.id)
    }
    if (!parsed.ok) return { result: fail(parsed.error, 'csv', profile.id) }
    if (options.profileId === profile.id) {
      // The user picked this profile for a file whose header it does not carry (a suggestion):
      // a copy under the file's header is saved, so the bank's next export is read silently.
      const preview = previewCsv(bytes, profile.profile, { ...base, rows: 1 })
      const signature = preview.ok ? preview.preview.headerSignature : null
      if (signature !== null && signature !== profile.headerSignature) {
        const id = randomUUID()
        return {
          statements: parsed.statements,
          format: 'csv',
          profile: { id, name: profile.name, institution: profile.institution },
          save: { id, name: profile.name, institution: profile.institution, country: profile.country, headerSignature: signature, profile: profile.profile },
        }
      }
    }
    return { statements: parsed.statements, format: 'csv', profile: describe(profile) }
  }

  /** Inside the transaction. Any throw rolls everything back. */
  private write(read: ReadStatements, decisions: AccountDecision[], options: ImportOptions, runInput: NewImportRun): ImportResult {
    const { now } = options
    const { stores } = this
    if (read.save !== undefined) {
      stores.bankProfiles.save({ ...read.save, origin: 'user', format: 'csv' }, now)
    }
    const bankProfileId = read.profile?.id ?? null
    const run = stores.importRuns.start({ ...runInput, format: read.format, bankProfileId }, now)
    const namespace = idNamespace(read.format, bankProfileId) as string
    const resolver = new MerchantResolver(this.db, this.rules)

    const created = new Map<string, Account>()
    const touched = new Map<string, ImportedAccount>()
    const conflicts: ImportConflict[] = []
    const warnings: ImportWarning[] = []
    let conflictTotal = 0

    read.statements.forEach((statement, index) => {
      const decision = decisions[index] as AccountDecision
      let account: Account
      let isNew = false
      if (decision.kind === 'create') {
        const existing = created.get(decision.key)
        if (existing !== undefined) account = existing
        else {
          account = stores.accounts.create({ ...decision.account, bankProfileId: read.format === 'csv' ? bankProfileId : null }, now)
          created.set(decision.key, account)
          isNew = true
        }
      } else if (decision.kind === 'learn') {
        account = stores.accounts.update(decision.account.id, { externalId: decision.externalId, institution: decision.institution }, now) as Account
        warnings.push({ code: 'account-number-learned' })
        if (decision.evidence !== undefined) {
          warnings.push({ code: 'account-matched-by-content', detail: `${decision.evidence.matched} of ${decision.evidence.overlap} rows` })
        }
      } else if (decision.kind === 'existing') {
        account = decision.account
        if (decision.how === 'external-id-other-bank') warnings.push({ code: 'account-matched-other-bank' })
        if (decision.how === 'masked') warnings.push({ code: 'account-matched-masked-number' })
      } else {
        throw new Refusal('account-unresolved')
      }
      if (read.format === 'csv' && bankProfileId !== null && (read.save !== undefined || account.bankProfileId === null)) {
        if (account.bankProfileId !== bankProfileId) account = stores.accounts.update(account.id, { bankProfileId }, now) as Account
      }

      // One by one: a broken file can carry more warnings than a spread call takes arguments.
      for (const w of statement.warnings) warnings.push(w)
      const summary = touched.get(account.id) ?? {
        accountId: account.id,
        created: isNew,
        currency: account.currency,
        newCount: 0,
        knownCount: 0,
        conflictCount: 0,
        anchorsAdded: 0,
        firstDate: null,
        lastDate: null,
      }
      touched.set(account.id, summary)

      const rows = chronological(statement)
      // Rows of the day the file was exported (its latest balance date) may carry temporary ids.
      const asOf = statement.balances.reduce<string | undefined>((m, b) => (m === undefined || b.date > m ? b.date : m), undefined)
      if (asOf !== undefined) for (const r of rows) if (r.date >= asOf) r.provisional = true
      if (rows.length > 0) {
        const first = (rows[0] as IncomingRow).date
        const last = (rows[rows.length - 1] as IncomingRow).date
        if (summary.firstDate === null || first < summary.firstDate) summary.firstDate = first
        if (summary.lastDate === null || last > summary.lastDate) summary.lastDate = last
        const ids = [...new Set(rows.flatMap((r) => (r.externalId === undefined ? [] : [r.externalId])))]
        const existing: ExistingRow[] = [
          ...stores.transactions.dedupCandidates(account.id, first, last),
          ...stores.transactions.withExternalIds(account.id, ids),
        ].map((r) => ({ ...r, namespace: idNamespace(r.format, r.bankProfileId), provisional: r.provisional === 1 }))
        const outcome = deduplicate(rows, existing, {
          namespace,
          repeatedExternalIds: ids.length > 0 ? stores.transactions.repeatedExternalIds(account.id) : new Set(),
        })
        outcome.forEach((d, i) => {
          const r = rows[i] as IncomingRow & { line?: number }
          if (d.kind !== 'conflict' && d.idReused === true) {
            const w: ImportWarning = { code: 'external-id-reused', detail: (r.externalId ?? '').slice(0, 200) }
            if (r.line !== undefined && r.line > 0) w.line = r.line
            warnings.push(w)
          }
          if (d.kind === 'known') summary.knownCount++
          else if (d.kind === 'conflict') {
            summary.conflictCount++
            conflictTotal++
            const w: ImportWarning = { code: 'external-id-conflict', detail: d.externalId.slice(0, 200) }
            if (r.line !== undefined && r.line > 0) w.line = r.line
            warnings.push(w)
            if (conflicts.length < MAX_REPORTED_CONFLICTS) {
              const c: ImportConflict = {
                accountId: account.id,
                externalId: d.externalId,
                transactionId: d.transactionId,
                existing: d.existing,
                incoming: { date: r.date, amountMinor: r.amountMinor },
              }
              if (r.line !== undefined && r.line > 0) c.line = r.line
              conflicts.push(c)
            }
          } else {
            const merchant = resolver.resolve(r.description, r.amountMinor, now)
            stores.transactions.add(
              {
                accountId: account.id,
                date: r.date,
                amountMinor: r.amountMinor,
                description: r.description,
                fingerprint: d.fingerprint,
                source: 'file',
                merchantId: merchant.merchantId,
                category: merchant.category,
                externalId: r.externalId ?? null,
                importRunId: run.id,
              },
              now,
            )
            summary.newCount++
          }
        })
      }

      // Stored as the file gives them, credit cards included (see balances.ts on the sign).
      for (const b of statement.balances) {
        const { created: added } = stores.anchors.add({ accountId: account.id, date: b.date, amountMinor: b.amountMinor, source: 'statement', importRunId: run.id }, now)
        if (added) summary.anchorsAdded++
      }
    })

    if (read.emptySkipped !== undefined) warnings.push({ code: 'statement-empty-skipped', detail: String(read.emptySkipped) })
    const all = [...touched.values()]
    const capped = capWarnings(warnings)
    const finished = stores.importRuns.finish(
      run.id,
      {
        status: 'succeeded',
        newCount: all.reduce((n, a) => n + a.newCount, 0),
        knownCount: all.reduce((n, a) => n + a.knownCount, 0),
        conflictCount: conflictTotal,
        warnings: capped,
        format: read.format,
        bankProfileId,
      },
      now,
    )
    if (finished === undefined) throw new Refusal('run-lost')
    return { status: 'imported', run: finished, accounts: all, conflicts, warnings: capped, bankProfileId }
  }
}

function describe(p: BankProfile): { id: string; name: string; institution: string | null } {
  return { id: p.id, name: p.name, institution: p.institution }
}

/**
 * The statement's rows oldest first. Many exports list the newest first; reversing such a file
 * before the stable sort keeps rows of one day in the order they happened, which is the order
 * they are stored and analysed in.
 */
function chronological(statement: ParsedStatement): (IncomingRow & { line?: number })[] {
  const rows = statement.transactions.map((t) => {
    const r: IncomingRow & { line?: number } = { date: t.date, amountMinor: t.amountMinor, description: t.description }
    if (t.externalId !== undefined) r.externalId = t.externalId
    if (t.line !== undefined) r.line = t.line
    return r
  })
  const descending = rows.length > 1 && (rows[0] as IncomingRow).date > (rows[rows.length - 1] as IncomingRow).date
  if (descending) rows.reverse()
  return rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
}

/** Imports one statement file with a fresh importer. See StatementImporter.import. */
export function importStatement(db: Db, bytes: Uint8Array, options: ImportOptions): ImportResult {
  return new StatementImporter(db).import(bytes, options)
}

/** The booking dates a file covers, for "dates follow on"; null without a transaction. */
function dateSpan(statements: readonly ParsedStatement[]): { first: string; last: string } | null {
  let first: string | undefined
  let last: string | undefined
  for (const s of statements) {
    for (const t of s.transactions) {
      if (first === undefined || t.date < first) first = t.date
      if (last === undefined || t.date > last) last = t.date
    }
  }
  return first === undefined || last === undefined ? null : { first, last }
}
