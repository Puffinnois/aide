import { describe, expect, it } from 'vitest'
import { EmailSchema } from '@aide/shared'
import { chooseMailMode } from './mailMode'
import { correctSample, patchSampleSwitches, putSampleContact, removeSampleContact, sampleDetail, sampleEmails, sampleOverview, sampleReminder, sampleRules, setSampleHandled, startSampleMail } from './sampleMail'
import { readSaved } from './store'
import type { Connection } from './coreContext'

const NOW = Date.parse('2026-12-21T14:00:00.000Z')
const AT = '2026-12-21T14:00:00.000Z'
const start = startSampleMail(NOW)
const ids = (mail: typeof start, group: 'important' | 'unsorted' | 'filtered') => sampleEmails(mail, { group }).map((e) => e.id)

describe('the sample mailbox', () => {
  it('answers in the core’s shapes, with invented addresses only', () => {
    const uuid = '00000000-0000-4000-8000-000000000001'
    for (const { id } of start.emails) {
      const email = sampleDetail(start, id)?.email
      EmailSchema.parse({ ...email, id: uuid, mailboxId: uuid })
      expect(email?.from.address).toMatch(/\.example$/)
      for (const l of email?.links ?? []) expect(l.host).toMatch(/\.example$/)
    }
  })

  it('has the three lists, newest first, and the counts that go with them', () => {
    const { toRead, filtered, latestImportant } = sampleOverview(start)
    expect([toRead.important, toRead.unsorted, filtered]).toEqual([ids(start, 'important').length, ids(start, 'unsorted').length, ids(start, 'filtered').length])
    expect(toRead.important + toRead.unsorted + filtered).toBe(start.emails.length)
    expect(latestImportant.map((e) => e.id)).toEqual(ids(start, 'important').slice(0, 3))
    const times = sampleEmails(start).map((e) => e.receivedAt)
    expect(times).toEqual([...times].sort().reverse())
  })

  it('does what the user asks', () => {
    const handled = setSampleHandled(start, 'e2', true)
    expect(sampleOverview(handled).toRead.important).toBe(sampleOverview(start).toRead.important - 1)
    const never = putSampleContact(start, { sender: 'lea.martin@mail.example', override: 'never-show' }, AT)
    expect(sampleDetail(never, 'e6')?.email.triage).toMatchObject({ group: 'filtered', reason: 'sender-never-show' })
    expect(sampleRules(never).find((c) => c.value === 'lea.martin@mail.example')?.name).toBe('Léa Martin')
    expect(sampleDetail(correctSample(never, 'e6', 'show'), 'e6')?.email.triage).toMatchObject({ group: 'unsorted', reason: 'shown-by-user' })
    expect(ids(patchSampleSwitches(start, { newsletter: true }), 'unsorted')).toContain('e10')
    const rule = sampleRules(start).find((c) => c.value === 'aegis-insurance.example')
    expect(ids(removeSampleContact(start, rule?.id ?? ''), 'unsorted')).toContain('e1')
    expect(sampleReminder(start, 'e2')?.dueInDays).toBe(3)
  })
})

describe('the mail mode', () => {
  const connected = { kind: 'connected', status: {} } as Connection
  it('follows the core’s mailboxes, then the choice of the user', () => {
    expect(chooseMailMode(connected, 'live', true)).toBe('live')
    expect(chooseMailMode({ kind: 'unreachable' }, 'live', false)).toBe('live')
    expect(chooseMailMode(connected, 'sample', false)).toBe('empty')
    expect(chooseMailMode(connected, 'sample', true)).toBe('sample')
    expect(chooseMailMode(connected, undefined, true)).toBe('loading')
    expect(chooseMailMode({ kind: 'connecting' }, undefined, true)).toBe('loading')
    expect(chooseMailMode({ kind: 'none' }, undefined, false)).toBe('sample')
  })
})

describe('what an earlier version stored', () => {
  const initial = { reminders: [], dismissed: [] }
  it('keeps the reminders and drops the prototype’s mail state', () => {
    const reminders = [{ id: 'r1', title: 'Call', due: '2026-12-22', done: false }]
    const old = JSON.stringify({ rules: { vip: ['a@b.example'] }, handled: ['e1'], reminders, dismissed: ['a'] })
    expect(readSaved(old, initial)).toEqual({ reminders, dismissed: ['a'] })
    for (const odd of [null, '{', 'null', '{}']) expect(readSaved(odd, initial)).toEqual(initial)
  })
})
