// The contract of every mail route: the token, what is refused, the lists and their pages, the
// rules, the statements, and what each action announces.
import { request } from 'node:http'
import {
  ContactListSchema,
  ContactSchema,
  CsvPreviewResultSchema,
  DEFAULT_IMPORTANCE,
  EmailDetailSchema,
  EmailPageSchema,
  EmailSummarySchema,
  ImportanceSettingsSchema,
  ImportHistoryItemSchema,
  ImportResultSchema,
  ImportRunPageSchema,
  MailOverviewSchema,
  MAX_JSON_BODY_BYTES,
  ROUTES,
  TransactionPageSchema,
  type CsvProfile,
  type EmailPage,
  type EmailSummary,
} from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { caCsv, unknownCsv } from '../../money/import/helpers.js'
import { sixMonthsOfx } from '../../money/api/helpers.js'
import { startServer } from '../connector/helpers.js'
import { uuid } from '../helpers.js'
import { BANK, withFiles } from '../triage/helpers.js'
import { mailCore, mailFrom, NEWSLETTER, path, type MailCore } from './helpers.js'

const PROFILE: CsvProfile = {
  version: 1, delimiter: ';', hasHeader: true, dateFormat: 'DD/MM/YYYY', decimalSeparator: ',',
  columns: { date: 'Jour', description: ['Texte'] }, amount: { kind: 'signed', column: 'Valeur', expenses: 'negative' },
}
const ROWS = [
  { date: '2026-11-03', label: 'LOYER FICTIF', amount: '-800,00' },
  { date: '2026-11-28', label: 'SALAIRE FICTIF', amount: '2000,00' },
]

/** Every mail route: a request that is right but for its ids, and one body it must refuse. */
const CALLS: { method: string; route: string; body?: unknown; wrong?: unknown }[] = [
  { method: 'GET', route: ROUTES.mail },
  { method: 'GET', route: ROUTES.mailPresets },
  { method: 'POST', route: ROUTES.mailSync },
  { method: 'GET', route: ROUTES.mailSettings },
  { method: 'PATCH', route: ROUTES.mailSettings, body: { backfillDays: 30 }, wrong: { backfillDays: 31 } },
  { method: 'GET', route: ROUTES.importanceSettings },
  { method: 'PATCH', route: ROUTES.importanceSettings, body: { show: { newsletter: true } }, wrong: { show: { spam: true } } },
  { method: 'GET', route: ROUTES.mailboxes },
  { method: 'POST', route: ROUTES.mailboxes, wrong: { provider: 'gmail' } },
  { method: 'PATCH', route: ROUTES.mailbox, body: { backfillDays: 7 }, wrong: { host: 'x.example' } },
  { method: 'DELETE', route: `${ROUTES.mailbox}?confirm=true` },
  { method: 'POST', route: ROUTES.mailboxSync },
  { method: 'POST', route: ROUTES.mailSignIns, wrong: { provider: 'gmail', address: 'a@b.example' } },
  { method: 'GET', route: ROUTES.mailSignIn },
  { method: 'DELETE', route: ROUTES.mailSignIn },
  { method: 'GET', route: ROUTES.emails },
  { method: 'GET', route: ROUTES.email },
  { method: 'PATCH', route: ROUTES.email, body: { handled: true }, wrong: { handled: 1 } },
  { method: 'POST', route: ROUTES.emailCorrection, body: { action: 'show' }, wrong: { action: 'delete' } },
  { method: 'POST', route: ROUTES.emailStatementImport, body: {}, wrong: { path: '/etc/passwd' } },
  { method: 'POST', route: ROUTES.emailStatementPreview, body: { profile: PROFILE }, wrong: {} },
  { method: 'POST', route: ROUTES.emailStatementDismiss },
  { method: 'GET', route: ROUTES.contacts },
  { method: 'POST', route: ROUTES.contacts, body: { sender: 'a@b.example', role: 'bank' }, wrong: { sender: 'two words', role: 'bank' } },
  { method: 'PATCH', route: ROUTES.contact, body: { override: null }, wrong: {} },
  { method: 'DELETE', route: ROUTES.contact },
  { method: 'POST', route: ROUTES.importUndo },
]
const fill = (route: string, id: string) => route.replace(':id', id).replace(':index', '0')

