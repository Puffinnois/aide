// Triage of stored mail, and what the user says of it.
import { describe, expect, it } from 'vitest'
import { newMailbox, T0, uuid } from '../helpers.js'
import { okValue, setup } from './helpers.js'

const NEWS = { triageHeaders: { 'list-unsubscribe': '<https://x.example>' } }
const NEWS_FROM = 'lettre@canal.example'

describe('new mail', () => {
  it('is sorted as it is stored, by its headers, the rules and the switches', () => {
    const s = setup()
    s.mail.setRule({ sender: 'cabinet.example', override: 'always-show' })
    expect(s.triageOf(s.from(NEWS_FROM, NEWS))).toBe('filtered list-unsubscribe')
    expect(s.triageOf(s.from('claire@mail.cabinet.example', NEWS))).toBe('important sender-always-show')
    expect(s.triageOf(s.from('noreply@x.example'))).toBe('unsorted no-reply-address')
    expect(s.triageOf(s.store({ from: { name: null, address: null } }))).toBe('unsorted null')
  })

  it('is sorted at the start when it was not', () => {
    const s = setup()
    const id = s.from(NEWS_FROM, NEWS)
    s.db.prepare(`UPDATE emails SET triage_group = 'unsorted', triage_stage = NULL, triage_reason = NULL, triage_category = NULL`).run()
    s.mail.start()
    expect(s.triageOf(id)).toBe('filtered list-unsubscribe')
    expect(s.events).toEqual([{ type: 'mail.changed', mailboxIds: [s.mailbox.id] }])
    s.mail.start()
    expect(s.events).toHaveLength(1)
  })
})

describe('a rule', () => {
  it('sorts the stored mail of its sender again, once, and says what changed', () => {
    const s = setup()
    const [a, b, other] = [s.from(NEWS_FROM, NEWS), s.from('x@mail.canal.example'), s.from('x@notcanal.example')]
    const contact = okValue(s.mail.setRule({ sender: '@Canal.example', override: 'never-show', emailId: b }))
    expect([a, b, other].map(s.triageOf)).toEqual(['filtered sender-never-show', 'filtered sender-never-show', 'unsorted null'])
    expect(contact).toMatchObject({ kind: 'domain', value: 'canal.example', name: null })
    expect(s.events).toEqual([{ type: 'contacts.changed', contactIds: [contact.id] }, { type: 'mail.changed', mailboxIds: [s.mailbox.id] }])
    expect(s.feedback.list()).toMatchObject([{ action: 'never-show-sender', emailId: b, contactId: contact.id, sender: 'canal.example', before: { group: 'unsorted', reason: null } }])

    // Said twice, it is said once.
    s.events.length = 0
    expect(okValue(s.mail.setRule({ sender: 'canal.example', override: 'never-show' }))).toEqual(contact)
    expect(s.events).toEqual([])
    expect(s.feedback.list()).toHaveLength(1)

    // The address over the domain, then without its rule again.
    const own = okValue(s.mail.setRule({ sender: NEWS_FROM, override: 'always-show', emailId: a }))
    expect(own.name).toBe('Someone')
    expect([a, b].map(s.triageOf)).toEqual(['important sender-always-show', 'filtered sender-never-show'])
    s.events.length = 0
    expect(okValue(s.mail.removeContact(own.id))).toBeNull()
    expect(s.triageOf(a)).toBe('filtered sender-never-show')
    expect(s.events).toEqual([{ type: 'contacts.changed', contactIds: [own.id] }, { type: 'mail.changed', mailboxIds: [s.mailbox.id] }])
    okValue(s.mail.updateContact(contact.id, { override: null }))
    expect([a, b].map(s.triageOf)).toEqual(['filtered list-unsubscribe', 'unsorted null'])
    expect(s.feedback.list().map((f) => [f.action, f.sender])).toEqual([
      ['clear-sender-override', 'canal.example'], ['clear-sender-override', NEWS_FROM], ['always-show-sender', NEWS_FROM], ['never-show-sender', 'canal.example'],
    ])
  })

  it('marks a bank and takes it back', () => {
    const s = setup()
    const id = s.from('r@banque.example')
    const contact = okValue(s.mail.setRule({ sender: 'r@banque.example', role: 'bank', name: 'Banque' }))
    expect([s.triageOf(id), contact.name]).toEqual(['important sender-bank', 'Banque'])
    s.mail.updateContact(contact.id, { role: null })
    expect(s.triageOf(id)).toBe('unsorted null')
    expect(s.feedback.list().map((f) => f.action)).toEqual(['unmark-bank', 'mark-bank'])
    // A note is no rule: no feedback, no mail sorted.
    s.events.length = 0
    s.mail.updateContact(contact.id, { notes: 'x' })
    expect(s.events).toEqual([{ type: 'contacts.changed', contactIds: [contact.id] }])
    expect(s.feedback.list()).toHaveLength(2)
  })

  it('refuses what is not there', () => {
    const s = setup()
    expect(s.mail.setRule({ sender: 'not a sender', override: 'never-show' })).toMatchObject({ ok: false, reason: 'invalid' })
    expect(s.mail.setRule({ sender: 'a@b.example', override: 'never-show', emailId: uuid() })).toMatchObject({ reason: 'not-found' })
    expect(s.mail.updateContact(uuid(), { override: null })).toMatchObject({ reason: 'not-found' })
    expect(s.mail.removeContact(uuid())).toMatchObject({ reason: 'not-found' })
    expect(s.mail.correct(uuid(), 'show')).toMatchObject({ reason: 'not-found' })
    expect(s.mail.setHandled(uuid(), true)).toMatchObject({ reason: 'not-found' })
    expect([s.events, s.feedback.list(), s.contacts.list()]).toEqual([[], [], []])
  })
})

