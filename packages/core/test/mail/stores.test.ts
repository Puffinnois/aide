import { MAIL_LIMITS, type Triage } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import { createMoneyStores } from '../../src/money/stores/index.js'
import { mailStores, newEmail, newMailbox, T0, T1, T2, uuid } from './helpers.js'

const NEWSLETTER: Triage = { stage: 0, group: 'filtered', reason: 'list-unsubscribe', category: 'newsletter' }
const ALWAYS: Triage = { stage: 1, group: 'important', reason: 'sender-always-show', category: null }

function setup() {
  const s = mailStores()
  const mailbox = s.mailboxes.create(newMailbox(), T0)
  return { ...s, mailbox, money: createMoneyStores(s.db) }
}

describe('MailboxStore', () => {
  it('creates, finds by address whatever its case, and lists', () => {
    const s = setup()
    expect(s.mailbox).toMatchObject({
      address: 'camille@atelier.example',
      status: { state: 'syncing', lastSyncedAt: null, progress: null },
      emailCount: 0,
      lastEmailAt: null,
      createdAt: T0,
    })
    expect(s.mailboxes.findByAddress('Camille@Atelier.example')?.id).toBe(s.mailbox.id)
    expect(() => s.mailboxes.create(newMailbox({ address: 'CAMILLE@atelier.example' }), T1)).toThrow(/UNIQUE/)
    const second = s.mailboxes.create(newMailbox({ provider: 'outlook', address: 'b@atelier.example', signInMode: 'oauth' }), T1)
    expect(s.mailboxes.list().map((m) => m.id)).toEqual([s.mailbox.id, second.id])
    expect(s.mailboxes.count()).toBe(2)
    expect(s.mailboxes.get(uuid())).toBeUndefined()
  })

  it('keeps each state as it was given', () => {
    const s = setup()
    for (const status of [
      { state: 'syncing', lastSyncedAt: null, progress: { done: 320, total: 870 } },
      { state: 'up-to-date', lastSyncedAt: T1 },
      { state: 'sign-in-needed', lastSyncedAt: T1, error: 'wrong-password' },
      { state: 'cannot-connect', lastSyncedAt: T1, error: 'unreachable', retryAt: T2 },
      { state: 'syncing', lastSyncedAt: T1, progress: null },
    ] as const) {
      expect(s.mailboxes.setStatus(s.mailbox.id, status)?.status).toEqual(status)
    }
    expect(s.mailboxes.get(s.mailbox.id)?.updatedAt).toBe(T0)
    expect(s.mailboxes.setStatus(uuid(), { state: 'up-to-date', lastSyncedAt: T1 })).toBeUndefined()
  })

  it('keeps the cursor, and the end of the first read', () => {
    const s = setup()
    expect(s.mailboxes.cursor(s.mailbox.id)).toBeUndefined()
    s.mailboxes.setCursor(s.mailbox.id, { uidValidity: 4294967295, lastUid: 0 })
    expect(s.mailboxes.cursor(s.mailbox.id)).toEqual({ uidValidity: 4294967295, lastUid: 0 })
    expect(s.mailboxes.backfilledAt(s.mailbox.id)).toBeNull()
    s.mailboxes.setBackfilled(s.mailbox.id, T1)
    expect(s.mailboxes.backfilledAt(s.mailbox.id)).toBe(T1)
    s.mailboxes.setBackfilled(s.mailbox.id, null)
    expect(s.mailboxes.backfilledAt(s.mailbox.id)).toBeNull()
  })

  it('changes the server fields given', () => {
    const s = setup()
    expect(s.mailboxes.update(s.mailbox.id, { port: 143, security: 'starttls' }, T1)).toMatchObject({
      host: 'mail.atelier.example',
      port: 143,
      security: 'starttls',
      updatedAt: T1,
    })
  })

  it('takes its mail and cursor with it, and leaves rules, feedback, imports and other mailboxes', () => {
    const s = setup()
    const other = s.mailboxes.create(newMailbox({ address: 'b@atelier.example' }), T0)
    const run = s.money.importRuns.record({ source: 'email', filename: 'r.csv' }, { status: 'succeeded' }, T0, T0)
    const statement = { state: 'imported', importRunId: run.id, error: null } as const
    const email = s.emails.insert(newEmail(s.mailbox.id, { attachments: [{ part: '2', name: 'r.csv', type: 'text/csv', size: 1, statement }] }), T0)
    s.emails.insert(newEmail(s.mailbox.id), T0)
    const kept = s.emails.insert(newEmail(other.id), T0)
    const contact = s.contacts.put({ kind: 'address', value: 'claire@cabinet.example' }, { override: 'always-show' }, T0)
    s.feedback.add({ action: 'always-show-sender', emailId: email, contactId: contact.id, sender: contact.value }, T0)

    expect(s.mailboxes.get(s.mailbox.id)?.emailCount).toBe(2)
    expect(s.mailboxes.delete(s.mailbox.id)).toEqual({ emailsDeleted: 2 })
    expect(s.mailboxes.delete(s.mailbox.id)).toBeUndefined()
    expect(s.db.prepare('SELECT id FROM emails').pluck().all()).toEqual([kept])
    expect(s.db.prepare('SELECT count(*) FROM email_attachments').pluck().get()).toBe(0)
    expect(s.mailboxes.cursor(s.mailbox.id)).toBeUndefined()
    expect(s.contacts.list()).toHaveLength(1)
    expect(s.feedback.list()).toMatchObject([{ emailId: null, contactId: contact.id, sender: 'claire@cabinet.example' }])
    expect(s.money.importRuns.get(run.id)?.status).toBe('succeeded')
    expect(s.db.pragma('foreign_key_check')).toEqual([])
  })
})