describe('every mail route', () => {
  it('is in the list above', () => {
    const own = Object.values(ROUTES).filter((r) => /mail|contacts|importance|undo/.test(r))
    expect([...new Set(CALLS.map((c) => c.route.split('?')[0]))].sort()).toEqual(own.sort())
  })

  it('needs the token, and does nothing without it', async () => {
    const core = await mailCore()
    for (const { method, route, body } of CALLS) {
      for (const headers of [{}, { Authorization: 'Bearer not-the-token-of-this-core' }] as Record<string, string>[]) {
        const res = await fetch(core.base + fill(route, uuid()), { method, headers, ...(body !== undefined && { body: JSON.stringify(body) }) })
        expect(await core.refused(res, 401), `${method} ${route}`).toBe('UNAUTHORIZED')
      }
    }
    expect(await core.get(ROUTES.importanceSettings, ImportanceSettingsSchema)).toEqual(DEFAULT_IMPORTANCE)
    expect((await core.get(ROUTES.contacts, ContactListSchema)).items).toEqual([])
  })

  it('answers 404 for an unknown id, and 400 for one that is not an id', async () => {
    const core = await mailCore()
    for (const { method, route, body } of CALLS.filter((c) => c.route.includes(':id'))) {
      expect(await core.refused(await core.call(method, fill(route, uuid()), body), 404), `${method} ${route}`).toBe('NOT_FOUND')
      for (const id of ['x', encodeURIComponent("1' OR '1'='1"), encodeURIComponent('../status')]) {
        expect(await core.refused(await core.call(method, fill(route, id), body), 400), `${method} ${route}`).toBe('BAD_REQUEST')
      }
    }
    for (const index of ['-1', 'x', '1.5', '99999']) {
      expect(await core.refused(await core.call('POST', path(ROUTES.emailStatementDismiss, uuid(), index)), 400)).toBe('BAD_REQUEST')
    }
  })

  it('refuses a body or a query that is not in the contract', async () => {
    const core = await mailCore()
    for (const { method, route, wrong } of CALLS.filter((c) => c.wrong !== undefined)) {
      expect(await core.refused(await core.call(method, fill(route, uuid()), wrong), 400), `${method} ${route}`).toBe('BAD_REQUEST')
      expect(await core.refused(await core.call(method, fill(route, uuid())), 400), `${method} ${route}`).toBe('BAD_REQUEST')
    }
    for (const query of ['?group=spam', '?limit=0x', '?limit=5000', '?offset=10', '?cursor=abc', '?mailboxId=1', '?since=yesterday', '?group=important&group=filtered', '?password=x']) {
      expect(await core.refused(await core.call('GET', ROUTES.emails + query), 400), query).toBe('BAD_REQUEST')
    }
    expect((await core.call('GET', `${ROUTES.contacts}?all=maybe`)).status).toBe(400)
  })

  it('refuses a body over 64 KiB before reading it', async () => {
    const core = await mailCore()
    for (const { method, route } of CALLS.filter((c) => c.wrong !== undefined)) {
      const status = await new Promise<number>((resolve, reject) => {
        const headers = { Authorization: `Bearer ${core.token}`, 'Content-Type': 'application/json', 'Content-Length': MAX_JSON_BODY_BYTES + 1 }
        const req = request({ host: '127.0.0.1', port: core.port, path: fill(route, uuid()), method, headers }, (res) => {
          res.resume()
          resolve(res.statusCode ?? 0)
          req.destroy()
        })
        req.on('error', (e: NodeJS.ErrnoException) => (e.code === 'EPIPE' || e.code === 'ECONNRESET' ? undefined : reject(e)))
        req.write('{')
      })
      expect(status, `${method} ${route}`).toBe(413)
    }
  })
})

const hour = (h: number) => new Date(Date.UTC(2026, 11, 9, h))
const subjects = (page: EmailPage) => page.items.map((e) => e.subject)

/** A core with one mailbox holding these, one an hour from midnight. */
async function withMail(messages: string[]) {
  const server = await startServer()
  messages.forEach((raw, i) => server.add(raw, { receivedAt: hour(i) }))
  const core = await mailCore()
  const mailbox = await core.added(server)
  await core.socket.flush(core)
  core.socket.clear()
  const emails = (query = '') => core.get(ROUTES.emails + query, EmailPageSchema)
  const bySubject = async (subject: string) => (await emails()).items.find((e) => e.subject === subject) as EmailSummary
  /** What was sent since the last look. */
  const said = async () => {
    await core.socket.flush(core)
    return core.socket.clear()
  }
  return { core, server, mailbox, emails, bySubject, said }
}

