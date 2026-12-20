import { describe, expect, it } from 'vitest'
import { CsvProfileSchema, ImportResultSchema, MAX_UPLOAD_BYTES, WatchStatusSchema, type CsvInference } from '@aide/shared'
import { i18n } from '../i18n'
import {
  arrivedAgo,
  bankNameAnswer,
  checkFileBeforeUpload,
  choicesChangeReading,
  columnIndex,
  dateOrderQuestion,
  IMPORT_PROBLEMS,
  importProblem,
  initialChoices,
  mergeAnswers,
  namedSuggestions,
  previewWanted,
  profileFromChoices,
  resultTotals,
  roleOptions,
  shownPreview,
  SKIP_REASONS,
  skippedRows,
  stepFromResult,
  swapDateOrder,
  waitingKey,
  waitingViews,
  type ProfileChoices,
} from './importFlow'
import { importRecorded } from './testdata/importRecorded'

const needsProfile = ImportResultSchema.parse(importRecorded.needsProfile)
if (needsProfile.status !== 'needs-profile') throw new Error('recorded answer is not needs-profile')
const inference: CsvInference = needsProfile.inference
const watch = WatchStatusSchema.parse(importRecorded.watch)

describe('steps', () => {
  it('follow the core’s answers', () => {
    expect(stepFromResult(needsProfile)).toMatchObject({ kind: 'profile', suggestions: [] })
    expect(stepFromResult({ ...needsProfile, suggestions: ['fr/example-bank'] })).toMatchObject({ kind: 'profile', suggestions: ['fr/example-bank'] })
    const currency = stepFromResult(ImportResultSchema.parse(importRecorded.needsCurrency))
    expect(currency).toMatchObject({ kind: 'input', needs: ['currency'], format: 'csv' })
    const done = stepFromResult(ImportResultSchema.parse(importRecorded.imported))
    expect(done.kind).toBe('done')
    const failed = stepFromResult(ImportResultSchema.parse(importRecorded.failed))
    expect(failed).toEqual({ kind: 'failed', problem: 'csv-unreadable', code: 'csv-no-data' })
  })

  it('refuse a file too large or empty before sending it', () => {
    expect(checkFileBeforeUpload(MAX_UPLOAD_BYTES + 1)).toEqual({ kind: 'failed', problem: 'too-large', code: 'file-too-large' })
    expect(checkFileBeforeUpload(0)).toMatchObject({ problem: 'empty' })
    expect(checkFileBeforeUpload(1200)).toBeNull()
  })

  it('carry answers forward, a new account replacing a chosen one', () => {
    const profile = { profile: inference.profile }
    const a = mergeAnswers({ profile }, { currency: 'EUR' })
    expect(a).toEqual({ profile, currency: 'EUR' })
    expect(mergeAnswers({ ...a, accountId: '6a1b2c3d-0000-4000-8000-000000000001' }, { newAccount: { name: 'Joint account' } })).toEqual({
      profile,
      currency: 'EUR',
      newAccount: { name: 'Joint account' },
    })
  })

  it('total a result across its accounts', () => {
    const imported = ImportResultSchema.parse(importRecorded.imported)
    if (imported.status !== 'imported') throw new Error('not imported')
    expect(resultTotals(imported)).toMatchObject({ newCount: 12, knownCount: 0, conflictCount: 0, first: '2026-11-02', last: '2026-11-12' })
  })
})

