// The import flow's pure parts (design: stage-2/Import.dc.html): what step an answer from the core
// leads to, the column check's choices, the profile they make and the preview shown for it, the
// words for a failure or a skipped row (as i18n keys), and the waiting files as the Money view
// lists them. No React here.
import {
  CsvProfileSchema,
  MAX_UPLOAD_BYTES,
  normaliseHeaderCell,
  parseDateWithFormat,
  type CsvAmount,
  type CsvColumn,
  type CsvColumns,
  type CsvInference,
  type CsvPreview,
  type CsvPreviewResult,
  type CsvProfile,
  type CsvProfileField,
  type ImportAnswers,
  type ImportFormat,
  type ImportNeed,
  type ImportResult,
  type ImportWarning,
  type WaitingFile,
} from '@aide/shared'

// ---------- steps ----------

export type ImportedResult = Extract<ImportResult, { status: 'imported' }>
export type NeedsProfileResult = Extract<ImportResult, { status: 'needs-profile' }>
export type NeedsInputResult = Extract<ImportResult, { status: 'needs-input' }>

/** Where the file is: its bytes, read once in the interface, the core's waiting file, or an email's attachment. */
export type ImportSource = { kind: 'upload'; file: Blob } | { kind: 'waiting'; id: string } | { kind: 'email'; emailId: string; index: number }

export type ImportStep =
  | { kind: 'working' }
  /**
   * `suggestions`: saved or shipped profiles that read every row, to offer before the columns.
   * `choices`: what the user had chosen, when they come back to the columns from a later question.
   */
  | { kind: 'profile'; inference: CsvInference; suggestions: string[]; choices?: ProfileChoices }
  | { kind: 'input'; needs: ImportNeed[]; format: ImportFormat | null; candidates: string[]; dates: { first: string; last: string } | null }
  | { kind: 'done'; result: ImportedResult }
  | { kind: 'failed'; problem: ImportProblem; code: string }

/** The step an answer from the core leads to. */
export function stepFromResult(result: ImportResult): ImportStep {
  switch (result.status) {
    case 'imported':
      return { kind: 'done', result }
    case 'needs-profile':
      return { kind: 'profile', inference: result.inference, suggestions: result.suggestions }
    case 'needs-input':
      return { kind: 'input', needs: result.needs, format: result.format, candidates: result.accountCandidates, dates: result.dates }
    case 'failed':
      return { kind: 'failed', problem: importProblem(result.error.code), code: result.error.code }
  }
}

/** A file refused before it is sent: too large for the core, or empty. */
export function checkFileBeforeUpload(size: number): ImportStep | null {
  if (size > MAX_UPLOAD_BYTES) return { kind: 'failed', problem: 'too-large', code: 'file-too-large' }
  if (size === 0) return { kind: 'failed', problem: 'empty', code: 'file-empty' }
  return null
}

/** Answers carried forward: a later step adds to what an earlier one settled. */
export function mergeAnswers(before: ImportAnswers, added: ImportAnswers): ImportAnswers {
  const next: ImportAnswers = { ...before, ...added }
  if (added.accountId !== undefined) delete next.newAccount
  if (added.newAccount !== undefined) delete next.accountId
  return next
}

// ---------- failures ----------

export const IMPORT_PROBLEMS = [
  'too-large',
  'unsupported',
  'empty',
  'unreadable',
  'csv-unreadable',
  'dates-mixed',
  'currency-mismatch',
  'account-mismatch',
  'accounts-ambiguous',
  'account-gone',
  'profile',
  'changed',
  'email-gone',
  'mailbox',
  'unreachable',
  'failed',
] as const
export type ImportProblem = (typeof IMPORT_PROBLEMS)[number]

const PROBLEM_BY_CODE: Record<string, ImportProblem> = {
  'file-too-large': 'too-large',
  TOO_LARGE: 'too-large',
  'format-unknown': 'unsupported',
  'format-unsupported': 'unsupported',
  'file-empty': 'empty',
  'date-order-conflict': 'dates-mixed',
  'currency-mismatch': 'currency-mismatch',
  'account-mismatch': 'account-mismatch',
  'accounts-ambiguous': 'accounts-ambiguous',
  'account-not-found': 'account-gone',
  'profile-invalid': 'profile',
  'profile-not-applicable': 'profile',
  'profile-not-found': 'profile',
  'options-conflict': 'profile',
  'csv-profile-required': 'csv-unreadable',
  CONFLICT: 'changed',
  NOT_FOUND: 'changed',
  STATEMENT_GONE: 'email-gone',
  unreachable: 'unreachable',
}