describe('EmailStore', () => {
  it('stores a message and reads it back', () => {
    const s = setup()
    const id = s.emails.insert(
      newEmail(s.mailbox.id, {
        messageId: '<a@cabinet.example>',
        to: [{ name: null, address: 'camille@atelier.example' }],
        links: [{ label: ' Client\n area ', url: 'https://espace.cabinet.example/x' }, { label: 'bad', url: 'javascript:alert(1)' }],
        attachments: [
          { part: '2', name: 'Mandate.pdf', type: 'Application/PDF', size: 184_000, inline: false },
          { part: '1.2', name: 'logo.png', type: 'image/png', size: 8, inline: true },
          { part: '3', name: null, type: 'text/csv', size: null, statement: { state: 'offered', importRunId: null, error: null } },
        ],
      }),
      T1,
    )
    expect(s.emails.get(id)).toEqual({
      id,
      mailboxId: s.mailbox.id,
      messageId: '<a@cabinet.example>',
      from: { name: 'Claire Exemple', address: 'claire@cabinet.example' },
      to: [{ name: null, address: 'camille@atelier.example' }],
      cc: [],
      subject: 'Two documents missing',
      sentAt: '2026-12-10T07:59:00.000Z',
      receivedAt: '2026-12-10T08:00:00.000Z',
      snippet: 'Hello, I still need two documents.',
      text: 'Hello,\n\nI still need two documents.',
      textTruncated: false,
      links: [{ label: 'Client area', url: 'https://espace.cabinet.example/x', host: 'espace.cabinet.example' }],
      attachments: [
        { index: 0, name: 'Mandate.pdf', type: 'application/pdf', size: 184_000, inline: false, statement: null },
        { index: 1, name: 'logo.png', type: 'image/png', size: 8, inline: true, statement: null },
        { index: 2, name: null, type: 'text/csv', size: null, inline: false, statement: { state: 'offered', importRunId: null, error: null } },
      ],
      triage: { stage: null, group: 'unsorted', reason: null, category: null },
      status: 'open',
    })
    expect(s.emails.get(uuid())).toBeUndefined()
    const chosen = s.emails.insert(newEmail(s.mailbox.id, { snippet: 'The line\nthat counts', links: [{ label: 'bank.example', url: 'https://x.example/', mismatch: true }] }), T1)
    expect(s.emails.get(chosen)).toMatchObject({ snippet: 'The line that counts', links: [{ label: 'bank.example', url: 'https://x.example/', host: 'x.example', mismatch: true }] })
  })

  it('cuts the text at 256 KiB, between two characters', () => {
    const s = setup()
    const exact = s.emails.insert(newEmail(s.mailbox.id, { text: 'x'.repeat(MAIL_LIMITS.textBytes) }), T0)
    expect(s.emails.get(exact)).toMatchObject({ textTruncated: false })
    // 3 bytes each: 262144 is not a multiple of 3, so the last one that starts inside is dropped.
    const long = s.emails.get(s.emails.insert(newEmail(s.mailbox.id, { text: '€'.repeat(100_000) }), T0))
    expect(long?.textTruncated).toBe(true)
    expect(long?.text).toBe('€'.repeat(87_381))
    const emoji = s.emails.get(s.emails.insert(newEmail(s.mailbox.id, { text: 'xx' + '😀'.repeat(70_000) }), T0))
    expect(emoji?.text).toBe('xx' + '😀'.repeat(65_535))
    expect(s.emails.get(s.emails.insert(newEmail(s.mailbox.id, { textTruncated: true }), T0))?.textTruncated).toBe(true)
  })

  it('stores and reads back whatever a sender wrote', () => {
    const s = setup()
    const huge = '\u0000\n😀'.repeat(20_000)
    const odd = { name: huge, address: huge }
    const id = s.emails.insert(
      newEmail(s.mailbox.id, {
        messageId: huge,
        from: odd,
        to: Array.from({ length: 500 }, () => odd),
        subject: huge,
        text: `\u0000 lone \ud800 ${huge}`,
        links: Array.from({ length: 500 }, () => ({ label: huge, url: 'https://a.example/' })),
        attachments: Array.from({ length: 500 }, () => ({ part: null, name: huge, type: huge, size: 1 })),
        triageHeaders: { 'list-id': huge },
        sentAt: null,
      }),
      T0,
    )
    const email = s.emails.get(id)
    expect(email).toMatchObject({ messageId: null, textTruncated: false })
    expect(email?.to).toHaveLength(MAIL_LIMITS.recipients)
    expect(email?.links).toHaveLength(MAIL_LIMITS.links)
    expect(email?.attachments).toHaveLength(MAIL_LIMITS.attachments)
    expect(s.emails.list()).toHaveLength(1)
    const empty = s.emails.insert(newEmail(s.mailbox.id, { messageId: ' ', from: { name: '', address: '' }, subject: '', text: '' }), T0)
    expect(s.emails.get(empty)).toMatchObject({ messageId: null, from: { name: null, address: null }, subject: '', snippet: '' })
  })

  it('lists by group, mailbox and status, newest first, without the ones that are gone', () => {
    const s = setup()
    const other = s.mailboxes.create(newMailbox({ address: 'b@atelier.example' }), T0)
    const add = (mailboxId: string, receivedAt: string, triage?: Triage, uid = 0) =>
      s.emails.insert(newEmail(mailboxId, { receivedAt, ...(triage && { triage }), ...(uid && { uid, uidValidity: 9 }) }), T0)
    // Written with and without milliseconds: they still sort by time.
    const a = add(s.mailbox.id, '2026-12-10T08:00:00Z')
    const b = add(other.id, '2026-12-10T08:00:00.500Z')
    const c = add(s.mailbox.id, '2026-12-09T08:00:00Z', NEWSLETTER)
    const d = add(s.mailbox.id, '2026-12-11T08:00:00Z', ALWAYS)
    add(s.mailbox.id, '2026-12-12T08:00:00Z', ALWAYS, 50)
    expect(s.emails.markGone(s.mailbox.id, 9, [50, 51], T1)).toBe(1)
    expect(s.emails.markGone(s.mailbox.id, 9, [50], T2)).toBe(0)

    const ids = (...args: Parameters<typeof s.emails.list>) => s.emails.list(...args).map((e) => e.id)
    expect(ids()).toEqual([d, b, a, c])
    expect(ids({}, { limit: 2, after: { receivedAt: '2026-12-11T08:00:00Z', id: d } })).toEqual([b, a])
    expect(ids({ since: '2026-12-10T08:00:00Z' })).toEqual([d, b, a])
    expect(ids({ group: 'unsorted' })).toEqual([b, a])
    expect(ids({ group: 'unsorted', mailboxId: other.id })).toEqual([b])
    expect(s.emails.setHandled(a, true, T1)).toBe(true)
    expect(ids({ status: 'handled' })).toEqual([a])
    expect(ids({ group: 'unsorted', status: 'open' })).toEqual([b])
    expect(s.emails.get(a)?.status).toBe('handled')
    expect(s.emails.setHandled(a, true, T2)).toBe(true)
    expect(s.db.prepare('SELECT handled_at FROM emails WHERE id = ?').pluck().get(a)).toBe(T1)

    expect(s.emails.count({ group: 'important' })).toBe(1)
    expect(s.emails.counts('2026-12-01T00:00:00Z')).toEqual({
      toRead: { important: 1, unsorted: 1 },
      filtered: 1,
      categories: { newsletter: 1, promotion: 0, automated: 0 },
    })
    expect(s.emails.counts('2026-12-10T00:00:00Z')).toMatchObject({ filtered: 0, categories: { newsletter: 0 } })
    expect(s.emails.setHandled(a, false, T2)).toBe(true)
    expect(s.emails.get(a)?.status).toBe('open')
    expect(s.emails.setHandled(uuid(), true, T2)).toBe(false)
  })

  it('refuses a UID twice, and finds a message again under a new UID validity', () => {
    const s = setup()
    const message = { messageId: '<same@cabinet.example>', sentAt: '2026-12-10T07:59:00Z' }
    const first = s.emails.insert(newEmail(s.mailbox.id, { ...message, uidValidity: 1, uid: 10 }), T0)
    expect(() => s.emails.insert(newEmail(s.mailbox.id, { uidValidity: 1, uid: 10 }), T0)).toThrow(/UNIQUE/)
    // A second copy of the same message in the same inbox.
    const copy = s.emails.insert(newEmail(s.mailbox.id, { ...message, uidValidity: 1, uid: 11 }), T0)
    expect(s.emails.uids(s.mailbox.id, 1)).toEqual([10, 11])
    s.emails.markGone(s.mailbox.id, 1, [10], T1)

    expect(s.emails.findMoved(s.mailbox.id, { ...message, sentAt: T2 }, 2)).toBeUndefined()
    expect(s.emails.findMoved(uuid(), message, 2)).toBeUndefined()
    // The copy still in the inbox first, then the one that had left it.
    expect(s.emails.findMoved(s.mailbox.id, message, 2)).toBe(copy)
    s.emails.move(copy, { uidValidity: 2, uid: 2 })
    expect(s.emails.findMoved(s.mailbox.id, message, 2)).toBe(first)
    s.emails.move(first, { uidValidity: 2, uid: 1 })
    expect(s.emails.get(first)?.status).toBe('open')
    expect(s.emails.findMoved(s.mailbox.id, message, 2)).toBeUndefined()
    expect(s.emails.uids(s.mailbox.id, 1)).toEqual([])
  })

  it('gives triage what it needs to run again, by email, sender or all', () => {
    const s = setup()
    const a = s.emails.insert(newEmail(s.mailbox.id, { triageHeaders: { 'list-id': '<l.example>' } }), T0)
    const b = s.emails.insert(newEmail(s.mailbox.id, { from: { name: null, address: 'x@other.example' } }), T0)
    expect(s.emails.triageInputs({ id: a })).toEqual([
      {
        id: a,
        mailboxId: s.mailbox.id,
        fromAddress: 'claire@cabinet.example',
        headers: { 'list-id': '<l.example>' },
        triage: { stage: null, group: 'unsorted', reason: null, category: null },
      },
    ])
    const ids = (of: Parameters<typeof s.emails.triageInputs>[0]) => s.emails.triageInputs(of).map((i) => i.id)
    expect(ids({ sender: { kind: 'address', value: 'x@other.example' } })).toEqual([b])
    expect(ids({ sender: { kind: 'domain', value: 'cabinet.example' } })).toEqual([a])
    expect(ids('all').sort()).toEqual([a, b].sort())
    expect(s.emails.setTriage(a, NEWSLETTER)).toBe(true)
    expect(s.emails.get(a)?.triage).toEqual(NEWSLETTER)
    expect(s.emails.setTriage(uuid(), NEWSLETTER)).toBe(false)
    expect(() => s.emails.setTriage(a, { ...NEWSLETTER, reason: 'made up' } as unknown as Triage)).toThrow()
  })

  it('follows a statement attachment to its import, both ways', () => {
    const s = setup()
    const run = s.money.importRuns.record({ source: 'email', filename: 'r.csv' }, { status: 'succeeded', newCount: 38 }, T0, T0)
    const pending = { state: 'pending', importRunId: null, error: null } as const
    const id = s.emails.insert(
      newEmail(s.mailbox.id, {
        uidValidity: 3,
        uid: 77,
        attachments: [
          { part: '2', name: 'cgv.pdf', type: 'application/pdf', size: 5 },
          { part: '3', name: 'r.csv', type: 'text/csv', size: 14_000, statement: pending },
        ],
      }),
      T0,
    )
    const ref = { emailId: id, mailboxId: s.mailbox.id, uidValidity: 3, uid: 77, index: 1, part: '3', name: 'r.csv', size: 14_000 }
    expect(s.emails.pendingStatements(s.mailbox.id)).toEqual([ref])
    expect(s.emails.statementRef(id, 1)).toEqual(ref)
    expect(s.emails.statementRef(id, 2)).toBeUndefined()

    expect(s.emails.setStatement(id, 1, { state: 'imported', importRunId: run.id, error: null })).toBe(true)
    expect(s.emails.pendingStatements(s.mailbox.id)).toEqual([])
    expect(s.emails.sourcesOf([run.id, uuid()])).toEqual([
      { importRunId: run.id, emailId: id, from: { name: 'Claire Exemple', address: 'claire@cabinet.example' } },
    ])
    s.db.prepare('DELETE FROM import_runs').run()
    expect(s.emails.get(id)?.attachments[1]?.statement).toEqual({ state: 'imported', importRunId: null, error: null })
    expect(s.emails.setStatement(id, 1, { state: 'failed', importRunId: null, error: 'too-large' })).toBe(true)
    expect(s.emails.get(id)?.attachments[1]?.statement?.error).toBe('too-large')
    expect(s.emails.setStatement(id, 9, null)).toBe(false)
  })
})

