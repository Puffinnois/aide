import { describe, expect, it } from 'vitest'
import { AlertListSchema, RecurringListSchema, type Recurring } from '@aide/shared'
import type { EmailSummary, MailboxStatus } from '@aide/shared'
import { i18n } from '../i18n'
import { attentionAlerts, comingUp, mailboxRow, mailBrief, mailRow, openAlertCount } from './todayModel'
import type { Reminder } from './types'
import * as rec from './testdata/recorded'

const alerts = AlertListSchema.parse(rec.alerts).items
const series = RecurringListSchema.parse(rec.recurring).items
const base = series[0]

const make = (p: Partial<Recurring>): Recurring => ({ ...base, ...p })

describe('Money badge', () => {
  it('counts the open alerts only, as Money’s “Needs a look” does', () => {
    const open = alerts.filter((a) => a.status === 'open').length
    expect(openAlertCount(alerts)).toBe(open)
    const mixed = [{ status: 'open' as const }, { status: 'dismissed' as const }, { status: 'resolved' as const }, { status: 'open' as const }]
    expect(openAlertCount(mixed)).toBe(2)
    expect(openAlertCount([])).toBe(0)
  })
})

describe('Coming up', () => {
  const today = '2026-12-11'
  const currencies = new Map([[base.accountId, 'EUR']])

  it('lists the next payments of live series, soonest first, at most four', () => {
    const list = [
      make({ id: 'a', merchantName: 'Rent', nextExpectedDate: '2026-12-28', usualAmountMinor: -115000 }),
      make({ id: 'b', merchantName: 'Phone', nextExpectedDate: '2026-12-17', usualAmountMinor: -1999 }),
      make({ id: 'c', merchantName: 'Navigo', nextExpectedDate: '2026-12-12', usualAmountMinor: -8640 }),
      make({ id: 'd', merchantName: 'Salary', nextExpectedDate: '2026-12-24', usualAmountMinor: 264000 }),
      make({ id: 'e', merchantName: 'Insurance', nextExpectedDate: '2026-12-20', usualAmountMinor: -4620 }),
      make({ id: 'f', merchantName: 'Late one', nextExpectedDate: '2026-12-05', state: 'overdue' }),
      make({ id: 'g', merchantName: 'Ignored', nextExpectedDate: '2026-12-13', state: 'ignored' }),
      make({ id: 'h', merchantName: 'Far away', nextExpectedDate: '2027-01-30' }),
    ]
    const items = comingUp(list, [], currencies, today, { horizon: 30 })
    expect(items.map((i) => i.name)).toEqual(['Navigo', 'Phone', 'Insurance', 'Salary'])
    expect(items[0]).toEqual({ kind: 'payment', id: 'c', date: '2026-12-12', name: 'Navigo', amountMinor: -8640, currency: 'EUR' })
    expect(comingUp(list, [], currencies, today, { horizon: 14, limit: 10 }).map((i) => i.id)).toEqual(['c', 'b', 'e', 'd'])
  })

  it('adds open reminders falling due, late ones too, and leaves done ones out', () => {
    const reminders: Reminder[] = [
      { id: 'r1', title: 'Call the bank', due: '2026-12-10', done: false },
      { id: 'r2', title: 'Renew passport', due: '2027-03-01', done: false },
      { id: 'r3', title: 'Done already', due: '2026-12-11', done: true },
      { id: 'r4', title: 'Book train', due: '2026-12-13', done: false },
    ]
    const items = comingUp([make({ id: 'x', merchantName: 'Phone', nextExpectedDate: '2026-12-12' })], reminders, currencies, today)
    expect(items.map((i) => `${i.kind}:${i.name}`)).toEqual(['reminder:Call the bank', 'payment:Phone', 'reminder:Book train'])
  })

  it('skips a series whose account is not listed', () => {
    expect(comingUp([make({ accountId: '00000000-0000-4000-8000-000000000000', nextExpectedDate: '2026-12-12' })], [], currencies, today)).toEqual([])
  })
})

describe('attention list', () => {
  it('takes open alerts, most severe first', () => {
    const list = attentionAlerts(alerts, 10)
    expect(list.every((a) => a.status === 'open')).toBe(true)
    const order = { critical: 0, warning: 1, info: 2 }
    expect(list.map((a) => order[a.severity])).toEqual([...list.map((a) => order[a.severity])].sort())
    expect(attentionAlerts(alerts, 1).length).toBeLessThanOrEqual(1)
  })
})

