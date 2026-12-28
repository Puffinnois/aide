import type { Db } from '../../db/open.js'
import { ContactStore } from './contacts.js'
import { EmailStore } from './emails.js'
import { FeedbackStore } from './feedback.js'
import { MailboxStore } from './mailboxes.js'
import { MailSettingsStore } from './settings.js'

export { ContactStore, type ContactFields } from './contacts.js'
export {
  EmailStore,
  TRIAGE_HEADERS,
  type AttachmentRecord,
  type EmailCounts,
  type EmailFilter,
  type EmailPosition,
  type EmailScope,
  type NewAttachment,
  type NewEmail,
  type StatementRef,
  type TriageHeaders,
  type TriageInput,
} from './emails.js'
export { FeedbackStore, type NewFeedback } from './feedback.js'
export { MailboxStore, type MailboxCursor, type MailboxChanges, type NewMailbox } from './mailboxes.js'
export { MailSettingsStore } from './settings.js'

export interface MailStores {
  contacts: ContactStore
  emails: EmailStore
  feedback: FeedbackStore
  mailboxes: MailboxStore
  settings: MailSettingsStore
}

/**
 * Every mail store over one database, which must be migrated. The SecretStore is not among them:
 * it is made on its own (secrets.ts) and given only to what signs in.
 */
export function createMailStores(db: Db): MailStores {
  return {
    contacts: new ContactStore(db),
    emails: new EmailStore(db),
    feedback: new FeedbackStore(db),
    mailboxes: new MailboxStore(db),
    settings: new MailSettingsStore(db),
  }
}