/**
 * The plain-words reason for an import failure code: the core's ImportError codes (parsers and
 * importer) and the client's own (CoreError: unreachable, TOO_LARGE, CONFLICT for a waiting file
 * that changed). Anything unknown is a generic failure that shows its code.
 */
export function importProblem(code: string): ImportProblem {
  const known = PROBLEM_BY_CODE[code]
  if (known) return known
  if (code.startsWith('csv-')) return 'csv-unreadable'
  if (code.startsWith('MAIL_')) return 'mailbox'
  if (/^(xml|ofx|camt|qif)-|^parser-crashed$|^encoding-|^currency-invalid$/.test(code)) return 'unreadable'
  return 'failed'
}

/** Whether to show the code after the sentence: only when the sentence cannot say what happened. */
export const showsCode = (problem: ImportProblem) => problem === 'failed' || problem === 'unreadable'

// ---------- skipped rows ----------

/** Warning codes that mean a row of the file was not imported. The others are notes. */
export const SKIP_REASONS = [
  'date-invalid',
  'amount-invalid',
  'amount-missing',
  'currency-invalid',
  'currency-missing',
  'currency-mismatch',
  'indicator-unknown',
  'summary-line-skipped',
  'preamble-line-skipped',
  'line-skipped',
  'section-skipped',
  'record-unterminated',
  'entry-not-booked',
  'booking-date-missing',
  'csv-row-too-wide',
  'csv-quote-unclosed',
  'transactions-not-read',
] as const
export type SkipReason = (typeof SKIP_REASONS)[number]

const isSkip = (code: string): code is SkipReason => (SKIP_REASONS as readonly string[]).includes(code)

export interface SkippedRow {
  line: number | null
  reason: SkipReason
}

/** The rows a result skipped, in file order, and how many more the core did not list. */
export function skippedRows(warnings: readonly ImportWarning[]): { rows: SkippedRow[]; more: number } {
  const rows = warnings
    .filter((w) => isSkip(w.code))
    .map((w) => ({ line: w.line ?? null, reason: w.code as SkipReason }))
    .sort((a, b) => (a.line ?? 0) - (b.line ?? 0))
  const truncated = warnings.find((w) => w.code === 'warnings-truncated')
  const more = truncated?.detail ? Number.parseInt(truncated.detail, 10) || 0 : 0
  return { rows, more }
}

/** New, known and conflicting rows across the accounts a file went to, and the dates it covers. */
export function resultTotals(result: ImportedResult) {
  let first: string | null = null
  let last: string | null = null
  for (const a of result.accounts) {
    if (a.firstDate !== null && (first === null || a.firstDate < first)) first = a.firstDate
    if (a.lastDate !== null && (last === null || a.lastDate > last)) last = a.lastDate
  }
  return {
    newCount: result.run.newCount,
    knownCount: result.run.knownCount,
    conflictCount: result.run.conflictCount,
    accountIds: result.accounts.map((a) => a.accountId),
    first,
    last,
  }
}

// ---------- the column check ----------

export const COLUMN_ROLES = [
  'date',
  'description',
  'amount',
  'debit',
  'credit',
  'indicator',
  'balance',
  'id',
  'currency',
  'account',
  'ignore',
] as const
export type ColumnRole = (typeof COLUMN_ROLES)[number]

/** Roles at most one column may take. Description takes up to five; ignore any number. */
const SINGLE: readonly ColumnRole[] = ['date', 'amount', 'debit', 'credit', 'indicator', 'balance', 'id', 'currency', 'account']

export interface ProfileChoices {
  /** One per column of the file, left to right. */
  roles: ColumnRole[]
  dateFormat: string
  decimalSeparator: ',' | '.'
  /** How a single amount column writes money out. */
  expenses: 'negative' | 'positive'
  /** The bank's name as the user typed it; it changes nothing the file reads. */
  bankName?: string
}

/** How many columns the file has: its header's, or its widest preview row's. */
export function columnCount(preview: CsvPreview): number {
  const widths = preview.rows.map((r) => r.cells.length)
  return Math.max(preview.header?.length ?? 0, ...widths, 0)
}

/** The position (from 0) a profile's column refers to: a header name, compared as the core does, or a position from 1. */
export function columnIndex(column: CsvColumn, header: readonly string[] | null): number | undefined {
  if (typeof column === 'number') return column - 1
  if (header === null) return undefined
  const wanted = normaliseHeaderCell(column)
  const i = header.findIndex((cell) => normaliseHeaderCell(cell) === wanted)
  return i === -1 ? undefined : i
}