describe('a correction of one message', () => {
  it('is recorded with what it replaced, and withdrawn', () => {
    const s = setup()
    const [id, other] = [s.from(NEWS_FROM, NEWS), s.from(NEWS_FROM, NEWS)]
    expect(okValue(s.mail.correct(id, 'show')).triage).toEqual({ stage: 1, group: 'unsorted', reason: 'shown-by-user', category: 'newsletter' })
    expect(s.triageOf(other)).toBe('filtered list-unsubscribe')
    s.mail.correct(id, 'show')
    s.mail.correct(id, 'hide')
    expect(s.triageOf(id)).toBe('filtered hidden-by-user')
    s.mail.correct(id, 'reset')
    s.mail.correct(id, 'reset')
    expect(s.triageOf(id)).toBe('filtered list-unsubscribe')
    expect(s.feedback.list().map((f) => [f.action, f.emailId, f.sender, f.before?.reason])).toEqual([
      ['reset-email', id, NEWS_FROM, 'hidden-by-user'], ['hide-email', id, NEWS_FROM, 'shown-by-user'], ['show-email', id, NEWS_FROM, 'list-unsubscribe'],
    ])
    expect(s.events).toHaveLength(3)
  })

  it('is kept when a rule, a switch or a start sorts the mail again', () => {
    const s = setup()
    const [shown, hidden, plain] = [s.from(NEWS_FROM, NEWS), s.from(NEWS_FROM, NEWS), s.from(NEWS_FROM, NEWS)]
    s.mail.correct(shown, 'show')
    s.mail.correct(hidden, 'hide')
    const all = () => [shown, hidden, plain].map(s.triageOf)
    const rule = okValue(s.mail.setRule({ sender: NEWS_FROM, override: 'never-show' }))
    expect(all()).toEqual(['unsorted shown-by-user', 'filtered hidden-by-user', 'filtered sender-never-show'])
    s.mail.updateContact(rule.id, { override: 'always-show' })
    expect(all()).toEqual(['important shown-by-user', 'filtered hidden-by-user', 'important sender-always-show'])
    s.mail.removeContact(rule.id)
    s.mail.updateImportance({ show: { newsletter: true } })
    s.mail.start()
    expect(all()).toEqual(['unsorted shown-by-user', 'filtered hidden-by-user', 'unsorted list-unsubscribe'])
  })

  it('gives way to the opposite rule set from that very message', () => {
    const s = setup()
    const [a, b] = [s.from(NEWS_FROM), s.from(NEWS_FROM)]
    s.mail.correct(a, 'hide')
    s.mail.correct(b, 'hide')
    s.mail.setRule({ sender: NEWS_FROM, override: 'always-show', emailId: a })
    expect([a, b].map(s.triageOf)).toEqual(['important sender-always-show', 'filtered hidden-by-user'])
    s.mail.correct(a, 'show')
    s.mail.setRule({ sender: NEWS_FROM, override: 'never-show', emailId: a })
    expect(s.triageOf(a)).toBe('filtered sender-never-show')
  })
})

it('marks as handled and back, with an event only for a change', () => {
  const s = setup()
  const id = s.from('a@b.example')
  expect(okValue(s.mail.setHandled(id, true)).status).toBe('handled')
  s.mail.setHandled(id, true)
  expect(okValue(s.mail.setHandled(id, false)).status).toBe('open')
  expect(s.events).toEqual(Array.from({ length: 2 }, () => ({ type: 'mail.changed', mailboxIds: [s.mailbox.id] })))
})

it('sorts 10,000 emails of two mailboxes again when a switch changes, in one go', () => {
  const s = setup()
  const second = s.mailboxes.create(newMailbox({ address: 'b@atelier.example' }), T0)
  s.db.transaction(() => {
    for (let i = 0; i < 10_000; i++) {
      const fields = i % 2 === 0 ? NEWS : { triageHeaders: { 'list-id': `List <l${i}.example>`, precedence: 'list' } }
      s.emails.insert({ mailboxId: i % 4 < 2 ? s.mailbox.id : second.id, uidValidity: 9, uid: i + 1, messageId: null, from: { name: null, address: `a${i}@d${i % 500}.example` }, subject: '', sentAt: null, receivedAt: T0, text: 'x', ...fields }, T0)
    }
    for (let i = 0; i < 200; i++) s.contacts.put({ kind: 'domain', value: `d${i}.example` }, { override: 'always-show' }, T0)
  })()
  s.mail.start()
  s.events.length = 0
  const began = performance.now()
  expect(s.mail.updateImportance({ show: { newsletter: true } })).toEqual({ show: { newsletter: true, promotion: false, automated: true } })
  const took = performance.now() - began
  expect(took).toBeLessThan(5000)
  expect(s.emails.count({ group: 'filtered' })).toBe(0)
  expect(s.emails.count({ group: 'important' })).toBe(4000)
  expect(s.events).toEqual([{ type: 'mail.changed', mailboxIds: expect.arrayContaining([s.mailbox.id, second.id]) }])
})