describe('Today’s mail', () => {
  const t = i18n.t
  const NOW = new Date(2026, 11, 21, 14, 0).getTime()
  const box = (status: MailboxStatus, provider: 'fastmail' | 'other' | 'outlook' = 'fastmail') => ({
    id: 'm', address: 'c.roux@fastmail.example', provider, signInMode: provider === 'outlook' ? ('oauth' as const) : ('password' as const), status,
  })
  const lastSyncedAt = new Date(2026, 11, 19, 10).toISOString()
  const refused = box({ state: 'sign-in-needed', lastSyncedAt, error: 'wrong-password' })
  const away = box({ state: 'cannot-connect', lastSyncedAt: null, error: 'unreachable', retryAt: null })
  const imap = box({ state: 'sign-in-needed', lastSyncedAt, error: 'imap-disabled' })
  // The sentence reads names and states only.
  const brief = (important: number, needs: ReturnType<typeof box>[], dataMode: 'live' | 'sample' = 'live') =>
    mailBrief(t, { dataMode, toRead: { important, unsorted: 9 }, needAttention: needs as unknown as Parameters<typeof mailBrief>[1]['needAttention'] })

  it('says in one sentence what waits and which mailbox needs the user', async () => {
    await i18n.changeLanguage('en')
    expect(brief(3, [refused])).toBe('3 emails from senders you always show are waiting, and one mailbox needs you to sign in again.')
    expect(brief(1, [])).toBe('1 email from senders you always show is waiting.')
    expect(brief(0, [away])).toBe('One mailbox cannot be reached.')
    expect(brief(0, [away, refused])).toBe('2 mailboxes need your attention.')
    expect(brief(0, [imap])).toBe('One mailbox needs your attention.')
    expect(brief(0, [])).toBeNull()
    expect(brief(3, [], 'sample')).toContain('sample data')
    await i18n.changeLanguage('fr')
    expect(brief(0, [refused])).toBe('Une boîte demande que vous vous reconnectiez.')
  })

  it('asks for what each mailbox needs', async () => {
    await i18n.changeLanguage('en')
    expect(mailboxRow(t, refused, 'en')).toEqual({ id: 'm', title: 'c.roux@fastmail.example needs a new app password', detail: 'Nothing new from this mailbox since Dec 19', signIn: true })
    expect(mailboxRow(t, box(refused.status, 'outlook'), 'en')).toMatchObject({ title: expect.stringContaining('sign in again'), signIn: true })
    expect(mailboxRow(t, box(refused.status, 'other'), 'en').title).toContain('its password again')
    expect(mailboxRow(t, away, 'en')).toMatchObject({ title: 'c.roux@fastmail.example cannot be reached', detail: 'Nothing has arrived from this mailbox yet', signIn: false })
    expect(mailboxRow(t, imap, 'en')).toMatchObject({ title: expect.stringContaining('IMAP'), signIn: false })
  })

  it('lists an email with its reason, or its imported statement', async () => {
    await i18n.changeLanguage('en')
    const email: EmailSummary = {
      id: 'e', mailboxId: 'm', from: { name: 'Claire Lemaire', address: 'claire@cabinet.example' }, subject: 'Two documents', receivedAt: new Date(2026, 11, 21, 9, 12).toISOString(),
      snippet: '', attachments: [], triage: { stage: 1, group: 'important', reason: 'sender-always-show', category: null }, status: 'open',
    }
    expect(mailRow(t, email, NOW, 'en', false)).toEqual({ title: 'Claire Lemaire: Two documents', detail: 'Today at 09:12 · a sender you always show' })
    expect(mailRow(t, email, NOW, 'en', true).detail).toContain('sample data')
    const imported: EmailSummary = { ...email, attachments: [{ index: 0, name: 'r.csv', type: 'text/csv', size: 1, statement: { state: 'imported', importRunId: null, error: null, newCount: 38 } }] }
    expect(mailRow(t, imported, NOW, 'en', false).detail).toBe('Today at 09:12 · statement imported, 38 transactions')
    expect(mailRow(t, { ...email, triage: { stage: 1, group: 'important', reason: 'sender-bank', category: null } }, NOW, 'en', false).detail).toContain('marked as a bank')
  })
})