/** The column check's starting point: the core's proposal, column by column. */
export function initialChoices(inference: CsvInference): ProfileChoices {
  const { profile, preview } = inference
  const roles: ColumnRole[] = Array.from({ length: columnCount(preview) }, () => 'ignore')
  const put = (column: CsvColumn | undefined, role: ColumnRole) => {
    if (column === undefined) return
    const i = columnIndex(column, preview.header)
    if (i !== undefined && i >= 0 && i < roles.length && roles[i] === 'ignore') roles[i] = role
  }
  const c = profile.columns
  put(c.date, 'date')
  for (const d of c.description) put(d, 'description')
  const a = profile.amount
  if (a.kind === 'signed') put(a.column, 'amount')
  else if (a.kind === 'debit-credit') {
    put(a.debit, 'debit')
    put(a.credit, 'credit')
  } else {
    put(a.column, 'amount')
    put(a.indicator, 'indicator')
  }
  put(c.balance, 'balance')
  put(c.id, 'id')
  put(c.currency, 'currency')
  put(c.account, 'account')
  return {
    roles,
    dateFormat: profile.dateFormat,
    decimalSeparator: profile.decimalSeparator,
    expenses: a.kind === 'signed' ? a.expenses : 'negative',
  }
}

/**
 * The roles a column picker offers. "Debit or credit" only when the core found such a column: it
 * alone knows the words that mark each direction.
 */
export function roleOptions(inference: CsvInference): ColumnRole[] {
  return inference.profile.amount.kind === 'indicator' ? [...COLUMN_ROLES] : COLUMN_ROLES.filter((r) => r !== 'indicator')
}

export type MappingProblem =
  | { kind: 'date-missing' }
  | { kind: 'description-missing' }
  | { kind: 'description-too-many' }
  | { kind: 'amount-missing' }
  | { kind: 'amount-mixed' }
  | { kind: 'several'; role: ColumnRole }
  | { kind: 'invalid' }

/**
 * The profile the user confirmed: the core's proposal with the columns, date order, decimal mark
 * and sign the user chose. Columns are named by header text where that text is unique in the
 * header, by position otherwise, as the core names them.
 */
export function profileFromChoices(
  base: CsvProfile,
  header: readonly string[] | null,
  choices: ProfileChoices,
): { ok: true; profile: CsvProfile } | { ok: false; problem: MappingProblem } {
  const at = (role: ColumnRole) => choices.roles.flatMap((r, i) => (r === role ? [i] : []))
  for (const role of SINGLE) if (at(role).length > 1) return { ok: false, problem: { kind: 'several', role } }

  const names = base.hasHeader && header !== null ? header.map(normaliseHeaderCell) : null
  const ref = (i: number): CsvColumn => {
    const name = names?.[i]
    return names !== null && header !== null && name !== undefined && name !== '' && names.indexOf(name) === names.lastIndexOf(name)
      ? (header[i] as string).trim()
      : i + 1
  }

  const [date] = at('date')
  if (date === undefined) return { ok: false, problem: { kind: 'date-missing' } }
  const description = at('description')
  if (description.length === 0) return { ok: false, problem: { kind: 'description-missing' } }
  if (description.length > 5) return { ok: false, problem: { kind: 'description-too-many' } }

  const [amount] = at('amount')
  const [debit] = at('debit')
  const [credit] = at('credit')
  const [indicator] = at('indicator')
  let money: CsvAmount
  if (amount !== undefined && debit === undefined && credit === undefined) {
    if (indicator !== undefined) {
      if (base.amount.kind !== 'indicator') return { ok: false, problem: { kind: 'invalid' } }
      money = { kind: 'indicator', column: ref(amount), indicator: ref(indicator), debitValues: base.amount.debitValues, creditValues: base.amount.creditValues }
    } else money = { kind: 'signed', column: ref(amount), expenses: choices.expenses }
  } else if (amount === undefined && debit !== undefined && credit !== undefined && indicator === undefined) {
    money = { kind: 'debit-credit', debit: ref(debit), credit: ref(credit) }
  } else if (amount === undefined && debit === undefined && credit === undefined) {
    return { ok: false, problem: { kind: 'amount-missing' } }
  } else return { ok: false, problem: { kind: 'amount-mixed' } }

  const columns: CsvColumns = { date: ref(date), description: description.map(ref) }
  const optional = ['balance', 'id', 'currency', 'account'] as const
  for (const role of optional) {
    const [i] = at(role)
    if (i !== undefined) columns[role] = ref(i)
  }

  const { columns: _c, amount: _a, dateFormat: _d, decimalSeparator: _s, ...rest } = base
  const candidate: CsvProfile = { ...rest, dateFormat: choices.dateFormat, decimalSeparator: choices.decimalSeparator, columns, amount: money }
  const checked = CsvProfileSchema.safeParse(candidate)
  return checked.success ? { ok: true, profile: checked.data } : { ok: false, problem: { kind: 'invalid' } }
}

