import type { Migration } from '../migrate.js'

const isTimestamp = (col: string) => `${col} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*Z'`
const isJsonArray = (col: string) => `json_valid(${col}) AND json_type(${col}) = 'array'`
const isJsonObject = (col: string) => `json_valid(${col}) AND json_type(${col}) = 'object'`
// Lists that later stages extend (triage reasons and categories, contact roles, providers) are
// checked as a code here and against shared in the stores: SQLite cannot change a CHECK without
// rebuilding the table. The closed lists are spelled out.
const isCode = (col: string) => `length(${col}) BETWEEN 1 AND 64 AND ${col} NOT GLOB '*[^a-z0-9-]*'`
// IMAP UIDs and UID validity are non-zero unsigned 32-bit numbers.
const isUid = (col: string) => `${col} BETWEEN 1 AND 4294967295`

// Mail (spec §6, §8). Removing a mailbox removes its emails, their attachments' rows, its cursor
// (columns here) and its secrets. Contacts and feedback stay: the user's rules outlive a mailbox.
export const migration: Migration = {
  version: 5,
  name: 'mail',
  sql: `
    CREATE TABLE mailboxes (
      id             TEXT PRIMARY KEY,
      provider       TEXT NOT NULL CHECK (${isCode('provider')}),
      address        TEXT NOT NULL CHECK (length(address) BETWEEN 3 AND 320),
      sign_in_mode   TEXT NOT NULL CHECK (sign_in_mode IN ('oauth', 'password')),
      host           TEXT NOT NULL CHECK (length(host) BETWEEN 1 AND 253),
      port           INTEGER NOT NULL CHECK (port BETWEEN 1 AND 65535),
      security       TEXT NOT NULL CHECK (security IN ('tls', 'starttls')),
      backfill_days  INTEGER NOT NULL CHECK (backfill_days BETWEEN 1 AND 3650),
      -- The cursor: null until the inbox was opened once. last_uid is 0 for an empty inbox.
      uid_validity   INTEGER CHECK (${isUid('uid_validity')}),
      last_uid       INTEGER CHECK (last_uid BETWEEN 0 AND 4294967295),
      -- When the first read ended. The newest mail is read first, so until then last_uid alone
      -- does not say what is missing.
      backfilled_at  TEXT CHECK (${isTimestamp('backfilled_at')}),
      state          TEXT NOT NULL CHECK (state IN ('up-to-date', 'syncing', 'sign-in-needed', 'cannot-connect')),
      -- A code, never a message from the server.
      error          TEXT CHECK (${isCode('error')}),
      retry_at       TEXT CHECK (${isTimestamp('retry_at')}),
      progress_done  INTEGER CHECK (progress_done >= 0),
      progress_total INTEGER CHECK (progress_total >= progress_done),
      last_synced_at TEXT CHECK (${isTimestamp('last_synced_at')}),
      created_at     TEXT NOT NULL CHECK (${isTimestamp('created_at')}),
      updated_at     TEXT NOT NULL CHECK (${isTimestamp('updated_at')}),
      CHECK ((uid_validity IS NULL) = (last_uid IS NULL)),
      CHECK ((state IN ('sign-in-needed', 'cannot-connect')) = (error IS NOT NULL)),
      CHECK (retry_at IS NULL OR state = 'cannot-connect'),
      CHECK ((progress_done IS NULL) = (progress_total IS NULL)),
      CHECK (progress_done IS NULL OR state = 'syncing')
    ) STRICT;
    -- One mailbox per address, whatever its case.
    CREATE UNIQUE INDEX mailboxes_address ON mailboxes (address COLLATE NOCASE);

    CREATE TABLE emails (
      id              TEXT PRIMARY KEY,
      mailbox_id      TEXT NOT NULL REFERENCES mailboxes (id) ON DELETE CASCADE,
      uid_validity    INTEGER NOT NULL CHECK (${isUid('uid_validity')}),
      uid             INTEGER NOT NULL CHECK (${isUid('uid')}),
      message_id      TEXT CHECK (length(message_id) > 0),
      from_name       TEXT,
      -- Lower-cased, as rules are compared; from_domain is what follows the last @.
      from_address    TEXT,
      from_domain     TEXT,
      recipients_to   TEXT NOT NULL DEFAULT '[]' CHECK (${isJsonArray('recipients_to')}),
      recipients_cc   TEXT NOT NULL DEFAULT '[]' CHECK (${isJsonArray('recipients_cc')}),
      subject         TEXT NOT NULL,
      -- The Date header, and when the server received the message.
      sent_at         TEXT CHECK (${isTimestamp('sent_at')}),
      received_at     TEXT NOT NULL CHECK (${isTimestamp('received_at')}),
      snippet         TEXT NOT NULL,
      links           TEXT NOT NULL DEFAULT '[]' CHECK (${isJsonArray('links')}),
      -- The headers triage stage 0 reads, by lower-case name, so it can run again without the server.
      triage_headers  TEXT NOT NULL DEFAULT '{}' CHECK (${isJsonObject('triage_headers')}),
      triage_group    TEXT NOT NULL DEFAULT 'unsorted' CHECK (triage_group IN ('important', 'unsorted', 'filtered')),
      triage_stage    INTEGER CHECK (triage_stage BETWEEN 0 AND 3),
      triage_reason   TEXT CHECK (${isCode('triage_reason')}),
      triage_category TEXT CHECK (${isCode('triage_category')}),
      handled_at      TEXT CHECK (${isTimestamp('handled_at')}),
      gone_at         TEXT CHECK (${isTimestamp('gone_at')}),
      created_at      TEXT NOT NULL CHECK (${isTimestamp('created_at')}),
      text_truncated  INTEGER NOT NULL DEFAULT 0 CHECK (text_truncated IN (0, 1)),
      -- Last, so the lists read a row without its text. At most 256 KiB of UTF-8.
      text            TEXT NOT NULL CHECK (length(CAST(text AS BLOB)) <= 262144),
      CHECK ((triage_stage IS NULL) = (triage_reason IS NULL)),
      CHECK (triage_stage IS NOT NULL OR triage_group = 'unsorted')
    ) STRICT;
    CREATE UNIQUE INDEX emails_uid ON emails (mailbox_id, uid_validity, uid);
    -- Finds a message again after the server changed its UIDs. Not unique: a mailbox can hold copies.
    CREATE INDEX emails_message_id ON emails (mailbox_id, message_id) WHERE message_id IS NOT NULL;
    CREATE INDEX emails_mailbox_date ON emails (mailbox_id, received_at);
    CREATE INDEX emails_group_date ON emails (triage_group, received_at) WHERE gone_at IS NULL;
    -- A changed rule re-sorts one sender's mail.
    CREATE INDEX emails_from_address ON emails (from_address) WHERE from_address IS NOT NULL;
    CREATE INDEX emails_from_domain ON emails (from_domain) WHERE from_domain IS NOT NULL;

    -- Attachments by name, type and size, never their content.
    CREATE TABLE email_attachments (
      email_id        TEXT NOT NULL REFERENCES emails (id) ON DELETE CASCADE,
      position        INTEGER NOT NULL CHECK (position >= 0),
      -- The IMAP body part ("2.1"), to fetch a statement and nothing else.
      part            TEXT CHECK (part GLOB '[1-9]*' AND part NOT GLOB '*[^0-9.]*' AND length(part) <= 64),
      name            TEXT,
      type            TEXT NOT NULL,
      size            INTEGER CHECK (size >= 0),
      statement_state TEXT CHECK (statement_state IN ('pending', 'offered', 'imported', 'needs-answer', 'failed', 'dismissed')),
      import_run_id   TEXT REFERENCES import_runs (id) ON DELETE SET NULL,
      statement_error TEXT CHECK (${isCode('statement_error')}),
      PRIMARY KEY (email_id, position),
      CHECK (import_run_id IS NULL OR statement_state IS NOT NULL),
      -- coalesce: an attachment that is not a statement has no error either.
      CHECK ((coalesce(statement_state, '') = 'failed') = (statement_error IS NOT NULL))
    ) STRICT;
    CREATE INDEX email_attachments_run ON email_attachments (import_run_id) WHERE import_run_id IS NOT NULL;
    CREATE INDEX email_attachments_pending ON email_attachments (email_id) WHERE statement_state = 'pending';

    CREATE TABLE contacts (
      id         TEXT PRIMARY KEY,
      kind       TEXT NOT NULL CHECK (kind IN ('address', 'domain')),
      value      TEXT NOT NULL CHECK (length(value) BETWEEN 1 AND 320),
      name       TEXT CHECK (length(name) > 0),
      override   TEXT CHECK (override IN ('always-show', 'never-show')),
      role       TEXT CHECK (${isCode('role')}),
      notes      TEXT,
      created_at TEXT NOT NULL CHECK (${isTimestamp('created_at')}),
      updated_at TEXT NOT NULL CHECK (${isTimestamp('updated_at')}),
      CHECK ((instr(value, '@') > 0) = (kind = 'address'))
    ) STRICT;
    CREATE UNIQUE INDEX contacts_value ON contacts (value);

    CREATE TABLE feedback (
      id         TEXT PRIMARY KEY,
      action     TEXT NOT NULL CHECK (${isCode('action')}),
      email_id   TEXT REFERENCES emails (id) ON DELETE SET NULL,
      contact_id TEXT REFERENCES contacts (id) ON DELETE SET NULL,
      sender     TEXT CHECK (length(sender) BETWEEN 1 AND 320),
      before     TEXT CHECK (${isJsonObject('before')}),
      created_at TEXT NOT NULL CHECK (${isTimestamp('created_at')})
    ) STRICT;
    CREATE INDEX feedback_created ON feedback (created_at);
    CREATE INDEX feedback_email ON feedback (email_id) WHERE email_id IS NOT NULL;
    CREATE INDEX feedback_contact ON feedback (contact_id) WHERE contact_id IS NOT NULL;

    -- Passwords and refresh tokens, sealed again inside the encrypted database: AES-256-GCM under
    -- a key derived from the database key, bound to this mailbox and purpose. See SecretStore.
    CREATE TABLE secrets (
      mailbox_id TEXT NOT NULL REFERENCES mailboxes (id) ON DELETE CASCADE,
      purpose    TEXT NOT NULL CHECK (purpose IN ('mail-password', 'oauth-refresh-token')),
      version    INTEGER NOT NULL CHECK (version = 1),
      nonce      BLOB NOT NULL CHECK (length(nonce) = 12),
      ciphertext BLOB NOT NULL CHECK (length(ciphertext) > 0),
      tag        BLOB NOT NULL CHECK (length(tag) = 16),
      updated_at TEXT NOT NULL CHECK (${isTimestamp('updated_at')}),
      PRIMARY KEY (mailbox_id, purpose)
    ) STRICT;
  `,
}
