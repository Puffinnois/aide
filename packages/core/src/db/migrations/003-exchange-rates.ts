import type { Migration } from '../migrate.js'

// Exchange rates (spec §7.8). One row per currency of the latest set fetched: older sets are
// replaced, not kept, since only the current rate is ever used. The fetch bookkeeping is one row
// per source, so "at most once a day" and "retry later" survive a restart.
export const migration: Migration = {
  version: 3,
  name: 'exchange-rates',
  sql: `
    CREATE TABLE exchange_rates (
      source     TEXT NOT NULL CHECK (source IN ('ecb')),
      currency   TEXT NOT NULL CHECK (currency GLOB '[A-Z][A-Z][A-Z]' AND length(currency) = 3),
      -- A positive decimal string, as the source writes it: never a float.
      rate       TEXT NOT NULL CHECK (rate GLOB '[0-9]*' AND rate NOT GLOB '*[^0-9.]*' AND length(rate) <= 17),
      date       TEXT NOT NULL CHECK (date(date) IS date),
      fetched_at TEXT NOT NULL CHECK (fetched_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*Z'),
      PRIMARY KEY (source, currency)
    ) STRICT;

    CREATE TABLE exchange_rate_fetches (
      source          TEXT PRIMARY KEY CHECK (source IN ('ecb')),
      attempted_at    TEXT NOT NULL CHECK (attempted_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*Z'),
      -- The local date of the last fetch that stored rates: no other fetch that day.
      succeeded_on    TEXT CHECK (date(succeeded_on) IS succeeded_on),
      -- A code, never a message from the network.
      error           TEXT CHECK (length(error) BETWEEN 1 AND 64)
    ) STRICT;
  `,
}
