# Stage 1 plan: money core

Written by the orchestrator session on 2026-12-10 from [the design spec](../specs/2026-12-10-aide-design.md), §17 "How each stage is run". Each task below is done by one Opus sub-session, then reviewed by the orchestrator against its acceptance checks before the next one starts.

## Goal

Spec §17, stage 1: import pipeline (OFX, QFX, CAMT, QIF, CSV), bank profiles, watched folder, deduplication, balance anchors, merchants and categories, all analysis, alert lifecycle.

Done when: dropping exports from a French and a Canadian bank produces correct transactions, recurring items and alerts, with no duplicates on re-import.

## Scope

In: everything in spec §6 (money tables), §7.1 items 1 and 2 (core side only), §7.2 except PDF, §7.3 except the model call, §7.4, §7.5, §7.6 steps 1 to 3, §7.7, and the API the stage 2 interface will need.

Out, with the stage that owns it:

| Left out | Owner |
|---|---|
| Any interface change. `packages/ui` and `packages/shell` are not touched | Stage 2 |
| Model calls: CSV mapping fallback (§7.3), merchant categorisation (§7.6 step 4) | Stage 4 |
| Statement attachments and bank alert emails (§7.1 items 3, 4), provisional transactions | Stages 3 and 4 |
| Combined total in a display currency and the rate fetch (§7.8). It adds a network destination | Stage 2, with the view that shows it |
| PDF statements, connector plugins | Stage 6 |
| The approval queue. Stage 1 exposes dismiss and recategorise as direct user actions through the API; nothing acts on its own | Stage 5 |

## Rules for every task

These come from the spec and `CONTRIBUTING.md`. A task that breaks one is not done.

1. **Stay in scope.** Touch only the files your task names, plus their tests. If you need something from another task's area, stop and say so in your report.
2. **TypeScript strict.** Do not weaken `tsconfig` or add `any`, `@ts-ignore` or lint disables to silence an error.
3. **Money is integer minor units** with an ISO 4217 currency code. No floating-point arithmetic on amounts anywhere, including parsing: `"1 234,56"` becomes `123456` by string handling, not by `parseFloat` times 100. Negative is money out.
4. **Dates are `YYYY-MM-DD` strings; timestamps are UTC ISO strings.** No function reads the clock on its own: `today` or `now` is a parameter, so tests are deterministic.
5. **No LLM, no network.** Stage 1 code makes no outbound connection of any kind.
6. **Parsers are pure data readers** (spec §13): bytes in, data out, no file system, no `eval`, no entity expansion, a size limit, and they never throw on malformed input: they return an error or warnings.
7. **Tests with Vitest for all logic**, run offline. Every parser is tested against fixture files in `packages/core/test/fixtures/`. **Fixtures are invented.** No real names, account numbers, IBANs or statements; use obviously fake ones.
8. **The API contract lives in `packages/shared`** as zod schemas. Core validates with them. No request or response shape is defined locally in core.
9. **Few dependencies in core.** Prefer no new dependency. If one is truly needed, it must be maintained, have no install script (`.npmrc` disables them), and be justified in your report. Keep `package-lock.json` changes to what the dependency needs.
10. **Sample-data mode keeps working.** The interface still runs on its sample data; nothing in stage 1 may break it or the end-to-end test.
11. **Nothing consequential without approval.** No code path moves money or sends anything.
12. **Style.** `.editorconfig`, two spaces, no semicolons, single quotes, as in the existing core code. Comments say why, not what. Match the existing code's shape (`CoreError` codes, store classes taking a `Db`, STRICT tables).
13. **Do not commit, push or switch branch.** Leave changes in the working tree for review.
14. **Before reporting**, run from the repository root and paste the tail of each output: `npm run lint`, `npm run typecheck`, `npm test`, `npm run build`.
15. **Report** what you built, every decision the plan did not make for you, anything you could not do, and anything in the plan or spec you think is wrong.

## Shared decisions