describe('the lists', () => {
  it('page newest first, and new mail between two pages neither repeats nor hides one', async () => {
    const { core, server, mailbox, emails } = await withMail(Array.from({ length: 7 }, (_, i) => mailFrom(`P${i} <p${i}@friend.example>`, `M${i}`)))
    const first = await emails('?limit=3&group=unsorted&status=open')
    expect(subjects(first)).toEqual(['M6', 'M5', 'M4'])
    expect(first).toMatchObject({ total: 7, limit: 3 })

    // Newer mail, older mail that only comes now, and one of the first page is handled.
    await core.arrives(server, mailFrom('New <new@friend.example>', 'Newest'), hour(20))
    await core.arrives(server, mailFrom('Late <late@friend.example>', 'Late'), new Date(hour(2).getTime() + 60_000))
    await core.send('PATCH', path(ROUTES.email, first.items[1]?.id as string), { handled: true }, EmailSummarySchema)
    const second = await emails(`?limit=3&group=unsorted&status=open&cursor=${encodeURIComponent(first.nextCursor as string)}`)
    expect(subjects(second)).toEqual(['M3', 'Late', 'M2'])
    expect(second.total).toBe(8)
    const third = await emails(`?limit=3&group=unsorted&status=open&cursor=${encodeURIComponent(second.nextCursor as string)}`)
    expect(subjects(third)).toEqual(['M1', 'M0'])
    expect(third.nextCursor).toBeNull()
    expect(subjects(await emails('?limit=1&status=open'))).toEqual(['Newest'])
    expect(subjects(await emails('?status=handled'))).toEqual(['M5'])
    expect((await emails(`?mailboxId=${mailbox.id}`)).total).toBe(9)
    expect(await emails(`?mailboxId=${uuid()}`)).toMatchObject({ items: [], total: 0, nextCursor: null })
    expect((await emails('?limit=9')).nextCursor).toBeNull()
  })

  it('page through mail received at the same moment without losing one', async () => {
    const server = await startServer()
    for (let i = 0; i < 5; i++) server.add(mailFrom('A <a@friend.example>', `S${i}`), { receivedAt: hour(3) })
    const core = await mailCore()
    await core.added(server)
    const seen: string[] = []
    let cursor: string | null = ''
    while (cursor !== null) {
      const page: EmailPage = await core.get(`${ROUTES.emails}?limit=2${cursor && `&cursor=${encodeURIComponent(cursor)}`}`, EmailPageSchema)
      seen.push(...subjects(page))
      cursor = page.nextCursor
    }
    expect(seen.sort()).toEqual(['S0', 'S1', 'S2', 'S3', 'S4'])
  })

  it('agree with the overview, which has what the Inbox and Today show', async () => {
    const { core, emails } = await withMail([
      mailFrom('Canal <lettre@canal.example>', 'News', NEWSLETTER),
      ...[1, 2, 3, 4].map((n) => mailFrom('Claire <claire@cabinet.example>', `Claire ${n}`)),
      mailFrom('Thomas <thomas@friend.example>', 'Saturday'),
    ])
    await core.send('POST', ROUTES.contacts, { sender: 'claire@cabinet.example', override: 'always-show' }, ContactSchema)
    const overview = await core.get(ROUTES.mail, MailOverviewSchema)
    expect(overview).toMatchObject({
      dataMode: 'live', toRead: { important: 4, unsorted: 1 }, filtered: 1, filteredDays: 30, filteredSince: '2026-11-10T00:00:00.000Z',
      categories: { newsletter: 1, promotion: 0, automated: 0 }, lastEmailAt: '2026-12-09T05:00:00.000Z',
    })
    expect(overview.latestImportant.map((e) => e.subject)).toEqual(['Claire 4', 'Claire 3', 'Claire 2'])
    expect((await emails('?group=important&status=open')).total).toBe(4)
    expect((await emails(`?group=filtered&since=${overview.filteredSince}`)).total).toBe(1)
    expect((await emails('?group=filtered&since=2026-12-09T01:00:00Z')).total).toBe(0)
  })
})