/** Whether the user changed how the file is read, so the proposal's preview and totals no longer hold. */
export function choicesChangeReading(initial: ProfileChoices, now: ProfileChoices): boolean {
  return (
    initial.dateFormat !== now.dateFormat ||
    initial.decimalSeparator !== now.decimalSeparator ||
    initial.expenses !== now.expenses ||
    initial.roles.length !== now.roles.length ||
    initial.roles.some((r, i) => r !== now.roles[i])
  )
}

/**
 * What the column check needs the core to read: nothing while the choices are the proposal's
 * (its preview stands), the edited profile, or nothing yet when the choices make no profile.
 */
export type PreviewWanted = { kind: 'proposal' } | { kind: 'edited'; profile: CsvProfile } | { kind: 'invalid' }

export function previewWanted(inference: CsvInference, initial: ProfileChoices, choices: ProfileChoices): PreviewWanted {
  if (!choicesChangeReading(initial, choices)) return { kind: 'proposal' }
  const built = profileFromChoices(inference.profile, inference.preview.header, choices)
  return built.ok ? { kind: 'edited', profile: built.profile } : { kind: 'invalid' }
}

/**
 * How sure the totals line and the confirm button can be. `known`: the preview shown is the one
 * for these choices. `counting`: the core is reading them; the rows are the last ones read.
 * `at-import`: the choices make no profile yet, or the core could not be asked; the totals are
 * counted at import, as before previews existed. `unreadable`: the core read the file with these
 * choices and no row came out, so an import would fail.
 */
export type TotalsState = 'known' | 'counting' | 'at-import' | 'unreadable'

export interface ShownPreview {
  preview: CsvPreview
  totals: TotalsState
}

/** The core's answer for the edited profile, as the query holds it. */
export interface PreviewAnswer {
  /** False while the choices are still changing (the debounce): the answer, if any, is for older ones. */
  settled: boolean
  data: CsvPreviewResult | undefined
  /** True when `data` is a previous profile's answer, kept while the new one is read. */
  placeholder: boolean
  /** The request failed: the core is unreachable, or the waiting file changed. */
  error: boolean
}

/** The rows and totals the column check shows for the user's choices. */
export function shownPreview(proposal: CsvPreview, wanted: PreviewWanted, answer: PreviewAnswer): ShownPreview {
  if (wanted.kind === 'proposal') return { preview: proposal, totals: 'known' }
  if (wanted.kind === 'invalid' || answer.error) return { preview: proposal, totals: 'at-import' }
  const read = answer.data?.status === 'preview' ? answer.data.preview : proposal
  if (!answer.settled || answer.data === undefined || answer.placeholder) return { preview: read, totals: 'counting' }
  if (answer.data.status === 'failed') return { preview: proposal, totals: 'unreadable' }
  return { preview: answer.data.preview, totals: 'known' }
}

/**
 * The bank name as the core takes it with a confirmed profile: it names the saved profile and,
 * through it, a new account ("Banque Exemple ••• 4417"). Empty means none: the core falls back to
 * the file's name.
 */
export function bankNameAnswer(typed: string | undefined): { name: string; institution: string } | undefined {
  const name = (typed ?? '').trim().replace(/\s+/g, ' ').slice(0, 120).trim()
  return name === '' ? undefined : { name, institution: name }
}

/**
 * The suggested profiles the interface can name, best first, as the core ordered them. A name
 * offered twice is offered once, the better one: choosing a suggestion for a new layout saves a
 * user copy under the same name, and the user cannot tell two such choices apart.
 */
export function namedSuggestions(ids: readonly string[], profiles: readonly { id: string; name: string }[] | undefined): { id: string; name: string }[] {
  if (profiles === undefined) return []
  const byId = new Map(profiles.map((p) => [p.id, p.name]))
  const seen = new Set<string>()
  return ids.flatMap((id) => {
    const name = byId.get(id)
    if (name === undefined || seen.has(name)) return []
    seen.add(name)
    return [{ id, name }]
  })
}

/** The proposal's guess for a field, when the core is unsure of it (below 0.8). */
export function doubt(inference: CsvInference, field: CsvProfileField): { reason: string; detail?: string } | null {
  const g = inference.fields.find((f) => f.field === field)
  return g !== undefined && g.confidence < 0.8 ? { reason: g.reason, ...(g.detail !== undefined && { detail: g.detail }) } : null
}