describe('the column check', () => {
  it('starts from the core’s proposal, column by column', () => {
    const c = initialChoices(inference)
    expect(c.roles).toEqual(['date', 'description', 'debit', 'credit', 'id'])
    expect(c.dateFormat).toBe('DD/MM/YYYY')
    expect(c.decimalSeparator).toBe(',')
  })

  it('gives back the proposal unchanged when nothing was changed', () => {
    const built = profileFromChoices(inference.profile, inference.preview.header, initialChoices(inference))
    expect(built).toEqual({ ok: true, profile: inference.profile })
  })

  it('maps changed columns to a valid profile, by header name', () => {
    const c = initialChoices(inference)
    const choices: ProfileChoices = { ...c, roles: ['date', 'description', 'debit', 'credit', 'description'], dateFormat: 'MM/DD/YYYY' }
    const built = profileFromChoices(inference.profile, inference.preview.header, choices)
    if (!built.ok) throw new Error(built.problem.kind)
    expect(built.profile.columns).toEqual({ date: 'Date opération', description: ['Libellé', 'Référence'] })
    expect(built.profile.dateFormat).toBe('MM/DD/YYYY')
    expect(built.profile.amount).toEqual({ kind: 'debit-credit', debit: 'Débit', credit: 'Crédit' })
    expect(built.profile.encoding).toBe('windows-1252')
    expect(CsvProfileSchema.safeParse(built.profile).success).toBe(true)
    expect(choicesChangeReading(c, choices)).toBe(true)
    expect(choicesChangeReading(c, { ...c, dateFormat: 'MM/DD/YYYY' })).toBe(true)
    expect(choicesChangeReading(c, { ...c, bankName: 'Banque Exemple' })).toBe(false)
    expect(choicesChangeReading(c, { ...c })).toBe(false)
  })

  it('maps a single amount column with its sign, and names columns by position without a header', () => {
    const base = { ...inference.profile, hasHeader: false, columns: { date: 1, description: [2] }, amount: { kind: 'signed' as const, column: 3, expenses: 'negative' as const } }
    const built = profileFromChoices(base, null, { roles: ['date', 'description', 'amount', 'ignore', 'balance'], dateFormat: 'DD/MM/YYYY', decimalSeparator: ',', expenses: 'positive' })
    if (!built.ok) throw new Error(built.problem.kind)
    expect(built.profile.columns).toEqual({ date: 1, description: [2], balance: 5 })
    expect(built.profile.amount).toEqual({ kind: 'signed', column: 3, expenses: 'positive' })
  })

  it('uses a position when a header name repeats', () => {
    const header = ['Date', 'Libellé', 'Montant', 'Libelle']
    const base = { ...inference.profile }
    const built = profileFromChoices(base, header, { roles: ['date', 'description', 'amount', 'description'], dateFormat: 'DD/MM/YYYY', decimalSeparator: ',', expenses: 'negative' })
    if (!built.ok) throw new Error(built.problem.kind)
    expect(built.profile.columns.description).toEqual([2, 4])
    expect(columnIndex('LIBELLE', header)).toBe(1)
  })

  it('says what is missing or doubled', () => {
    const c = initialChoices(inference)
    const run = (roles: ProfileChoices['roles']) => profileFromChoices(inference.profile, inference.preview.header, { ...c, roles })
    expect(run(['ignore', 'description', 'debit', 'credit', 'id'])).toEqual({ ok: false, problem: { kind: 'date-missing' } })
    expect(run(['date', 'ignore', 'debit', 'credit', 'id'])).toEqual({ ok: false, problem: { kind: 'description-missing' } })
    expect(run(['date', 'description', 'ignore', 'ignore', 'id'])).toEqual({ ok: false, problem: { kind: 'amount-missing' } })
    expect(run(['date', 'description', 'amount', 'credit', 'id'])).toEqual({ ok: false, problem: { kind: 'amount-mixed' } })
    expect(run(['date', 'date', 'debit', 'credit', 'id'])).toEqual({ ok: false, problem: { kind: 'several', role: 'date' } })
    expect(run(['date', 'description', 'debit', 'ignore', 'id'])).toEqual({ ok: false, problem: { kind: 'amount-mixed' } })
  })

  it('offers "debit or credit" only when the core found such a column', () => {
    expect(roleOptions(inference)).not.toContain('indicator')
  })

  it('asks the date order with the first date that reads both ways', () => {
    const q = dateOrderQuestion(inference, initialChoices(inference))
    expect(q).toEqual({
      sample: '02/11/2026',
      dayFirst: { format: 'DD/MM/YYYY', date: '2026-11-02' },
      monthFirst: { format: 'MM/DD/YYYY', date: '2026-02-11' },
    })
    expect(swapDateOrder('DD/MM/YYYY')).toBe('MM/DD/YYYY')
    expect(swapDateOrder('YYYY-MM-DD')).toBeUndefined()
    const sure = { ...inference, fields: inference.fields.filter((f) => f.field !== 'dateFormat') }
    expect(dateOrderQuestion(sure, initialChoices(sure))).toBeNull()
  })
})