describe('ContactStore', () => {
  it('keeps one contact per sender, and the fields left out', () => {
    const s = setup()
    const sender = { kind: 'address', value: 'releves@banque.example' } as const
    const first = s.contacts.put(sender, { role: 'bank', name: 'Banque Exemple' }, T0)
    expect(first).toMatchObject({ override: null, role: 'bank', notes: null })
    const again = s.contacts.put(sender, { override: 'always-show' }, T1)
    expect(again).toMatchObject({ id: first.id, override: 'always-show', role: 'bank', name: 'Banque Exemple', createdAt: T0, updatedAt: T1 })
    expect(s.contacts.update(first.id, { role: null, override: null }, T2)).toMatchObject({ override: null, role: null })
    expect(s.contacts.list()).toHaveLength(1)
    expect(s.contacts.list({ rules: true })).toEqual([])
    expect(s.contacts.update(uuid(), {}, T2)).toBeUndefined()
    expect(s.contacts.delete(first.id)).toBe(true)
    expect(s.contacts.find(sender)).toBeUndefined()
  })

  it('finds what applies to an address: its own contact, then its domain', () => {
    const s = setup()
    s.contacts.put({ kind: 'domain', value: 'ecole.example' }, { override: 'always-show' }, T0)
    s.contacts.put({ kind: 'address', value: 'pub@ecole.example' }, { override: 'never-show' }, T0)
    expect(s.contacts.forAddress('Pub@Ecole.example').map((c) => c.value)).toEqual(['pub@ecole.example', 'ecole.example'])
    expect(s.contacts.forAddress('a@ecole.example').map((c) => c.value)).toEqual(['ecole.example'])
    expect(s.contacts.forAddress('a@other.example')).toEqual([])
    expect(s.contacts.forAddress(null)).toEqual([])
  })

  it('takes a domain with the domains under it, the longest first, and no look-alike', () => {
    const s = setup()
    s.contacts.put({ kind: 'domain', value: 'example.org' }, { override: 'never-show' }, T0)
    s.contacts.put({ kind: 'domain', value: 'mail.example.org' }, { override: 'always-show' }, T0)
    s.contacts.put({ kind: 'address', value: 'a@mail.example.org' }, { role: 'bank' }, T0)
    const values = (address: string) => s.contacts.forAddress(address).map((c) => c.value)
    expect(values('A@Mail.Example.org')).toEqual(['a@mail.example.org', 'mail.example.org', 'example.org'])
    expect(values('b@x.mail.example.org')).toEqual(['mail.example.org', 'example.org'])
    expect(values('b@example.org')).toEqual(['example.org'])
    for (const other of ['b@notexample.org', 'b@example.org.evil.example', 'example.org@evil.example', 'b@org']) expect(values(other), other).toEqual([])

    // The same way round: the mail a domain's rule is about.
    const add = (address: string) => s.emails.insert(newEmail(s.mailbox.id, { from: { name: null, address } }), T0)
    const [own, under] = [add('a@example.org'), add('a@x.example.org')]
    for (const other of ['a@notexample.org', 'a@example.org.evil.example', 'a@xexample.org']) add(other)
    const found = s.emails.triageInputs({ sender: { kind: 'domain', value: 'example.org' } }).map((i) => i.id)
    expect(found.sort()).toEqual([own, under].sort())
  })
})

