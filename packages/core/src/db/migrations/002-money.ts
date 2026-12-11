import type { AlertKind, Category } from '@aide/shared'
import type { Migration } from '../migrate.js'

// A migration is frozen once released: the lists are spelled out here, not read from shared at
// run time, so a later change to the enums cannot alter what version 2 created. The money tests
// check that these lists still match shared.
export const CATEGORY_LIST = [
  'income', 'rent', 'utilities', 'subscriptions', 'insurance', 'groceries', 'dining', 'transport',
  'shopping', 'health', 'taxes', 'fees', 'cash', 'transfers', 'other',
] as const satisfies readonly Category[]
export const ALERT_KIND_LIST = [
  'low-balance', 'missed', 'price-change', 'unfamiliar', 'duplicate', 'stale', 'balance-gap',
] as const satisfies readonly AlertKind[]

const sqlList = (xs: readonly string[]) => xs.map((x) => `'${x}'`).join(', ')
const CATEGORY_IN = `IN (${sqlList(CATEGORY_LIST)})`

// SQLite's date() normalises "2026-02-30" to "2026-03-02" and returns NULL for garbage, so
// `date(x) IS x` accepts only real YYYY-MM-DD dates.
const isDate = (col: string) => `date(${col}) IS ${col}`
const isTimestamp = (col: string) => `${col} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*Z'`
const isCurrency = (col: string) => `${col} GLOB '[A-Z][A-Z][A-Z]' AND length(${col}) = 3`
const isJsonArray = (col: string) => `json_valid(${col}) AND json_type(${col}) = 'array'`
const isJsonObject = (col: string) => `json_valid(${col}) AND json_type(${col}) = 'object'`

