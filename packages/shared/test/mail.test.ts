import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import * as shared from '../src/index.js'

const {
  API_ERROR_CODES, AttachmentSchema, ContactListSchema, ContactPatchSchema, ContactPutSchema, ContactQuerySchema, ContactSchema,
  DEFAULT_IMPORTANCE, DEFAULT_MAIL_SETTINGS, EmailCorrectionSchema, EmailDetailSchema, EmailPageSchema, EmailPatchSchema, EmailQuerySchema,
  EmailSchema, EmailStatementImportSchema, EmailStatementPreviewSchema, EmailSummarySchema, EventSchema, FeedbackSchema, ImportanceSettingsPatchSchema,
  ImportanceSettingsSchema, MAILBOX_API_ERRORS, MAILBOX_ERROR_CODES, MailboxCreateSchema, MailboxDeletedSchema, MailboxDeleteQuerySchema,
  MailboxListSchema, MailboxPatchSchema, MailboxSchema, MailboxStatusSchema, MailboxSummarySchema, MailLinkSchema, MailHostSchema, MailOverviewSchema, MailPresetListSchema, MailSettingsPatchSchema,
  MailSettingsSchema, MailSignInSchema, MailSignInStartSchema, parseSender, ROUTES, routePath, TriageSchema, UNSORTED,
} = shared

const ID = '0b0e5c8e-6a3f-4f43-9d55-7d6b2a1f4c11'
const T = '2026-12-21T09:12:00.000Z'
const FAKE = 'fake-password-for-tests'