/** The field a column role rests on, for "Check" next to a doubtful column. */
export function roleField(role: ColumnRole): CsvProfileField | null {
  switch (role) {
    case 'date':
      return 'date'
    case 'description':
      return 'description'
    case 'amount':
    case 'debit':
    case 'credit':
    case 'indicator':
      return 'amount'
    case 'balance':
      return 'balance'
    default:
      return null
  }
}

/** DD/MM/YYYY and MM/DD/YYYY, either way round; undefined for a format without that ambiguity. */
export function swapDateOrder(format: string): string | undefined {
  const m = /^(DD|MM)([/.-])(DD|MM)\2(YYYY|YY)$/.exec(format)
  if (!m || m[1] === m[3]) return undefined
  return `${m[3]}${m[2]}${m[1]}${m[2]}${m[4]}`
}

export interface DateOrderQuestion {
  /** The file's own text of a date that reads both ways: "03/11/2026". */
  sample: string
  dayFirst: { format: string; date: string }
  monthFirst: { format: string; date: string }
}

/**
 * "Read 03/11/2026 as": asked when the core could not tell the order from the data, with the
 * first preview date that reads both ways (or, failing that, the first one that reads at all).
 */
export function dateOrderQuestion(inference: CsvInference, choices: ProfileChoices): DateOrderQuestion | null {
  const why = inference.fields.find((f) => f.field === 'dateFormat')?.reason
  if (why !== 'date-order-ambiguous' && why !== 'date-order-conflict') return null
  const other = swapDateOrder(choices.dateFormat)
  if (other === undefined) return null
  const dayFormat = choices.dateFormat.startsWith('DD') ? choices.dateFormat : other
  const monthFormat = dayFormat === choices.dateFormat ? other : choices.dateFormat
  const column = choices.roles.indexOf('date')
  if (column === -1) return null
  let fallback: DateOrderQuestion | null = null
  for (const row of inference.preview.rows) {
    const sample = (row.cells[column] ?? '').trim()
    const day = parseDateWithFormat(sample, dayFormat)
    const month = parseDateWithFormat(sample, monthFormat)
    if (day !== undefined && month !== undefined && day !== month) {
      return { sample, dayFirst: { format: dayFormat, date: day }, monthFirst: { format: monthFormat, date: month } }
    }
    if (fallback === null && (day !== undefined || month !== undefined)) {
      fallback = { sample, dayFirst: { format: dayFormat, date: day ?? month ?? '' }, monthFirst: { format: monthFormat, date: month ?? day ?? '' } }
    }
  }
  return fallback
}

// ---------- waiting files ----------

export type WaitingQuestion = 'profile' | ImportNeed

export interface WaitingView {
  id: string
  name: string
  /** What the file asks, in the core's order: "Which currency? Day first or month first?". */
  questions: WaitingQuestion[]
  /** "Check columns" for an unknown CSV layout, "Answer" for the rest. */
  action: 'check-columns' | 'answer'
  since: string
  /** Changes when the file does, so "Leave it" lasts until then. */
  key: string
}

/** What identifies a waiting file as the user left it: its id, and when and how big it arrived. */
export const waitingKey = (file: Pick<WaitingFile, 'id' | 'since' | 'size'>) => `${file.id}|${file.since}|${file.size}`

/** The waiting files the Money view lists: oldest first, without the ones left until they change. */
export function waitingViews(files: readonly WaitingFile[], left: ReadonlySet<string>): WaitingView[] {
  return files
    .filter((f) => !left.has(waitingKey(f)))
    .map((f): WaitingView => {
      const r = f.result
      const questions: WaitingQuestion[] = r.status === 'needs-input' ? [...r.needs] : ['profile']
      return { id: f.id, name: f.name, questions, action: r.status === 'needs-profile' ? 'check-columns' : 'answer', since: f.since, key: waitingKey(f) }
    })
    .sort((a, b) => (a.since < b.since ? -1 : a.since > b.since ? 1 : 0))
}

export type Arrived = { unit: 'just-now' } | { unit: 'minutes' | 'hours' | 'days'; count: number } | { unit: 'yesterday' }

/** "arrived 2 hours ago": how long ago a timestamp was, from `now`. */
export function arrivedAgo(since: string, now: Date): Arrived {
  const minutes = Math.floor((now.getTime() - Date.parse(since)) / 60_000)
  if (!(minutes >= 1)) return { unit: 'just-now' }
  if (minutes < 60) return { unit: 'minutes', count: minutes }
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return { unit: 'hours', count: hours }
  const days = Math.floor(hours / 24)
  return days === 1 ? { unit: 'yesterday' } : { unit: 'days', count: days }
}