export const migration: Migration = {
  version: 2,
  name: 'money',
  sql: `
    CREATE TABLE bank_profiles (
      id               TEXT PRIMARY KEY CHECK (length(id) > 0),
      name             TEXT NOT NULL CHECK (length(name) > 0),
      country          TEXT CHECK (country GLOB '[A-Z][A-Z]' AND length(country) = 2),
      institution      TEXT,
      origin           TEXT NOT NULL CHECK (origin IN ('shipped', 'user')),
      format           TEXT NOT NULL CHECK (format IN ('ofx', 'qfx', 'camt053', 'qif', 'csv')),
      header_signature TEXT CHECK (length(header_signature) > 0),
      profile          TEXT NOT NULL CHECK (${isJsonObject('profile')}),
      created_at       TEXT NOT NULL CHECK (${isTimestamp('created_at')}),
      updated_at       TEXT NOT NULL CHECK (${isTimestamp('updated_at')})
    ) STRICT;
    CREATE INDEX bank_profiles_header ON bank_profiles (header_signature) WHERE header_signature IS NOT NULL;

    CREATE TABLE accounts (
      id              TEXT PRIMARY KEY,
      name            TEXT NOT NULL CHECK (length(name) > 0),
      institution     TEXT,
      type            TEXT NOT NULL CHECK (type IN ('checking', 'savings', 'credit-card', 'other')),
      currency        TEXT NOT NULL CHECK (${isCurrency('currency')}),
      external_id     TEXT CHECK (length(external_id) > 0),
      bank_profile_id TEXT REFERENCES bank_profiles (id) ON DELETE SET NULL,
      created_at      TEXT NOT NULL CHECK (${isTimestamp('created_at')}),
      updated_at      TEXT NOT NULL CHECK (${isTimestamp('updated_at')})
    ) STRICT;
    -- The same account number at two banks is two accounts.
    CREATE UNIQUE INDEX accounts_external ON accounts (coalesce(institution, ''), external_id)
      WHERE external_id IS NOT NULL;

    CREATE TABLE import_runs (
      id              TEXT PRIMARY KEY,
      source          TEXT NOT NULL CHECK (source IN ('watched-folder', 'upload', 'email', 'connector')),
      filename        TEXT,
      file_hash       TEXT CHECK (length(file_hash) = 64 AND file_hash NOT GLOB '*[^0-9a-f]*'),
      format          TEXT CHECK (format IN ('ofx', 'qfx', 'camt053', 'qif', 'csv')),
      bank_profile_id TEXT REFERENCES bank_profiles (id) ON DELETE SET NULL,
      status          TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed', 'needs-profile')),
      new_count       INTEGER NOT NULL DEFAULT 0 CHECK (new_count >= 0),
      known_count     INTEGER NOT NULL DEFAULT 0 CHECK (known_count >= 0),
      conflict_count  INTEGER NOT NULL DEFAULT 0 CHECK (conflict_count >= 0),
      warnings        TEXT NOT NULL DEFAULT '[]' CHECK (${isJsonArray('warnings')}),
      error           TEXT CHECK (${isJsonObject('error')}),
      started_at      TEXT NOT NULL CHECK (${isTimestamp('started_at')}),
      finished_at     TEXT CHECK (${isTimestamp('finished_at')}),
      CHECK ((status = 'running') = (finished_at IS NULL)),
      CHECK ((status = 'failed') = (error IS NOT NULL))
    ) STRICT;
    CREATE INDEX import_runs_started ON import_runs (started_at);
    CREATE INDEX import_runs_hash ON import_runs (file_hash) WHERE file_hash IS NOT NULL;

    CREATE TABLE merchants (
      id              TEXT PRIMARY KEY,
      key             TEXT NOT NULL UNIQUE CHECK (length(key) > 0),
      name            TEXT NOT NULL CHECK (length(name) > 0),
      category        TEXT CHECK (category ${CATEGORY_IN}),
      category_source TEXT CHECK (category_source IN ('rule', 'user', 'model')),
      notes           TEXT,
      created_at      TEXT NOT NULL CHECK (${isTimestamp('created_at')}),
      updated_at      TEXT NOT NULL CHECK (${isTimestamp('updated_at')}),
      CHECK ((category IS NULL) = (category_source IS NULL))
    ) STRICT;

    -- Other keys that resolve to a merchant, after a merge. A key names one merchant only,
    -- whether as its own key or as an alias; the triggers keep the two tables apart.
    CREATE TABLE merchant_aliases (
      key         TEXT PRIMARY KEY CHECK (length(key) > 0),
      merchant_id TEXT NOT NULL REFERENCES merchants (id) ON DELETE CASCADE
    ) STRICT;
    CREATE INDEX merchant_aliases_merchant ON merchant_aliases (merchant_id);
    CREATE TRIGGER merchant_aliases_unique_key BEFORE INSERT ON merchant_aliases
      WHEN EXISTS (SELECT 1 FROM merchants WHERE key = NEW.key)
      BEGIN SELECT RAISE(ABORT, 'merchant key already in use'); END;
    CREATE TRIGGER merchants_unique_key_insert BEFORE INSERT ON merchants
      WHEN EXISTS (SELECT 1 FROM merchant_aliases WHERE key = NEW.key)
      BEGIN SELECT RAISE(ABORT, 'merchant key already in use'); END;
    CREATE TRIGGER merchants_unique_key_update BEFORE UPDATE OF key ON merchants
      WHEN EXISTS (SELECT 1 FROM merchant_aliases WHERE key = NEW.key)
      BEGIN SELECT RAISE(ABORT, 'merchant key already in use'); END;

    CREATE TABLE transactions (
      id               TEXT PRIMARY KEY,
      account_id       TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
      date             TEXT NOT NULL CHECK (${isDate('date')}),
      amount_minor     INTEGER NOT NULL,
      description      TEXT NOT NULL,
      merchant_id      TEXT REFERENCES merchants (id) ON DELETE SET NULL,
      category         TEXT NOT NULL DEFAULT 'other' CHECK (category ${CATEGORY_IN}),
      category_by_user INTEGER NOT NULL DEFAULT 0 CHECK (category_by_user IN (0, 1)),
      external_id      TEXT CHECK (length(external_id) > 0),
      fingerprint      TEXT NOT NULL CHECK (length(fingerprint) > 0),
      source           TEXT NOT NULL CHECK (source IN ('file', 'manual', 'email', 'connector')),
      import_run_id    TEXT REFERENCES import_runs (id) ON DELETE SET NULL,
      created_at       TEXT NOT NULL CHECK (${isTimestamp('created_at')})
    ) STRICT;
    CREATE UNIQUE INDEX transactions_fingerprint ON transactions (account_id, fingerprint);
    -- Not unique: some banks reuse ids, and a changed row under a known id is reported as a conflict.
    CREATE INDEX transactions_external ON transactions (account_id, external_id) WHERE external_id IS NOT NULL;
    CREATE INDEX transactions_account_date ON transactions (account_id, date);
    CREATE INDEX transactions_merchant ON transactions (merchant_id, date);
    CREATE INDEX transactions_import_run ON transactions (import_run_id);

    CREATE TABLE balance_anchors (
      id            TEXT PRIMARY KEY,
      account_id    TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
      date          TEXT NOT NULL CHECK (${isDate('date')}),
      amount_minor  INTEGER NOT NULL,
      source        TEXT NOT NULL CHECK (source IN ('statement', 'manual', 'email', 'connector')),
      import_run_id TEXT REFERENCES import_runs (id) ON DELETE SET NULL,
      created_at    TEXT NOT NULL CHECK (${isTimestamp('created_at')})
    ) STRICT;
    -- The same figure re-imported is one anchor; two sources disagreeing on a day stay two, so a
    -- gap can be seen.
    CREATE UNIQUE INDEX balance_anchors_unique ON balance_anchors (account_id, date, source, amount_minor);
    CREATE INDEX balance_anchors_import_run ON balance_anchors (import_run_id);

    CREATE TABLE recurring (
      id                    TEXT PRIMARY KEY,
      account_id            TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
      key                   TEXT NOT NULL CHECK (length(key) > 0),
      merchant_id           TEXT NOT NULL REFERENCES merchants (id),
      category              TEXT NOT NULL CHECK (category ${CATEGORY_IN}),
      cadence               TEXT NOT NULL CHECK (cadence IN ('weekly', 'biweekly', 'monthly', 'quarterly', 'yearly')),
      usual_amount_minor    INTEGER NOT NULL,
      last_amount_minor     INTEGER NOT NULL,
      previous_amount_minor INTEGER,
      first_date            TEXT NOT NULL CHECK (${isDate('first_date')}),
      last_date             TEXT NOT NULL CHECK (${isDate('last_date')}),
      next_expected_date    TEXT NOT NULL CHECK (${isDate('next_expected_date')}),
      occurrences           INTEGER NOT NULL CHECK (occurrences > 0),
      state                 TEXT NOT NULL CHECK (state IN ('active', 'overdue', 'ended', 'ignored')),
      created_at            TEXT NOT NULL CHECK (${isTimestamp('created_at')}),
      updated_at            TEXT NOT NULL CHECK (${isTimestamp('updated_at')}),
      CHECK (first_date <= last_date AND last_date < next_expected_date)
    ) STRICT;
    CREATE UNIQUE INDEX recurring_key ON recurring (account_id, key);
    CREATE INDEX recurring_merchant ON recurring (merchant_id);

    CREATE TABLE alerts (
      id              TEXT PRIMARY KEY,
      account_id      TEXT NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
      kind            TEXT NOT NULL CHECK (kind IN (${sqlList(ALERT_KIND_LIST)})),
      key             TEXT NOT NULL CHECK (length(key) > 0),
      severity        TEXT NOT NULL CHECK (severity IN ('critical', 'warning', 'info')),
      status          TEXT NOT NULL CHECK (status IN ('open', 'dismissed', 'resolved')),
      -- The kind-specific fields, validated against AlertSchema on the way out.
      data            TEXT NOT NULL CHECK (${isJsonObject('data')}),
      transaction_ids TEXT NOT NULL DEFAULT '[]' CHECK (${isJsonArray('transaction_ids')}),
      created_at      TEXT NOT NULL CHECK (${isTimestamp('created_at')}),
      updated_at      TEXT NOT NULL CHECK (${isTimestamp('updated_at')}),
      dismissed_at    TEXT CHECK (${isTimestamp('dismissed_at')}),
      resolved_at     TEXT CHECK (${isTimestamp('resolved_at')}),
      CHECK ((status = 'dismissed') <= (dismissed_at IS NOT NULL)),
      CHECK ((status = 'resolved') = (resolved_at IS NOT NULL))
    ) STRICT;
    -- One live alert per condition. A condition that comes back after being resolved opens a new row.
    CREATE UNIQUE INDEX alerts_live_key ON alerts (account_id, key) WHERE status <> 'resolved';
    CREATE INDEX alerts_account_status ON alerts (account_id, status);
  `,
}