- **Layout.** Money code lives in `packages/core/src/money/`: `parsers/`, `profiles/`, `merchants/`, `import/`, `analysis/`, `alerts/`, `watch/`, plus `stores/` for database access. Tests mirror it under `packages/core/test/money/`.
- **Ids** are `crypto.randomUUID()` strings.
- **Categories** are a zod enum in `shared`, lowercase: `income`, `rent`, `utilities`, `subscriptions`, `insurance`, `groceries`, `dining`, `transport`, `shopping`, `health`, `taxes`, `fees`, `cash`, `transfers`, `other`. `transfers` is excluded from spend figures.
- **Parser output.** Every parser returns the same core-internal shape, defined in task 1 in `packages/core/src/money/types.ts`:

  ```ts
  interface ParsedStatement {
    format: 'ofx' | 'qfx' | 'camt053' | 'qif' | 'csv'
    account: { externalId?: string; institution?: string; name?: string; currency?: string; type?: AccountType }
    transactions: ParsedTransaction[]
    balances: { date: string; amountMinor: number }[]   // statement balances, become anchors
    warnings: ParseWarning[]                              // skipped rows, with line numbers
  }
  interface ParsedTransaction {
    date: string            // YYYY-MM-DD, booking date
    amountMinor: number     // negative = money out
    description: string     // raw, as the bank wrote it
    externalId?: string     // bank-supplied id (OFX FITID, CAMT AcctSvcrRef)
    line?: number           // source line or index, for error reports
  }
  type ParseResult = { ok: true; statements: ParsedStatement[] } | { ok: false; error: ParseError }
  ```

  One file can hold several statements (several accounts in one OFX, several `Stmt` in one CAMT).
- **`dataMode`** in `Status` becomes `live` once at least one account exists.

## Tasks

Run in this order. Each depends on the ones before it.

### 1. Contract, schema and stores

Files: `packages/shared/src/` (split into modules, re-exported from `index.ts`), `packages/core/src/db/migrations/002-money.ts`, `packages/core/src/money/types.ts`, `packages/core/src/money/stores/`.

