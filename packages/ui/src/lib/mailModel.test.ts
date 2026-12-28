import { beforeEach, describe, expect, it } from 'vitest'
import { HEADER_REASONS, MAIL_CATEGORIES, RULE_REASONS, STATEMENT_ERRORS, StatementStateSchema, type Contact, type EmailSummary, type ImportRun, type Triage } from '@aide/shared'
import { i18n, LOCALES } from '../i18n'
import { CoreError } from './core'
import { IMPORT_PROBLEMS } from './importFlow'
import {
  canRetry,
  checkRuleSender,
  fileText,
  filteredLede,
  fullTime,
  importedText,
  inboxLede,
  initialsOf,
  isWebLink,
  mailboxesLine,
  mailboxText,
  moreText,
  paragraphs,
  reasonBanner,
  reasonLine,
  rowDetail,
  rowTime,
  ruleFields,
  ruleNote,
  rulesOf,
  senderName,
  senderRules,
  shorten,
  sizeText,
  statementErrorText,
  statementProblem,
  subjectOf,
  triagePill,
  withHandled,
} from './mailModel'

const t = i18n.t
const NOW = new Date(2026, 11, 21, 14, 0).getTime()
const at = (day: number, hour = 9, minute = 12) => new Date(2026, 11, day, hour, minute).toISOString()
const EMAIL: EmailSummary = {
  id: 'b',
  mailboxId: 'm',
  from: { name: 'Claire Lemaire', address: 'claire@cabinet-lemaire.example' },
  subject: 'Two documents',
  receivedAt: at(21),
  snippet: 'Hello, I am finishing your file',
  attachments: [],
  triage: { stage: null, group: 'unsorted', reason: null, category: null },
  status: 'open',
}
const statement = (state: 'imported' | 'needs-answer' | 'failed' | 'offered', newCount?: number): EmailSummary => ({
  ...EMAIL,
  attachments: [{ index: 0, name: 'r.csv', type: 'text/csv', size: 1, statement: { state, importRunId: null, error: state === 'failed' ? 'x' : null, ...(newCount !== undefined && { newCount }) } }],
})
const contact = (value: string, rule: Partial<Contact>): Contact => ({
  id: value, kind: value.includes('@') ? 'address' : 'domain', value, name: null, override: null, role: null, notes: null, createdAt: at(1), updatedAt: at(1), ...rule,
})

beforeEach(() => i18n.changeLanguage('en'))