describe('FeedbackStore and MailSettingsStore', () => {
  it('records corrections, newest first, and outlives a deleted contact', () => {
    const s = setup()
    const email = s.emails.insert(newEmail(s.mailbox.id), T0)
    const contact = s.contacts.put({ kind: 'domain', value: 'a.example' }, { override: 'never-show' }, T0)
    s.feedback.add({ action: 'show-email', emailId: email, before: NEWSLETTER }, T0)
    s.feedback.add({ action: 'never-show-sender', contactId: contact.id, sender: 'a.example' }, T1)
    s.contacts.delete(contact.id)
    expect(s.feedback.list()).toMatchObject([
      { action: 'never-show-sender', contactId: null, sender: 'a.example', before: null },
      { action: 'show-email', emailId: email, before: NEWSLETTER },
    ])
    expect(s.feedback.list({ limit: 1 })).toHaveLength(1)
    expect(() => s.feedback.add({ action: 'show-email', emailId: uuid() }, T0)).toThrow(/FOREIGN KEY/)
  })

  it('starts from the defaults and changes one switch at a time', () => {
    const s = setup()
    expect(s.settings.importance()).toEqual({ show: { newsletter: false, promotion: false, automated: true } })
    expect(s.settings.updateImportance({ show: { newsletter: true, automated: undefined } }, T0)).toEqual({
      show: { newsletter: true, promotion: false, automated: true },
    })
    expect(s.settings.importance().show.newsletter).toBe(true)
    expect(s.settings.mail()).toEqual({ backfillDays: 30, microsoftClientId: null })
    s.settings.updateMail({ backfillDays: 90 }, T0)
    expect(s.settings.mail()).toEqual({ backfillDays: 90, microsoftClientId: null })
  })
})
