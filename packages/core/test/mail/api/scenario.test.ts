// The stage as the interface will live it, from no mailbox to none, through the API alone.
import {
  AccountListSchema,
  ContactSchema,
  EmailDetailSchema,
  EmailPageSchema,
  EmailSummarySchema,
  ImportHistoryItemSchema,
  ImportRunPageSchema,
  MailboxDeletedSchema,
  MailboxListSchema,
  MailOverviewSchema,
  ROUTES,
  TransactionPageSchema,
} from '@aide/shared'
import { expect, it } from 'vitest'
import { caCsv } from '../../money/import/helpers.js'
import { startServer } from '../connector/helpers.js'
import { expectClean } from '../sync/helpers.js'
import { BANK, withFiles } from '../triage/helpers.js'
import { mailCore, mailFrom, NEWSLETTER, path } from './helpers.js'

it('a mailbox is added, sorted, corrected, imported from, and removed without a trace', async () => {
  const server = await startServer()
  const at = (h: number) => ({ receivedAt: new Date(Date.UTC(2026, 11, 9, h)) })
  server.add(mailFrom('Canal <lettre@canal.example>', 'This week', NEWSLETTER), at(1))
  server.add(mailFrom('Forum <liste@rando.example>', 'Snowshoes'), at(2))
  server.add(mailFrom('Forum <liste@rando.example>', 'Maps'), at(3))
  server.add(mailFrom('Thomas <thomas@friend.example>', 'Saturday'), at(4))
  const core = await mailCore()
  const overview = () => core.get(ROUTES.mail, MailOverviewSchema)
  const subjects = async (query: string) => (await core.get(`${ROUTES.emails}?${query}`, EmailPageSchema)).items.map((e) => e.subject)
  expect((await overview()).dataMode).toBe('sample')

  // Added, and read back.
  const { id: mailboxId } = await core.added(server)
  expect(core.statusEvents(mailboxId).some((e) => e.type === 'mailbox.status' && e.status?.state === 'syncing' && e.status.progress?.total === 4)).toBe(true)
  expect(await overview()).toMatchObject({ dataMode: 'live', mailboxes: { total: 1, upToDate: 1 }, toRead: { important: 0, unsorted: 3 }, filtered: 1 })
  expect(await subjects('group=unsorted&status=open')).toEqual(['Saturday', 'Maps', 'Snowshoes'])
  const [newsletter] = (await core.get(`${ROUTES.emails}?group=filtered`, EmailPageSchema)).items
  expect(newsletter).toMatchObject({ subject: 'This week', triage: { stage: 0, reason: 'list-unsubscribe', category: 'newsletter' } })

  // A rule moves both messages of its sender.
  await core.socket.flush(core)
  core.socket.clear()
  await core.send('POST', ROUTES.contacts, { sender: 'liste@rando.example', override: 'never-show' }, ContactSchema)
  await core.socket.until((e) => e.type === 'mail.changed' && e.mailboxIds.includes(mailboxId))
  expect(await subjects('group=unsorted&status=open')).toEqual(['Saturday'])
  expect(await subjects('group=filtered')).toEqual(['Maps', 'Snowshoes', 'This week'])

  // Handled, and undone.
  const [saturday] = (await core.get(`${ROUTES.emails}?group=unsorted`, EmailPageSchema)).items
  const email = path(ROUTES.email, saturday?.id as string)
  await core.send('PATCH', email, { handled: true }, EmailSummarySchema)
  expect((await overview()).toRead.unsorted).toBe(0)
  await core.send('PATCH', email, { handled: false }, EmailSummarySchema)
  expect((await overview()).toRead.unsorted).toBe(1)

  // The bank writes: its statement goes to Money by itself.
  await core.send('POST', ROUTES.contacts, { sender: BANK, role: 'bank' }, ContactSchema)
  await core.arrives(server, withFiles([{ name: 'releve.csv', bytes: caCsv([{ date: '2026-11-28', label: 'SUPERMARCHE FICTIF', amount: '-42,10' }]) }]), at(5).receivedAt)
  await core.socket.until((e) => e.type === 'import.finished')
  const [run] = (await core.get(ROUTES.imports, ImportRunPageSchema)).items
  expect(run).toMatchObject({ source: 'email', newCount: 1, email: { from: { name: 'Banque Riveline', address: BANK } } })
  expect((await core.get(path(ROUTES.email, run?.email?.id as string), EmailDetailSchema)).imports).toMatchObject([{ run: { id: run?.id } }])
  expect((await overview()).latestImportant).toMatchObject([{ attachments: [{ statement: { state: 'imported', newCount: 1 } }] }])

  // Taken back.
  await core.send('POST', path(ROUTES.importUndo, run?.id as string), undefined, ImportHistoryItemSchema)
  expect((await core.get(ROUTES.transactions, TransactionPageSchema)).total).toBe(0)
  expect((await core.get(ROUTES.accounts, AccountListSchema)).items).toEqual([])

  // Removed.
  expect(await core.send('DELETE', `${path(ROUTES.mailbox, mailboxId)}?confirm=true`, undefined, MailboxDeletedSchema)).toEqual({ mailboxId, emailsDeleted: 5 })
  await core.socket.until((e) => e.type === 'mailbox.status' && e.status === null)
  expect(await core.get(ROUTES.mailboxes, MailboxListSchema)).toEqual({ items: [] })
  expect(await core.get(ROUTES.emails, EmailPageSchema)).toMatchObject({ items: [], total: 0 })
  expect((await core.call('GET', email)).status).toBe(404)
  expect(await overview()).toMatchObject({ dataMode: 'sample', toRead: { important: 0, unsorted: 0 }, filtered: 0, latestImportant: [], lastEmailAt: null })
  await server.until(() => server.openConnections === 0)
  await core.socket.flush(core)
  expectClean({ log: core.log, events: core.socket.events.filter((e) => e.type !== 'import.finished') }, server)
})