describe('every code has words, in both languages', () => {
  // A missing key comes back as the key, and a missing value as "{{…}}".
  const isWords = (text: string | null | undefined) => {
    expect(text, String(text)).toBeTruthy()
    expect(text).not.toMatch(/^\w+(\.[\w-]+)+$|inbox\.|\{\{|undefined/)
  }
  const header = HEADER_REASONS.flatMap((reason) => MAIL_CATEGORIES.map((category): Triage => ({ stage: 0, group: 'filtered', reason, category })))
  const rule = RULE_REASONS.map((reason): Triage => ({ stage: 1, group: reason.endsWith('never-show') || reason === 'hidden-by-user' ? 'filtered' : 'important', reason, category: null }))

  it.each(LOCALES)('reasons (%s)', async (locale) => {
    await i18n.changeLanguage(locale)
    for (const triage of [...header, ...rule]) {
      isWords(reasonLine(t, triage))
      isWords(triagePill(t, triage))
      if (triage.group !== 'filtered') continue
      const banner = reasonBanner(t, triage)
      isWords(banner?.title)
      isWords(banner?.detail)
    }
    const texts = new Set(HEADER_REASONS.map((r) => t(`inbox.reason.${r}`)))
    expect(texts.size).toBe(HEADER_REASONS.length)
  })

  it.each(LOCALES)('statement errors and states (%s)', async (locale) => {
    await i18n.changeLanguage(locale)
    for (const code of STATEMENT_ERRORS) isWords(statementErrorText(t, code, locale))
    for (const problem of IMPORT_PROBLEMS) isWords(t(`import.failed.reasons.${problem}`))
    for (const state of StatementStateSchema.options) if (state !== 'offered') isWords(t(`inbox.statement.state.${state}`))
    for (const p of ['gone', 'mailbox', 'changed', 'service', 'unknown'] as const) isWords(t(`inbox.statement.problem.${p}`))
    // The importer's own words, and the code when they cannot say what happened.
    expect(statementErrorText(t, 'file-empty', locale)).toBe(t('import.failed.reasons.empty'))
    expect(statementErrorText(t, 'ofx-broken', locale)).toContain('ofx-broken')
    expect(statementErrorText(t, 'never-heard-of-it', locale)).toContain('never-heard-of-it')
  })

  it('states the importer’s real limit', () => {
    expect(statementErrorText(t, 'file-too-large', 'en')).toContain('16 MB')
  })
})

describe('why a message is where it is', () => {
  it('reads as the screens draw it', () => {
    expect(reasonLine(t, { stage: 0, group: 'filtered', reason: 'list-unsubscribe', category: 'newsletter' })).toBe('Newsletter · it has an unsubscribe header')
    expect(reasonLine(t, { stage: 0, group: 'filtered', reason: 'bulk-precedence', category: 'promotion' })).toBe('Promotion · sent in bulk to a list')
    expect(reasonLine(t, { stage: 1, group: 'filtered', reason: 'sender-never-show', category: null })).toBe('Hidden · you never show this sender')
    expect(reasonLine(t, EMAIL.triage)).toBeNull()
  })

  it('has a banner only where something else may be wanted', () => {
    expect(reasonBanner(t, { stage: 0, group: 'filtered', reason: 'list-id', category: 'newsletter' })?.title).toBe('Filtered out because it is a newsletter.')
    expect(reasonBanner(t, { stage: 0, group: 'unsorted', reason: 'no-reply-address', category: 'automated' })).toBeNull()
    expect(reasonBanner(t, { stage: 1, group: 'important', reason: 'sender-always-show', category: null })).toBeNull()
    expect(reasonBanner(t, { stage: 1, group: 'unsorted', reason: 'shown-by-user', category: 'newsletter' })).not.toBeNull()
    expect(triagePill(t, EMAIL.triage)).toBe('Not sorted')
  })
})

describe('the header', () => {
  const lede = (important: number, unsorted: number, filtered: number) => inboxLede(t, { toRead: { important, unsorted }, filtered })
  it('gives the three counts, and leaves out what is not there', () => {
    expect(lede(3, 14, 42)).toBe('3 emails from senders you always show. 14 more are not sorted, and 42 were filtered out as bulk mail.')
    expect(lede(1, 1, 1)).toBe('1 email from senders you always show. 1 more is not sorted, and 1 was filtered out as bulk mail.')
    expect(lede(2, 0, 0)).toBe('2 emails from senders you always show.')
    expect(lede(2, 0, 5)).toBe('2 emails from senders you always show. 5 emails were filtered out as bulk mail.')
    expect(lede(0, 14, 0)).toBe('Nothing from the senders you always show. 14 emails are not sorted.')
    expect(lede(0, 0, 4)).toBe('Nothing to read right now. 4 emails were filtered out as bulk mail.')
    expect(lede(0, 0, 0)).toBe('Nothing to read right now.')
  })

  it('says it in French', async () => {
    await i18n.changeLanguage('fr')
    expect(lede(3, 14, 0).replaceAll('\u00a0', ' ')).toBe('3 e-mails d’expéditeurs que vous affichez toujours. 14 autres ne sont pas triés.')
  })

  it('says how far back the filtered mail goes, and how the mailboxes are', () => {
    expect(filteredLede(t, { filtered: 42, filteredDays: 30 })).toMatch(/^42 emails were filtered out in the last 30 days\./)
    expect(filteredLede(t, { filtered: 0, filteredDays: 30 })).toBe('Nothing was filtered out in the last 30 days.')
    const ok = { status: { state: 'up-to-date' as const, lastSyncedAt: null } }
    const syncing = { status: { state: 'syncing' as const, lastSyncedAt: null, progress: null } }
    const refused = { status: { state: 'sign-in-needed' as const, lastSyncedAt: null, error: 'wrong-password' as const } }
    const four = new Date(NOW - 4 * 60_000).toISOString()
    expect(mailboxesLine(t, [ok, ok], four, NOW, 'en')).toBe('2 mailboxes, up to date. Last new mail 4 minutes ago.')
    expect(mailboxesLine(t, [syncing], null, NOW, 'en')).toBe('1 mailbox, checking for new mail.')
    expect(mailboxesLine(t, [ok, refused], null, NOW, 'en')).toBe('2 mailboxes. One needs you to sign in again.')
  })
})

describe('the lists', () => {
  const important = (id: string, day: number, status: EmailSummary['status'] = 'open'): EmailSummary => ({
    ...EMAIL, id, receivedAt: at(day), status, triage: { stage: 1, group: 'important', reason: 'sender-always-show', category: null },
  })

  it('keeps a handled email in its place, in its own group, once', () => {
    const list = [important('a', 21), important('c', 18)]
    const handled = important('b', 20, 'handled')
    expect(withHandled(list, [handled], 'important').map((e) => [e.id, e.status])).toEqual([['a', 'open'], ['b', 'handled'], ['c', 'open']])
    expect(withHandled(list, [handled], 'unsorted')).toEqual(list)
    // Undone: the list has it again, and its word is the newer.
    expect(withHandled([important('b', 20)], [handled], 'important').map((e) => e.status)).toEqual(['open'])
    expect(withHandled([], [important('x', 20, 'handled'), important('y', 20, 'handled')], 'important').map((e) => e.id)).toEqual(['y', 'x'])
  })

  it('offers what is left, a page at a time', () => {
    expect(moreText(t, 14, 3, 'en')).toBe('Show 11 more')
    expect(moreText(t, 820, 20, 'en')).toBe('Show 20 more of 800')
    expect(moreText(t, 3, 3, 'en')).toBeNull()
    expect(moreText(t, 0, 1, 'en')).toBeNull()
  })

  it('says on a row what matters most', () => {
    expect(rowDetail(t, EMAIL)).toBe(EMAIL.snippet)
    expect(rowDetail(t, { ...EMAIL, status: 'handled' })).toBe('Handled')
    expect(rowDetail(t, statement('imported', 38))).toBe('Statement imported: 38 transactions')
    expect(rowDetail(t, statement('imported'))).toBe('Statement imported')
    expect(rowDetail(t, statement('needs-answer'))).toBe('Statement to check')
    expect(rowDetail(t, statement('failed'))).toBe('Statement not imported')
    expect(rowDetail(t, statement('offered'))).toBe(EMAIL.snippet)
    expect(rowDetail(t, { ...statement('imported', 1), triage: { stage: 1, group: 'filtered', reason: 'sender-never-show', category: null } })).toBe('Hidden · you never show this sender')
  })

  it('names senders and subjects whatever was written', () => {
    expect(senderName(t, { name: ' ', address: 'a@b.example' })).toBe('a@b.example')
    expect(senderName(t, { name: null, address: null })).toBe('Unknown sender')
    expect(subjectOf(t, '  ')).toBe('(no subject)')
    expect(initialsOf('École des Tilleuls')).toBe('ÉD')
    expect(initialsOf('"😀 (Maison) verdier')).toBe('MV')
    expect(initialsOf('😀')).toBe('?')
    expect(shorten('😀'.repeat(70), 60)).toBe(`${'😀'.repeat(59)}…`)
  })
})

describe('times', () => {
  it('are short on a row and whole in the reader', () => {
    expect([at(21), at(20, 23, 59), at(18)].map((x) => rowTime(t, x, NOW, 'en'))).toEqual(['09:12', 'Yesterday', 'Dec 18'])
    expect([at(21), at(20, 6, 40), at(19, 18, 2)].map((x) => fullTime(t, x, NOW, 'en'))).toEqual(['Today at 09:12', 'Yesterday at 06:40', 'Dec 19 at 18:02'])
    expect(rowTime(t, new Date(2025, 11, 30).toISOString(), NOW, 'en')).toBe('Dec 30, 2025')
  })
})

describe('the reader', () => {
  it('names the mailbox by its provider, or by its address when that is not enough', () => {
    const box = (id: string, provider: 'outlook' | 'other', address: string) => ({ id, provider, address })
    expect(mailboxText(t, 'a', [box('a', 'outlook', 'x@outlook.example')])).toBe('to your Outlook mailbox')
    expect(mailboxText(t, 'a', [box('a', 'outlook', 'x@outlook.example'), box('b', 'outlook', 'y@outlook.example')])).toBe('to x@outlook.example')
    expect(mailboxText(t, 'a', [box('a', 'other', 'x@y.example')])).toBe('to x@y.example')
    expect(mailboxText(t, 'z', [])).toBeNull()
  })

  it('splits a text into paragraphs and keeps its line breaks', () => {
    expect(paragraphs('Hello,\r\n\r\nOne\nTwo\n \n\n  Three\n')).toEqual(['Hello,', 'One\nTwo', '  Three\n'])
    expect(paragraphs(' \n\n ')).toEqual([])
  })

  it('takes only web addresses for links', () => {
    expect(['https://a.example/x', 'HTTP://a.example'].every(isWebLink)).toBe(true)
    expect(['javascript:alert(1)', ' https://a.example', 'data:text/html,x', 'file:///etc/passwd', 'mailto:a@b.example', 'https://'].some(isWebLink)).toBe(false)
  })

  it('names a file by its kind and size', async () => {
    const file = (name: string | null, type: string, size: number | null) => fileText(t, { name, type, size }, 'en')
    expect(file('Mandate.pdf', 'application/octet-stream', 188_416)).toBe('PDF, 184 KB')
    expect(file(null, 'text/calendar', null)).toBe('ICS')
    expect(file('noext', 'application/x-odd', 12)).toBe('File, 12 B')
    expect(sizeText(t, 1024 * 1024 - 1, 'en')).toBe('1 MB')
    await i18n.changeLanguage('fr')
    expect(sizeText(t, 188_416, 'fr')).toBe('184\u00a0Ko')
  })

  it('tells the address’s own rule from its domain’s', () => {
    const domain = contact('cabinet.example', { override: 'always-show' })
    expect(senderRules([domain], 'Claire@cabinet.example')).toEqual({ own: null, domain: { value: 'cabinet.example', rule: 'always-show' }, isBank: false })
    const own = contact('claire@cabinet.example', { override: 'never-show' })
    expect(senderRules([own, domain], 'Claire@Cabinet.example')).toMatchObject({ own, domain: null })
    // A contact with nothing set decides nothing.
    expect(senderRules([contact('claire@cabinet.example', {}), contact('cabinet.example', { role: 'bank' })], 'claire@cabinet.example')).toMatchObject({ domain: { rule: 'bank' }, isBank: true })
  })
})

describe('statements', () => {
  const run = (r: Partial<ImportRun>) => ({ source: 'email' as const, newCount: 38, knownCount: 0, conflictCount: 0, ...r })
  const text = (r: Partial<ImportRun>, firstDate: string | null = '2026-11-01', lastDate: string | null = '2026-11-30') =>
    importedText(t, { run: run(r), firstDate, lastDate }, 'Current account', (d) => d.slice(5))

  it('say what was added, known and left out', () => {
    expect(text({ knownCount: 2 })).toBe('38 transactions added to Current account, from 11-01 to 11-30. 2 were already known and were skipped.')
    expect(text({ newCount: 1 }, '2026-11-01', '2026-11-01')).toBe('1 transaction added to Current account, on 11-01.')
    expect(text({ newCount: 0, knownCount: 3 }, null, null)).toBe('Nothing new was in this file. 3 were already known and were skipped.')
    expect(text({ source: 'watched-folder', conflictCount: 1 })).toMatch(/^Aide already had this file, from your import folder\..*1 differs/)
  })

  it('say what became of a refused request', () => {
    const problem = (code: string) => statementProblem(new CoreError(code, 'x'))
    expect(problem('STATEMENT_REFUSED')).toBeNull()
    expect(['STATEMENT_GONE', 'MAIL_UNREACHABLE', 'CONFLICT', 'unreachable', 'INTERNAL'].map(problem)).toEqual(['gone', 'mailbox', 'changed', 'service', 'unknown'])
    expect(canRetry({ state: 'failed', error: 'download-failed' })).toBe(true)
    expect(canRetry({ state: 'failed', error: 'file-too-large' })).toBe(false)
  })
})

describe('the importance settings', () => {
  it('take an address or a domain, and say what is wrong', () => {
    expect(checkRuleSender(' Claire@Cabinet.example ')).toEqual({ sender: 'claire@cabinet.example' })
    expect(checkRuleSender('@cabinet.example')).toEqual({ sender: 'cabinet.example' })
    expect(checkRuleSender('  ')).toEqual({ problem: 'empty' })
    for (const bad of ['two words', 'a@', 'https://x.example', 'localhost']) expect(checkRuleSender(bad), bad).toEqual({ problem: 'invalid' })
  })

  it('set one thing of a sender, and list all of them', () => {
    expect(ruleFields('bank')).toEqual({ role: 'bank' })
    expect(ruleFields('never-show')).toEqual({ override: 'never-show' })
    expect(rulesOf({ override: 'always-show', role: 'bank' })).toEqual(['always-show', 'bank'])
    expect(ruleNote(t, contact('releves@riveline.example', { name: 'Banque Riveline', role: 'bank' }))).toBe('Banque Riveline · its statements are imported into Money')
    expect(ruleNote(t, contact('tilleuls.example', { override: 'always-show' }))).toBe('Everyone at this domain')
    expect(ruleNote(t, contact('a@b.example', { override: 'always-show' }))).toBeNull()
  })
})
