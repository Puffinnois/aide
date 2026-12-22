import type { Migration } from '../migrate.js'

// An image placed in the text of an email (a logo, a signature) is not listed as an attachment.
// Emails stored before keep theirs in the list.
export const migration: Migration = {
  version: 7,
  name: 'inline-images',
  sql: `
    ALTER TABLE email_attachments ADD COLUMN inline INTEGER NOT NULL DEFAULT 0 CHECK (inline IN (0, 1));
  `,
}