describe('the column check’s preview', () => {
  const initial = initialChoices(inference)
  const proposal = inference.preview
  const edited = { ...initial, decimalSeparator: '.' as const }
  const fresh = { ...proposal, readableRows: 3, skippedRows: 9, inMinor: 1, outMinor: -2 }
  const answer = { settled: true, data: { status: 'preview' as const, preview: fresh }, placeholder: false, error: false }

  it('asks the core nothing while the choices are the proposal’s, and nothing for choices that make no profile', () => {
    expect(previewWanted(inference, initial, initial)).toEqual({ kind: 'proposal' })
    expect(previewWanted(inference, initial, { ...initial, bankName: 'Banque Exemple' })).toEqual({ kind: 'proposal' })
    const wanted = previewWanted(inference, initial, edited)
    expect(wanted.kind).toBe('edited')
    if (wanted.kind === 'edited') expect(wanted.profile).toEqual({ ...inference.profile, decimalSeparator: '.' })
    expect(previewWanted(inference, initial, { ...initial, roles: ['ignore', 'description', 'debit', 'credit', 'id'] })).toEqual({ kind: 'invalid' })
  })

  it('shows the core’s reading of the edited profile once it has it', () => {
    const wanted = previewWanted(inference, initial, edited)
    expect(shownPreview(proposal, { kind: 'proposal' }, answer)).toEqual({ preview: proposal, totals: 'known' })
    expect(shownPreview(proposal, wanted, answer)).toEqual({ preview: fresh, totals: 'known' })
  })

  it('says it is counting while the choices settle or the core reads, keeping the last rows', () => {
    const wanted = previewWanted(inference, initial, edited)
    expect(shownPreview(proposal, wanted, { ...answer, settled: false })).toEqual({ preview: fresh, totals: 'counting' })
    expect(shownPreview(proposal, wanted, { ...answer, placeholder: true })).toEqual({ preview: fresh, totals: 'counting' })
    expect(shownPreview(proposal, wanted, { ...answer, data: undefined })).toEqual({ preview: proposal, totals: 'counting' })
  })

  it('falls back to counting at import when the core cannot be asked or the choices make no profile', () => {
    const wanted = previewWanted(inference, initial, edited)
    expect(shownPreview(proposal, wanted, { ...answer, error: true })).toEqual({ preview: proposal, totals: 'at-import' })
    expect(shownPreview(proposal, { kind: 'invalid' }, answer)).toEqual({ preview: proposal, totals: 'at-import' })
  })

  it('says so when no row reads with the edited profile', () => {
    const wanted = previewWanted(inference, initial, edited)
    const failed = { ...answer, data: { status: 'failed' as const, error: { code: 'csv-no-valid-rows' } } }
    expect(shownPreview(proposal, wanted, failed)).toEqual({ preview: proposal, totals: 'unreadable' })
  })
})

describe('the bank’s name and the suggested profiles', () => {
  it('sends a typed bank name as the profile’s name and institution, and nothing when empty', () => {
    expect(bankNameAnswer('  Banque   Exemple ')).toEqual({ name: 'Banque Exemple', institution: 'Banque Exemple' })
    expect(bankNameAnswer('   ')).toBeUndefined()
    expect(bankNameAnswer(undefined)).toBeUndefined()
    expect(bankNameAnswer('x'.repeat(130))?.name).toHaveLength(120)
  })

  it('names the suggestions it can, in the core’s order', () => {
    const profiles = [
      { id: 'fr/example-bank', name: 'Banque Exemple' },
      { id: 'ca/sample-credit-union', name: 'Caisse Fictive' },
    ]
    expect(namedSuggestions(['ca/sample-credit-union', 'gone', 'fr/example-bank'], profiles)).toEqual([
      { id: 'ca/sample-credit-union', name: 'Caisse Fictive' },
      { id: 'fr/example-bank', name: 'Banque Exemple' },
    ])
    expect(namedSuggestions(['fr/example-bank'], undefined)).toEqual([])
    const copy = { id: '6a1b2c3d-0000-4000-8000-000000000009', name: 'Banque Exemple' }
    expect(namedSuggestions([copy.id, 'fr/example-bank'], [...profiles, copy])).toEqual([copy])
  })
})

