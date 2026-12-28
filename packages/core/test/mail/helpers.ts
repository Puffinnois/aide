import { createMailStores, type MailStores, type NewEmail, type NewMailbox } from '../../src/mail/stores/index.js'
import type { Db } from '../../src/db/open.js'
import { migratedDb } from '../money/helpers.js'

export { T0, T1, T2, uuid } from '../money/helpers.js'

export function mailStores(): MailStores & { db: Db } {
  const db = migratedDb()
  return { db, ...createMailStores(db) }
}

export const newMailbox = (overrides: Partial<NewMailbox> = {}): NewMailbox => ({
  provider: 'other',
  address: 'camille@atelier.example',
  signInMode: 'password',
  host: 'mail.atelier.example',
  port: 993,
  security: 'tls',
  backfillDays: 30,
  ...overrides,
})

let uid = 0

export const newEmail = (mailboxId: string, overrides: Partial<NewEmail> = {}): NewEmail => ({
  mailboxId,
  uidValidity: 7,
  uid: ++uid,
  messageId: `<m${uid}@cabinet.example>`,
  from: { name: 'Claire Exemple', address: 'Claire@Cabinet.example' },
  subject: 'Two documents missing',
  sentAt: '2026-12-10T07:59:00Z',
  receivedAt: '2026-12-10T08:00:00Z',
  text: 'Hello,\n\nI still need two documents.',
  ...overrides,
})
