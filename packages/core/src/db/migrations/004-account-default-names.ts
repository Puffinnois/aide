import type { Migration } from '../migrate.js'

// Whether an account's name is one an import made up (its bank and the end of its number) or one
// the user gave. The interface shows its own translated label for the first kind. Accounts that
// existed before: a name that is the bank's name, alone or followed by a short number, was made
// up by an import.
export const migration: Migration = {
  version: 4,
  name: 'account-default-names',
  sql: `
    ALTER TABLE accounts ADD COLUMN name_is_default INTEGER NOT NULL DEFAULT 0 CHECK (name_is_default IN (0, 1));

    UPDATE accounts SET name_is_default = 1
    WHERE institution IS NOT NULL
      AND (name = institution
        OR (substr(name, 1, length(institution) + 1) = institution || ' ' AND length(name) - length(institution) BETWEEN 2 AND 6));
  `,
}