- `shared`: money helpers (parse and format minor units, currency exponent for the currencies that are not 2 decimals, e.g. JPY), date helpers (parse, add days and months with month-end clamping, diff), `CategorySchema`, and zod schemas for the records the API returns: account, transaction, balance anchor, import run, bank profile, merchant, recurring item, alert (a discriminated union by kind, carrying data not text, as the prototype's `Alert` in `packages/ui/src/lib/types.ts` does), forecast point, monthly estimate.
- Migration 002: tables `accounts`, `transactions`, `balance_anchors`, `import_runs`, `bank_profiles`, `merchants`, `recurring`, `alerts` per spec §6. STRICT tables, foreign keys, CHECK constraints, a UNIQUE index on `(account_id, fingerprint)` for transactions, indexes for the queries analysis needs.
- Store classes (one per table or closely related group) with typed methods; rows are validated on the way out.
- The parser types above.

Acceptance: migration applies on a fresh database and on a stage 0 database; constraint tests (duplicate fingerprint rejected, bad category rejected, orphan transaction rejected); money helper tests include negative amounts, `"1 234,56"`, `"1,234.56"`, `"-0,05"`, zero-decimal currencies, and reject garbage; date helper tests cover month ends and leap years.

### 2. Statement parsers: OFX/QFX, QIF, CAMT.053

Files: `packages/core/src/money/parsers/`, fixtures.

- OFX 1.x (SGML, unclosed tags) and 2.x (XML); QFX is OFX with an Intuit header. Bank and credit-card statements, `FITID`, `LEDGERBAL` (`AVAILBAL` is ignored: it includes holds and credit limits, so it does not reconcile with transactions), `CURDEF`, the OFX date forms with and without time zone.
- CAMT.053 (versions .001.02 and later): `Ntry` with `CdtDbtInd`, `BookgDt`, amounts with `Ccy`, opening and closing balances (`OPBD`, `CLBD`), remittance information as the description, reversal indicator.
- Balances follow the anchor convention from task 1: the balance at the end of the given day. A CAMT opening balance (`OPBD`) is the previous day's closing balance.
- QIF: `!Type:Bank` and `!Type:CCard`, both date conventions (`D` lines are ambiguous between US and day-first: resolve per file, and report when it cannot be resolved), no ids.
- Format detection from content, not from the file extension.
- Encoding: UTF-8, UTF-8 with BOM, Latin-1 / Windows-1252, and the encoding declared in an OFX header or XML prolog.

Acceptance: fixture tests for each format including a French bank's OFX (Latin-1, accents in descriptions), a Canadian QFX (CAD, credit card), a CAMT.053 with two statements; malformed and truncated files return errors or warnings without throwing; a file over the size limit is refused; an XML file with a DOCTYPE or entity declarations is refused.

### 3. CSV and bank profiles

Files: `packages/core/src/money/parsers/csv.ts`, `packages/core/src/money/profiles/`, `packages/shared/src/` (the profile schema, replacing the untyped `profile` field of `BankProfileSchema`), `profiles/` at the repository root, fixtures.

- A CSV reader: delimiter (`,` `;` tab `|`), quoted fields with embedded delimiters and newlines, preamble lines before the header, trailing summary lines.
- The profile schema (in `shared`, it crosses the API): delimiter, encoding, header row, column mapping (date, description from one or several columns, a signed amount or separate debit and credit columns, optional balance, optional id), date format, decimal separator, sign convention.
- Inference (spec §7.3, heuristics only): propose a profile from the header and first rows with a confidence figure, in English and French header vocabulary. Low confidence returns the proposal marked as needing confirmation; it never guesses silently.
- Matching: given a file, find the saved or shipped profile that fits it (header signature).
- `profiles/<country>/<bank>.json`: shipped community profiles, at least two French and two Canadian banks, built from the banks' publicly documented export layouts. Loaded and validated at start.

Acceptance: fixtures for French conventions (semicolon, decimal comma, `DD/MM/YYYY`, separate Débit and Crédit columns, Latin-1) and Canadian ones (English and French-Canadian headers, `YYYY-MM-DD` and `MM/DD/YYYY`); inference picks the right mapping on each fixture and reports low confidence on an ambiguous one (for example dates that are all valid both day-first and month-first); every shipped profile parses its own fixture.

### 4. Merchants and categories

Files: `packages/core/src/money/merchants/`.

- Normalisation (spec §7.6 step 1): raw description to a merchant key and a display name. Strips card suffixes and masked card numbers, dates and times, city and country codes, payment-rail prefixes (`CB`, `CARTE`, `PRLV SEPA`, `VIR`, `PAIEMENT PAR CARTE`, `POS`, `INTERAC`, `PREAUTH`), reference numbers. Deterministic and idempotent.
- A built-in rule table (data, not code) covering common French and Canadian payees and generic patterns, mapping to a category.
- User rules: a correction ("this merchant is groceries", "these two are the same merchant") is stored on the merchant (aliases, default category, notes) and always wins over the built-in table. Recategorising a merchant updates its existing transactions.
- Resolution used by the importer: description in, merchant id and category out, creating the merchant on first sight.

Acceptance: a table-driven test of at least 40 real-looking French and Canadian descriptions to expected merchant keys; the same merchant written three ways resolves to one merchant; user rule beats built-in rule; recategorisation updates past transactions; normalising twice gives the same result.

### 5. Import service, deduplication and balances

Files: `packages/core/src/money/import/`, `packages/core/src/money/balances.ts`.

- `importFile(bytes, filename, options)`: detect the format, parse, match or create the account (by external id; a CSV with no account id needs the account from the caller or from the profile), resolve merchants, deduplicate, insert, record anchors, write an `import_runs` row. One transaction per file: a failure leaves nothing behind.
- Deduplication (spec §7.4): identity is the bank id when present; otherwise a fingerprint of account, date, amount, normalised description and the occurrence index among identical rows that day. Re-importing the same file, or an overlapping period, adds nothing. Two genuine identical payments on one day stay two rows. A row whose bank id is known but whose amount or date changed is reported as conflicting, not overwritten.
- A file with ids re-exported later without ids (OFX then CSV of the same period) must not double the transactions: state how you handle it and test it. Expect the two files to describe the same transaction with different text; `transactions.external_id` is deliberately not unique, and the fingerprint's content is yours to define.
- The fingerprint's description is `foldDescription` from task 4 (accents, case and punctuation folded, nothing removed), not the merchant key: the merchant normaliser will improve between versions, and a fingerprint that changed with it would duplicate everything on the next import.
- A bank id repeated within one file is not an identity: Caisse d'Épargne's OFX export gives every transaction the same `FITID` (the parser warns `duplicate-external-id`). Those rows fall back to the fingerprint.
- CSV goes through `readCsvStatement` (task 3): an exact header match parses silently; anything else is `needs-profile`, with the inference and suggested profiles. Confirming saves a user profile and binds it to the account.
- Known parser facts to design for: an OFX balance date is often the export time, so the day may not be finished; banks disagree on the sign of a credit-card balance; the OFX institution is `ORG` or else `BANKID`, which can differ between export paths of one bank.
- The result reports new, already known and conflicting counts, warnings, and the account.
- A CSV with no matching profile returns "needs profile" with the inferred proposal and a preview of the first rows, and imports nothing until a profile is confirmed.
- Balances (spec §7.5): anchors from statement balances and typed-in figures; balance at any date from the nearest anchor and the transactions between; gap detection when two anchors disagree with the transactions between them, with an estimate of the missing period.

Acceptance: re-import of the same file gives zero new rows; overlapping exports give no duplicates; the identical-payments case; the conflicting case; an import that fails half way leaves the database unchanged; balance-at-date tests with anchors before, after and on both sides; a gap test.

### 6. Analysis

Files: `packages/core/src/money/analysis/`; `packages/shared/src/finance.ts` only if an alert, forecast or estimate schema lacks a field you need (say which and why).

Pure functions over transactions, per account, ported from `packages/ui/src/lib/finance.ts` and extended to everything in spec §7.7. The prototype's tests (`finance.test.ts`) are ported too and must still pass in their new form.

- Recurring detection: monthly, weekly, quarterly, yearly; tolerant of weekends and month ends; income as well as charges; the series' usual amount and next expected date.
- Missed payment (past a grace period that scales with the cadence), unfamiliar payment (new merchant, amount well above the user's usual spend, relative to their own history and not a fixed figure), duplicate charge, price change, low balance against the safety buffer, staleness (no new data for longer than the account's usual rhythm).
- Forecast: recurring items on their usual dates plus average day-to-day spend; lowest point and the events causing it.
- Monthly estimate: committed payments plus a rolling average of the rest, by category. Transfers excluded.
- Task 4's generic merchants (`GENERIC_MERCHANTS`: card payment, transfer, cheque, deposit, cash withdrawal, unknown payee) group unrelated movements: they never form a recurring series by merchant alone and are never "unfamiliar". The movement kind comes from `normaliseDescription(description).kind`.
- An account with no balance anchor has no balance (`balanceAt` returns undefined, task 5): its forecast and low-balance check are skipped, and the result says why, so the interface can ask for a balance. Recurring detection, the monthly estimate and the other alerts still run.
- Every alert has a stable key derived from what it is about, so the same condition found on two runs is the same alert.

Acceptance: tests for every function, including the boundary cases (two occurrences are not a series, a skipped month, a 31st-of-month charge in February, a price change within tolerance); no function reads the clock; the prototype's sample data, converted, produces the same alerts the prototype shows.

### 7. Alert lifecycle and recurring state

Files: `packages/core/src/money/alerts/`, `packages/core/src/money/analysis/run.ts`; `packages/shared/src/finance.ts` under the same condition as task 6.

- A runner executed after each import and on demand: loads an account's data, runs the analysis, and reconciles the result with the `recurring` and `alerts` tables.
- Lifecycle (spec §7.7): open, dismissed, resolved. A condition that is no longer true resolves its alert (the missing payment appears). A dismissed alert stays dismissed while the same condition holds and does not come back on the next run. A condition that returns after being resolved opens a new alert.
- Dismiss and reopen as user actions.
- The flow is: load, `analyseAccount` (task 6, passing the stored series as `existingRecurring`), upsert the series, `bindAlerts` with the stored ids, reconcile alerts. A stored series the analysis no longer returns (its merchant was merged, its history was re-read) is marked ended, not deleted, unless the user ignored it. The one exception is a series absorbed into another after a merchant merge: its alerts are pointed at the surviving row and it is deleted, so one row remains per real series.
- The runner returns the forecast, the estimate and the notes along with what changed, so the API can serve them.
- Balance gaps come from `BalanceService.gaps` (task 5). Their alert key must survive a new anchor landing between the two dates, or a dismissed gap would come back as a new alert.

Acceptance: a scenario test walking one alert through open, resolved by new data, and reappearance; dismissed stays dismissed across runs; running twice with no new data changes nothing (idempotent, no duplicate rows).

### 8. API, events and watched folder

Files: `packages/shared/src/`, `packages/core/src/server/`, `packages/core/src/money/watch/`, `packages/core/src/index.ts`.

- Routes, contract in `shared` first: accounts (list, create, rename, set a typed-in balance), transactions (list with filters and paging), import (upload a file, confirm a profile and re-run), import runs, bank profiles, merchants (list, set category, merge), recurring, alerts (list, dismiss, reopen), forecast, monthly estimate. Responses validated against the schemas in tests.
- The upload route has its own body limit, larger than the 64 KiB default; every other route keeps the default.
- The analysis runs (task 7: `runAnalysisForAccounts`, `accountsToAnalyse`) after every action that changes its input, not only imports: a typed-in balance, a merchant merge or category change, a transaction's category, ignoring a series or not, a change to the safety buffer or display currency. It also runs for every account at start and when the local day changes, because several alerts depend on `today` alone. Events are emitted only when a run's `changed` is true.
- `today` is the user's local date and `now` the UTC instant; both are read once at the edge (the route handler, the watcher, the timer) through one injectable clock, and passed down. Nothing below reads the clock.
- Recurring series can be ignored and un-ignored through the API (`AlertService`).
- The forecast response carries the analysis notes (`no-balance`, `credit-card`, `short-history`) so the interface can say why there is no forecast and ask for a balance.
- Events on the existing WebSocket: import finished, alerts changed, accounts changed.
- Watched folder (spec §7.1 item 1): a folder setting (default `~/Aide/Import`, created on first use), an optional second folder (Downloads) where only files that look like statements are taken. Waits for a file to finish being written, imports it, moves it to `Imported/` (a failed one to `Failed/` with the reason alongside). Files already present at start are picked up. In the optional second folder nothing is moved or deleted.
- The importer is `importStatement(db, bytes, options)` (task 5). `needs-input` (which account, currency, QIF date order) writes no import run: the upload route returns it for the interface to answer and send the file again; the watcher leaves such a file in place and reports it. Show `result.accounts`, not `run.accountIds`, which is empty on a re-import that added nothing.
- At start the core loads the shipped profiles (`loadShippedProfiles`, `syncShippedProfiles` from task 3) and logs any problem; the folder's path is a core option.
- In the optional second folder a CSV is only taken when it matches a profile exactly.
- `dataMode` becomes `live` when an account exists. The existing auth, Host check and CORS rules apply to every new route.

Acceptance: contract tests for every route including auth and validation failures; watcher tests in a temporary directory (a file dropped is imported and moved; a partial write is not read early; a bad file goes to `Failed/`; the same file dropped twice imports once); the stage 0 tests and the end-to-end test still pass.

### 9. Acceptance scenario

Files: `packages/core/test/money/acceptance.test.ts`, fixtures.

One test per country that plays the stage's "done when": several months of invented but realistic exports from a French bank (CSV, French conventions, then an OFX overlapping it) and a Canadian bank (QFX and CSV), dropped into the watched folder of a running core. Asserts the transactions, the recurring items found, the alerts raised (a missed payment, a price change, a duplicate, a low balance), and that dropping every file a second time changes nothing. Any defect found in earlier tasks is reported, not patched around.

## Real samples

`samples-external/` (excluded from git; see its `SOURCES.md`) holds real or anonymised exports downloaded from public projects. Sessions use them to check their work against real bank output. Nothing from that folder is copied into the repository: fixtures and test data stay invented, mimicking layouts only.

## After the tasks

The orchestrator amends the spec (§17 step 5) with a "Stage 1 as built" section and updates `CONTRIBUTING.md` and the README status where they describe the importer as not yet existing.