describe('one email', () => {
  it('has its text, its links with their host, its attachments and the rules for its sender', async () => {
    const { core, bySubject } = await withMail([mailFrom('Claire <claire@post.cabinet.example>', 'File')])
    const rule = await core.send('POST', ROUTES.contacts, { sender: 'cabinet.example', override: 'always-show' }, ContactSchema)
    const { id, mailboxId } = await bySubject('File')
    const detail = await core.get(path(ROUTES.email, id), EmailDetailSchema)
    expect(detail).toMatchObject({
      email: {
        id, mailboxId, from: { name: 'Claire', address: 'claire@post.cabinet.example' }, triage: { group: 'important', reason: 'sender-always-show' }, status: 'open',
        text: expect.stringContaining('Secretword text of File'), links: [{ label: null, url: 'https://espace.cabinet.example/file', host: 'espace.cabinet.example' }], attachments: [],
      },
      contacts: [rule],
      imports: [],
    })
  })

  it('is handled and back, once each', async () => {
    const { core, mailbox, bySubject, said } = await withMail([mailFrom('A <a@friend.example>', 'One')])
    const route = path(ROUTES.email, (await bySubject('One')).id)
    const changed = [{ type: 'mail.changed', mailboxIds: [mailbox.id] }]
    expect(await core.send('PATCH', route, { handled: true }, EmailSummarySchema)).toMatchObject({ status: 'handled' })
    expect(await said()).toEqual(changed)
    await core.send('PATCH', route, { handled: true }, EmailSummarySchema)
    expect(await said()).toEqual([])
    expect(await core.send('PATCH', route, { handled: false }, EmailSummarySchema)).toMatchObject({ status: 'open' })
    expect(await said()).toEqual(changed)
  })

  it('is shown anyway, hidden, and sorted again', async () => {
    const { core, mailbox, bySubject, said } = await withMail([mailFrom('Canal <lettre@canal.example>', 'News', NEWSLETTER)])
    const route = path(ROUTES.emailCorrection, (await bySubject('News')).id)
    for (const [action, group, reason] of [['show', 'unsorted', 'shown-by-user'], ['hide', 'filtered', 'hidden-by-user'], ['reset', 'filtered', 'list-unsubscribe']]) {
      expect((await core.send('POST', route, { action }, EmailSummarySchema)).triage).toMatchObject({ group, reason })
      expect(await said()).toEqual([{ type: 'mail.changed', mailboxIds: [mailbox.id] }])
    }
    await core.send('POST', route, { action: 'reset' }, EmailSummarySchema)
    expect(await said()).toEqual([])
  })
})

describe('sender rules and switches', () => {
  it('are set, listed, changed and removed, and the mail follows', async () => {
    const { core, mailbox, bySubject, said } = await withMail([mailFrom('Forum <liste@rando.example>', 'Snow')])
    const { id: emailId } = await bySubject('Snow')
    const group = async () => (await bySubject('Snow')).triage.group
    const moved = { type: 'mail.changed', mailboxIds: [mailbox.id] }

    const rule = await core.send('POST', ROUTES.contacts, { sender: ' Liste@Rando.example ', override: 'never-show', emailId }, ContactSchema)
    expect(rule).toMatchObject({ kind: 'address', value: 'liste@rando.example', name: 'Forum', override: 'never-show', role: null })
    expect(await group()).toBe('filtered')
    expect(await said()).toEqual([{ type: 'contacts.changed', contactIds: [rule.id] }, moved])
    // Pressed twice: nothing more.
    await core.send('POST', ROUTES.contacts, { sender: 'liste@rando.example', override: 'never-show' }, ContactSchema)
    expect(await said()).toEqual([])

    expect(await core.send('PATCH', path(ROUTES.contact, rule.id), { override: 'always-show', name: 'Rando' }, ContactSchema)).toMatchObject({ override: 'always-show', name: 'Rando' })
    expect(await group()).toBe('important')
    await core.send('PATCH', path(ROUTES.contact, rule.id), { override: null, notes: 'The forum' }, ContactSchema)
    expect(await group()).toBe('unsorted')
    // No rule left: known, but not in the list of rules.
    expect((await core.get(ROUTES.contacts, ContactListSchema)).items).toEqual([])
    expect((await core.get(`${ROUTES.contacts}?all=true`, ContactListSchema)).items).toMatchObject([{ id: rule.id, notes: 'The forum' }])
    await said()
    expect((await core.call('DELETE', path(ROUTES.contact, rule.id))).status).toBe(204)
    expect(await said()).toEqual([{ type: 'contacts.changed', contactIds: [rule.id] }])
    expect((await core.call('DELETE', path(ROUTES.contact, rule.id))).status).toBe(404)
    expect((await core.call('POST', ROUTES.contacts, { sender: 'a@b.example', role: 'bank', emailId: uuid() })).status).toBe(404)
  })

  it('a switch moves the mail of its category', async () => {
    const { core, mailbox, emails, said } = await withMail([mailFrom('Canal <lettre@canal.example>', 'News', NEWSLETTER)])
    expect((await emails('?group=filtered')).total).toBe(1)
    expect(await core.send('PATCH', ROUTES.importanceSettings, { show: { newsletter: true } }, ImportanceSettingsSchema)).toEqual({ show: { ...DEFAULT_IMPORTANCE.show, newsletter: true } })
    expect((await emails('?group=filtered')).total).toBe(0)
    expect(await said()).toEqual([{ type: 'mail.changed', mailboxIds: [mailbox.id] }])
    await core.send('PATCH', ROUTES.importanceSettings, { show: { newsletter: true } }, ImportanceSettingsSchema)
    expect(await said()).toEqual([])
  })
})