const mailbox = {
  id: ID, provider: 'gmail', address: 'camille@gmail.example', signInMode: 'password', host: 'imap.gmail.example', port: 993, security: 'tls',
  backfillDays: 30, status: { state: 'up-to-date', lastSyncedAt: T }, createdAt: T, updatedAt: T,
}
const summary = { ...mailbox, emailCount: 870, lastEmailAt: T }
const newsletter = { stage: 0, group: 'filtered', reason: 'list-unsubscribe', category: 'newsletter' }
const attachment = { index: 0, name: 'Releve.csv', type: 'text/csv', size: 14_000, statement: { state: 'imported', importRunId: ID, error: null } }
const row = {
  id: ID, mailboxId: ID, from: { name: 'Claire', address: 'claire@cabinet.example' }, subject: '', receivedAt: T, snippet: 'Hello',
  attachments: [attachment], triage: UNSORTED, status: 'open',
}
const email = { ...row, messageId: null, to: [], cc: [], sentAt: null, text: 'Hello', textTruncated: false, links: [] }
const contact = { id: ID, kind: 'address', value: 'claire@cabinet.example', name: null, override: 'always-show', role: null, notes: null, createdAt: T, updatedAt: T }
const run = {
  id: ID, source: 'email', filename: 'r.csv', fileHash: null, format: 'csv', bankProfileId: null, status: 'succeeded', newCount: 38, knownCount: 2, conflictCount: 0,
  warnings: [], error: null, accountIds: [ID], startedAt: T, finishedAt: T, undoneAt: null,
}
const feedback = { id: ID, action: 'show-email', emailId: ID, contactId: null, sender: null, before: newsletter, createdAt: T }
const other = { provider: 'other', address: 'a@b.example', password: FAKE, host: 'mail.b.example', port: 143, security: 'starttls' }
const signIn = { id: ID, state: 'waiting', authorizeUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize?x=1', expiresAt: T }
const overview = {
  dataMode: 'live', mailboxes: { total: 4, upToDate: 2 }, toRead: { important: 3, unsorted: 14 }, filtered: 42, filteredDays: 30,
  categories: { newsletter: 23, promotion: 11, automated: 6 }, filteredSince: T, lastEmailAt: null, needAttention: [summary], latestImportant: [row],
}

/** Each schema with what it accepts and what it refuses. */
const CASES: [string, z.ZodType, unknown[], unknown[]][] = [
  ['MailboxStatus', MailboxStatusSchema,
    [
      { state: 'syncing', lastSyncedAt: null, progress: { done: 320, total: 870 } },
      { state: 'syncing', lastSyncedAt: T, progress: null },
      { state: 'sign-in-needed', lastSyncedAt: T, error: 'wrong-password' },
      { state: 'cannot-connect', lastSyncedAt: null, error: 'unreachable', retryAt: T },
    ],
    [
      { state: 'syncing', lastSyncedAt: null, progress: { done: 3, total: 2 } },
      { state: 'sign-in-needed', lastSyncedAt: T },
      { state: 'sign-in-needed', lastSyncedAt: T, error: 'The server said no' },
      { state: 'up-to-date', lastSyncedAt: T, error: 'unreachable' },
      { state: 'paused', lastSyncedAt: T },
    ]],
  ['Mailbox', MailboxSchema,
    [mailbox, { ...mailbox, host: '127.0.0.1' }],
    [{ ...mailbox, security: 'none' }, { ...mailbox, host: 'https://imap.example/x' }, { ...mailbox, host: 'a.example:993' }, { ...mailbox, port: 0 }, { ...mailbox, backfillDays: 31 }]],
  ['MailboxSummary', MailboxSummarySchema, [summary], [mailbox, { ...summary, emailCount: -1 }]],
  ['MailboxList', MailboxListSchema, [{ items: [summary] }], [{ items: [{ ...summary, password: FAKE }] }, []]],
  ['MailboxCreate', MailboxCreateSchema,
    [{ provider: 'gmail', address: ' camille@gmail.example ', password: FAKE }, other],
    [
      { provider: 'outlook', address: 'a@b.example', password: FAKE },
      { provider: 'gmail', address: 'a@b.example', password: FAKE, host: 'elsewhere.example' },
      { provider: 'gmail', address: 'b.example', password: FAKE },
      { provider: 'gmail', address: 'a@b.example', password: '' },
      { provider: 'gmail', address: 'a@b.example', password: 'fake\r\nA1 LOGOUT' },
      { ...other, security: 'none' },
      { ...other, host: 'mail.b.example/x' },
    ]],
  ['MailboxPatch', MailboxPatchSchema, [{ password: FAKE }, { password: FAKE, host: 'new.example', port: 993, security: 'tls' }, { backfillDays: 90 }], [{}, { host: 'new.example' }, { backfillDays: 90, port: 993 }, { backfillDays: 31 }, { password: FAKE, address: 'x@y.example' }]],
  ['MailPresetList', MailPresetListSchema,
    [{ items: [{ provider: 'gmail', signInMode: 'password', server: { host: 'imap.b.example', port: 993, security: 'tls' } }, { provider: 'other', signInMode: 'password', server: null }] }],
    [{ items: [{ provider: 'gmail', signInMode: 'password' }] }]],
  ['MailboxDeleteQuery', MailboxDeleteQuerySchema, [{ confirm: 'true' }], [{}, { confirm: 'false' }]],
  ['MailboxDeleted', MailboxDeletedSchema, [{ mailboxId: ID, emailsDeleted: 870 }], [{ mailboxId: ID }]],
  ['MailSignInStart', MailSignInStartSchema, 
    [{ provider: 'outlook', address: ' camille@outlook.example ' }, { provider: 'outlook', mailboxId: ID }],
    [
      { provider: 'outlook' },
      { provider: 'outlook', address: 'outlook.example' },
      { provider: 'outlook', address: 'camille@outlook.example', mailboxId: ID },
      { provider: 'gmail', address: 'camille@gmail.example' },
      { provider: 'outlook', address: 'camille@outlook.example', url: 'https://x.example' },
    ]],
  ['MailSignIn', MailSignInSchema,
    [signIn, { id: ID, state: 'done', mailboxId: ID }, { id: ID, state: 'failed', error: 'cancelled' }, { id: ID, state: 'failed', error: 'imap-disabled' }],
    [
      { ...signIn, authorizeUrl: 'https://login.microsoftonline.com.evil.example/' },
      { ...signIn, authorizeUrl: 'http://login.microsoftonline.com/' },
      { ...signIn, authorizeUrl: 'https://login.microsoftonline.com/common/oauth2/v2.0/logout?x=1' },
      { ...signIn, codeVerifier: 'x' },
      { id: ID, state: 'done', mailboxId: ID, refreshToken: 'x' },
    ]],
  ['Triage', TriageSchema,
    [UNSORTED, newsletter, { ...newsletter, group: 'unsorted' }, { stage: 1, group: 'important', reason: 'sender-always-show', category: null }, { stage: 1, group: 'unsorted', reason: 'shown-by-user', category: 'newsletter' }],
    [
      { ...UNSORTED, group: 'filtered' },
      { ...newsletter, reason: 'Newsletter, it has an unsubscribe header' },
      { ...newsletter, reason: 'sender-never-show' },
      { ...newsletter, group: 'important' },
      { ...newsletter, stage: 2 },
    ]],
  ['Attachment', AttachmentSchema,
    [attachment, { ...attachment, name: null, size: null, statement: null }, { ...attachment, statement: { state: 'failed', importRunId: null, error: 'too-large' } }],
    [{ ...attachment, statement: { state: 'failed', importRunId: null, error: null } }, { ...attachment, statement: { state: 'offered', importRunId: null, error: 'x' } }, { ...attachment, content: 'AAAA' }]],
  ['MailLink', MailLinkSchema, 
    [{ label: null, url: 'https://espace.cabinet.example/a?b=c', host: 'espace.cabinet.example' }, { label: 'bank.example', url: 'https://x.example/', host: 'x.example', mismatch: true }],
    [{ label: 'x', url: 'https://x.example/' }, ...['javascript:alert(1)', 'file:///etc/passwd', 'cabinet.example'].map((url) => ({ label: 'x', url, host: 'x' }))]],
  ['EmailSummary', EmailSummarySchema, [row, { ...row, status: 'gone', triage: newsletter, from: { name: null, address: null } }], [{ ...row, text: 'Hello' }, { ...row, status: 'read' }]],
  ['Email', EmailSchema, [email], [row, { ...email, html: '<p>' }]],
  ['EmailPage', EmailPageSchema, [{ items: [row], total: 1, limit: 100, nextCursor: null }, { items: [row], total: 2, limit: 1, nextCursor: `${T}_${ID}` }], [{ items: [row] }, { items: [], total: 0, limit: 1, offset: 0, nextCursor: null }]],
  ['EmailDetail', EmailDetailSchema, [{ email, contacts: [], imports: [] }, { email, contacts: [contact, contact, contact], imports: [{ index: 0, run, firstDate: '2026-11-01', lastDate: '2026-11-30' }] }], [{ email, contacts: [] }, { email, contacts: [{ ...contact, x: 1 }], imports: [] }]],
  ['EmailQuery', EmailQuerySchema, [{}, { group: 'filtered', status: 'open', mailboxId: ID, limit: '20', cursor: `${T}_${ID}`, since: T }], [{ offset: '40' }, { cursor: '1' }, { cursor: `${T}_${ID}' OR 1` }, { since: 'yesterday' }, { group: 'spam' }, { status: 'gone' }, { limit: '5000' }, { url: 'x' }]],
  ['EmailPatch', EmailPatchSchema, [{ handled: true }], [{}, { handled: 'yes' }]],
  ['EmailCorrection', EmailCorrectionSchema, [{ action: 'show' }, { action: 'hide' }, { action: 'reset' }], [{ action: 'delete' }]],
  ['EmailStatementImport', EmailStatementImportSchema, [{}, { markAsBank: true, answers: { currency: 'EUR' } }], [{ path: '/tmp/x' }, { answers: { currency: 'eur' } }]],
  ['EmailStatementPreview', EmailStatementPreviewSchema,
    [{ profile: { version: 1, hasHeader: true, dateFormat: 'DD/MM/YYYY', decimalSeparator: ',', columns: { date: 'Date', description: ['L'] }, amount: { kind: 'signed', column: 'M', expenses: 'negative' } } }],
    [{}]],
  ['Contact', ContactSchema,
    [contact, { ...contact, kind: 'domain', value: 'ecole.example', override: null, role: 'bank' }],
    [{ ...contact, kind: 'domain' }, { ...contact, value: 'Claire@cabinet.example' }, { ...contact, override: 'sometimes' }, { ...contact, role: 'landlord' }]],
  ['ContactList', ContactListSchema, [{ items: [contact] }], [{ items: [{}] }]],
  ['ContactQuery', ContactQuerySchema, [{}, { all: 'true' }], [{ all: 'maybe' }]],
  ['ContactPut', ContactPutSchema, [{ sender: 'ecole.example', override: 'always-show' }, { sender: 'a@b.example', role: 'bank', emailId: ID }], [{ sender: 'a@b.example' }, { sender: 'two words', role: 'bank' }]],
  ['ContactPatch', ContactPatchSchema, [{ override: null }, { notes: 'My insurer' }], [{}, { value: 'x@y.example' }]],
  ['ImportanceSettings', ImportanceSettingsSchema, [DEFAULT_IMPORTANCE], [{ show: { newsletter: true } }, { show: { ...DEFAULT_IMPORTANCE.show, other: true } }]],
  ['ImportanceSettingsPatch', ImportanceSettingsPatchSchema, [{ show: { newsletter: true } }], [{ show: {} }, {}]],
  ['MailSettings', MailSettingsSchema, [DEFAULT_MAIL_SETTINGS, { backfillDays: 7, microsoftClientId: ID }], [{ backfillDays: 365, microsoftClientId: null }, { backfillDays: 7, microsoftClientId: 'x' }]],
  ['MailSettingsPatch', MailSettingsPatchSchema, [{ backfillDays: 90 }], [{}, { clientSecret: 'x' }]],
  ['MailOverview', MailOverviewSchema, [overview], [{ ...overview, dataMode: 'demo' }]],
  ['Feedback', FeedbackSchema, [feedback, { ...feedback, emailId: null, before: null, sender: 'a.example' }], [{ ...feedback, action: 'because I said so' }]],
  ['Event', EventSchema,
    [
      { type: 'mail.synced', mailboxId: ID, newCount: 2 },
      { type: 'mail.changed', mailboxIds: [ID] },
      { type: 'mailbox.status', mailboxId: ID, status: mailbox.status },
      { type: 'mailbox.status', mailboxId: ID, status: null },
      { type: 'contacts.changed', contactIds: [ID] },
    ],
    [
      { type: 'mail.synced', mailboxId: ID, newCount: 0 },
      { type: 'mail.changed', mailboxIds: ['x'] },
      { type: 'mailbox.status', mailboxId: ID, status: mailbox.status, password: FAKE },
      { type: 'contacts.changed' },
    ]],
]

describe.each(CASES)('%s', (_name, schema, valid, invalid) => {
  it('accepts what is valid and refuses what is not', () => {
    for (const v of valid) expect(schema.safeParse(v).error, JSON.stringify(v)).toBeUndefined()
    for (const v of invalid) expect(schema.safeParse(v).success, JSON.stringify(v)).toBe(false)
  })
})

describe('secrets and the contract', () => {
  const SECRET_NAME = /pass(word|phrase)|secret|token|credential|verifier|api_?key/i
  // Requests only. Nothing that answers a request, and no event, may be added here.
  const WRITE_ONLY = ['MailboxCreateSchema', 'MailboxPatchSchema']

  function fieldNames(schema: z.ZodType): string[] {
    const names: string[] = []
    const walk = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(walk)
      if (typeof node !== 'object' || node === null) return
      for (const [key, value] of Object.entries(node)) {
        if (key === 'properties') names.push(...Object.keys(value as object))
        walk(value)
      }
    }
    walk(z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' }))
    return names
  }
  const schemas = Object.entries(shared).filter((e): e is [string, z.ZodType & (typeof e)[1]] => e[1] instanceof z.ZodType)

  it('no schema but the two requests has a field for one', () => {
    expect(schemas.length).toBeGreaterThan(100)
    expect(fieldNames(MailboxListSchema)).toContain('signInMode')
    const withSecret = schemas.filter(([, s]) => fieldNames(s).some((n) => SECRET_NAME.test(n))).map(([name]) => name)
    expect(withSecret.sort()).toEqual(WRITE_ONLY)
  })

  it.each(['password', 'refreshToken', 'accessToken', 'secret'])('a mailbox with a %s is refused', (field) => {
    expect(MailboxSchema.safeParse({ ...mailbox, [field]: FAKE }).success).toBe(false)
    expect(MailboxSummarySchema.safeParse({ ...summary, [field]: FAKE }).success).toBe(false)
  })

  it('a refused password is not in the error', () => {
    const result = MailboxCreateSchema.safeParse({ provider: 'gmail', address: 'x', password: `${FAKE}\n` })
    expect(result.success).toBe(false)
    expect(JSON.stringify(result.error?.issues)).not.toContain(FAKE)
  })
})

describe('MailHostSchema', () => {
  it.each(['mail.b.example', 'localhost', 'nas', '192.168.1.20', '10.0.0.1', '127.0.0.1', 'xn--cole-9oa.example', '3com.example', '1.2.3.4.example'])('takes %s', (host) => {
    expect(MailHostSchema.parse(host)).toBe(host)
  })
  it.each([
    '', ' ', 'a b', 'https://mail.example', 'mail.example/x', 'mail.example:993', 'user@mail.example', '-a.example', 'a..example', 'mail.example.',
    '2130706433', '127.1', '0x7f.1', '0x7f000001', '256.1.1.1', '1.2.3.4.5', '010.0.0.1', '::1', '[::1]', '/var/run/imap.sock', '..', 'a\r\nb.example', 'mail.example\n', 'mail_1.example', `${'a.'.repeat(130)}example`,
  ])('refuses %j', (host) => {
    expect(MailHostSchema.safeParse(host).success).toBe(false)
  })
})

describe('parseSender', () => {
  it.each([
    [' Claire@Cabinet.Example ', { kind: 'address', value: 'claire@cabinet.example' }],
    ['prénom.nom+x@école.example', { kind: 'address', value: 'prénom.nom+x@école.example' }],
    ['Ecole.example', { kind: 'domain', value: 'ecole.example' }],
    ['@ecole.example', { kind: 'domain', value: 'ecole.example' }],
    ['example', undefined],
    ['', undefined],
    ['@', undefined],
    ['a@b@c.example', undefined],
    ['Claire <claire@cabinet.example>', undefined],
    ['https://ecole.example/x', undefined],
    ['a@.example', undefined],
    [`${'a'.repeat(320)}@b.example`, undefined],
  ])('%j', (input, expected) => expect(parseSender(input)).toEqual(expected))
})

describe('mail routes and errors', () => {
  it('fill both parameters of an attachment route', () => {
    expect(routePath(ROUTES.emailStatementImport, { id: ID, index: '0' })).toBe(`/v1/emails/${ID}/attachments/0/import`)
    expect(new Set(Object.values(ROUTES)).size).toBe(Object.values(ROUTES).length)
  })

  it('have an API error for every reason a mailbox cannot be read', () => {
    for (const code of MAILBOX_ERROR_CODES) expect(API_ERROR_CODES[MAILBOX_API_ERRORS[code]], code).toBeGreaterThanOrEqual(400)
  })
})