describe('failures and skipped rows', () => {
  it('put every code into plain words', () => {
    expect(importProblem('file-too-large')).toBe('too-large')
    expect(importProblem('TOO_LARGE')).toBe('too-large')
    expect(importProblem('format-unknown')).toBe('unsupported')
    expect(importProblem('csv-no-date-column')).toBe('csv-unreadable')
    expect(importProblem('xml-refused')).toBe('unreadable')
    expect(importProblem('ofx-malformed')).toBe('unreadable')
    expect(importProblem('CONFLICT')).toBe('changed')
    expect(importProblem('unreachable')).toBe('unreachable')
    expect(importProblem('something-new')).toBe('failed')
  })

  it('have a sentence in English and French for every problem and skip reason', () => {
    for (const lng of ['en', 'fr']) {
      const t = i18n.getFixedT(lng)
      for (const p of IMPORT_PROBLEMS) {
        const key = `import.failed.reasons.${p}` as const
        expect(t(key)).not.toBe(key)
      }
      for (const r of SKIP_REASONS) {
        const key = `import.skip.${r}` as const
        expect(t(key)).not.toBe(key)
      }
    }
    expect(i18n.getFixedT('en')('import.failed.reasons.too-large')).toMatch(/16 MB/)
    expect(i18n.getFixedT('fr')('import.failed.reasons.too-large')).toMatch(/16 Mo/)
  })

  it('list skipped rows in line order, apart from notes', () => {
    const { rows, more } = skippedRows([
      { code: 'summary-line-skipped', line: 63 },
      { code: 'account-number-learned' },
      { code: 'preamble-line-skipped', line: 1 },
      { code: 'warnings-truncated', detail: '12 more' },
    ])
    expect(rows).toEqual([
      { line: 1, reason: 'preamble-line-skipped' },
      { line: 63, reason: 'summary-line-skipped' },
    ])
    expect(more).toBe(12)
  })
})

describe('waiting files', () => {
  it('say what each file asks, oldest first', () => {
    const views = waitingViews(watch.waiting, new Set())
    const byName = new Map(views.map((v) => [v.name, v]))
    expect(byName.get('export-2026-12-09.csv')).toMatchObject({ questions: ['profile'], action: 'check-columns' })
    expect(byName.get('visa-fictive.qif')).toMatchObject({ questions: ['currency', 'date-order'], action: 'answer' })
    expect(views.map((v) => v.since)).toEqual([...views.map((v) => v.since)].sort())
  })

  it('hide a file left until it changes', () => {
    const [first] = watch.waiting
    if (!first) throw new Error('no waiting file')
    expect(waitingViews(watch.waiting, new Set([waitingKey(first)])).map((v) => v.id)).not.toContain(first.id)
    const changed = { ...first, size: first.size + 10 }
    expect(waitingViews([changed], new Set([waitingKey(first)])).map((v) => v.id)).toEqual([first.id])
  })

  it('say when a file arrived', () => {
    const now = new Date('2026-12-11T12:00:00Z')
    expect(arrivedAgo('2026-12-11T11:59:40Z', now)).toEqual({ unit: 'just-now' })
    expect(arrivedAgo('2026-12-11T11:15:00Z', now)).toEqual({ unit: 'minutes', count: 45 })
    expect(arrivedAgo('2026-12-11T10:00:00Z', now)).toEqual({ unit: 'hours', count: 2 })
    expect(arrivedAgo('2026-12-10T09:00:00Z', now)).toEqual({ unit: 'yesterday' })
    expect(arrivedAgo('2026-12-07T12:00:00Z', now)).toEqual({ unit: 'days', count: 4 })
  })
})