describe('statements', () => {
  const statement = (name: string, bytes: Uint8Array, id = 'st-1') => withFiles([{ name, bytes, type: 'text/csv' }], { from: BANK, id })
  const imports = (core: MailCore) => core.get(ROUTES.imports, ImportRunPageSchema)

  it('an offered one is imported, shows its figures, and is in the import history with its email; undone, it is offered again', async () => {
    const { core, mailbox, emails, said } = await withMail([statement('Releve.csv', caCsv(ROWS))])
    const [email] = (await emails()).items as [EmailSummary]
    expect(email.attachments).toEqual([{ index: 0, name: 'Releve.csv', type: 'text/csv', size: expect.any(Number), inline: false, statement: { state: 'offered', importRunId: null, error: null } }])

    const result = await core.send('POST', path(ROUTES.emailStatementImport, email.id, 0), { markAsBank: true }, ImportResultSchema)
    if (result.status !== 'imported') expect.fail(result.status)
    const runId = result.run.id
    const state = { state: 'imported', importRunId: runId, error: null, newCount: 2 }
    expect((await emails()).items).toMatchObject([{ triage: { group: 'important', reason: 'sender-bank' }, attachments: [{ statement: state }] }])
    const detail = await core.get(path(ROUTES.email, email.id), EmailDetailSchema)
    expect(detail.email.attachments[0]?.statement).toEqual(state)
    expect(detail.contacts).toMatchObject([{ value: BANK, role: 'bank' }])
    expect(detail.imports).toMatchObject([{ index: 0, run: { id: runId, newCount: 2, knownCount: 0, source: 'email' }, firstDate: '2026-11-03', lastDate: '2026-11-28' }])
    expect((await imports(core)).items).toMatchObject([{ id: runId, filename: 'Releve.csv', undoneAt: null, email: { id: email.id, from: { name: 'Banque Riveline', address: BANK } } }])
    expect(await core.get(path(ROUTES.importRun, runId), ImportHistoryItemSchema)).toMatchObject({ email: { id: email.id } })
    expect((await said()).map((e) => e.type)).toEqual(expect.arrayContaining(['contacts.changed', 'mail.changed', 'import.finished', 'accounts.changed', 'transactions.changed', 'status.changed']))
    expect(await core.refused(await core.call('POST', path(ROUTES.emailStatementImport, email.id, 0), {}), 409)).toBe('CONFLICT')
    expect(await core.refused(await core.call('POST', path(ROUTES.emailStatementDismiss, email.id, 0)), 409)).toBe('CONFLICT')

    const undone = await core.send('POST', path(ROUTES.importUndo, runId), undefined, ImportHistoryItemSchema)
    expect(undone).toMatchObject({ id: runId, undoneAt: expect.any(String), accountIds: [], email: null })
    const events = await said()
    expect(events.map((e) => e.type)).toEqual(expect.arrayContaining(['accounts.changed', 'transactions.changed']))
    expect(events).toContainEqual({ type: 'mail.changed', mailboxIds: [mailbox.id] })
    expect((await core.get(ROUTES.transactions, TransactionPageSchema)).total).toBe(0)
    expect((await emails()).items[0]?.attachments[0]?.statement).toEqual({ state: 'offered', importRunId: null, error: null })
    expect((await imports(core)).items).toMatchObject([{ id: runId, undoneAt: undone.undoneAt, email: null }])
    // Again: the same answer, and nothing to announce.
    expect(await core.send('POST', path(ROUTES.importUndo, runId), undefined, ImportHistoryItemSchema)).toEqual(undone)
    expect(await said()).toEqual([])

    expect((await core.send('POST', path(ROUTES.emailStatementDismiss, email.id, 0), undefined, EmailSummarySchema)).attachments[0]?.statement).toMatchObject({ state: 'dismissed' })
  })

  it('asks about unknown columns, previews an answer, and imports with it', async () => {
    const { core, emails, said } = await withMail([statement('export.csv', unknownCsv(ROWS))])
    const [email] = (await emails()).items as [EmailSummary]
    const [route, preview] = [path(ROUTES.emailStatementImport, email.id, 0), path(ROUTES.emailStatementPreview, email.id, 0)]
    const asked = await core.send('POST', route, {}, ImportResultSchema)
    expect(asked.status).toBe('needs-profile')
    expect((await emails()).items[0]?.attachments[0]?.statement?.state).toBe('needs-answer')
    // What a refused import cannot undo.
    expect(await core.refused(await core.call('POST', path(ROUTES.importUndo, (await imports(core)).items[0]?.id as string)), 409)).toBe('CONFLICT')
    await said()
    expect(await core.send('POST', preview, { profile: PROFILE, currency: 'EUR' }, CsvPreviewResultSchema)).toMatchObject({ status: 'preview' })
    expect(await said()).toEqual([])
    const answers = { currency: 'EUR', newAccount: { name: 'Compte' }, profile: { profile: PROFILE, name: 'Ma banque' } }
    expect(await core.send('POST', route, { answers }, ImportResultSchema)).toMatchObject({ status: 'imported', run: { newCount: 2 } })
  })

  it('says why one cannot be fetched', async () => {
    const { core, server, emails } = await withMail([statement('a.csv', caCsv(ROWS)), statement('b.csv', caCsv(ROWS), 'st-2'), mailFrom('A <a@friend.example>', 'None')])
    const [none, b, a] = (await emails()).items as [EmailSummary, EmailSummary, EmailSummary]
    expect(await core.refused(await core.call('POST', path(ROUTES.emailStatementImport, none.id, 0), {}), 404)).toBe('NOT_FOUND')

    // Another file than the one listed is under that number now.
    server.script('UID FETCH', { reply: 'OK Done', before: [`* 1 FETCH (UID ${server.uids[0]} BODYSTRUCTURE ("TEXT" "PLAIN" NIL NIL NIL "7BIT" 3 1))`] })
    const imported = path(ROUTES.emailStatementImport, a.id, 0)
    expect(await core.refused(await core.call('POST', imported, {}), 409)).toBe('STATEMENT_REFUSED')
    expect((await core.get(path(ROUTES.email, a.id), EmailDetailSchema)).email.attachments[0]?.statement).toEqual({ state: 'failed', importRunId: null, error: 'attachment-changed' })

    // Gone, and asked for before the sync noticed.
    server.script('UID FETCH', { reply: 'OK Done' })
    expect(await core.refused(await core.call('POST', path(ROUTES.emailStatementImport, b.id, 0), {}), 409)).toBe('STATEMENT_GONE')

    await server.close()
    await core.socket.until((e) => e.type === 'mailbox.status' && e.status?.state === 'cannot-connect')
    expect(await core.refused(await core.call('POST', path(ROUTES.emailStatementImport, b.id, 0), {}), 502)).toBe('MAIL_UNREACHABLE')
  })

  it('an uploaded file has no email, and can be undone too', async () => {
    const core = await mailCore()
    await core.upload(sixMonthsOfx(), { filename: 'a.ofx' })
    const [run] = (await imports(core)).items
    expect(run?.email).toBeNull()
    await core.send('POST', path(ROUTES.importUndo, run?.id as string), undefined, ImportHistoryItemSchema)
    expect((await core.get(ROUTES.transactions, TransactionPageSchema)).total).toBe(0)
  })
})
