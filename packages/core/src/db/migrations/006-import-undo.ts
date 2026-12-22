import type { Migration } from '../migrate.js'

// When the user took an import back. The run stays in the history; what it wrote is deleted. It
// also keeps the same bytes from being imported again by themselves, from a folder or an email.
export const migration: Migration = {
  version: 6,
  name: 'import-undo',
  sql: `
    ALTER TABLE import_runs ADD COLUMN undone_at TEXT
      CHECK (undone_at IS NULL OR (status = 'succeeded' AND undone_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*Z'));
  `,
}
