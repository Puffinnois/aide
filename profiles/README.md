# Bank profiles

A bank profile tells Aide how to read one bank's CSV export (spec section 7.3). This folder holds community profiles, one JSON file per bank, by country: `profiles/<country>/<bank>.json`, where `<country>` is the ISO 3166-1 code in lower case and `<bank>` is lower-case words joined by hyphens. The file's path is its id (`fr/credit-agricole`). They are shipped with the app and checked against the schema when the core starts; a file that does not validate is reported and left out.

## Status of these profiles

Most profiles here are marked `"status": "unverified"`: they were written from the layouts banks document or that are commonly described for their CSV exports, not checked against real exports. `"verified"` means the profile was checked against real exports (anonymised ones are fine) and read them without a warning; its `source` says which. Banks change their exports without notice either way. When Aide reads a file with a profile, the user still sees the result. If you have a real export from one of these banks and the profile reads it correctly, a pull request changing the status to `"verified"` is welcome (do not attach the export). If it reads it wrongly, please fix the profile.

## Writing a profile

```json
{
  "name": "Banque Exemple",
  "institution": "Banque Exemple",
  "country": "FR",
  "status": "unverified",
  "source": "Where the layout comes from: the bank's help page, your own export, ...",
  "header": ["Date", "Libellé", "Débit", "Crédit", "Solde"],
  "profile": {
    "version": 1,
    "delimiter": ";",
    "encoding": "windows-1252",
    "hasHeader": true,
    "dateFormat": "DD/MM/YYYY",
    "decimalSeparator": ",",
    "columns": { "date": "Date", "description": ["Libellé"], "balance": "Solde" },
    "amount": { "kind": "debit-credit", "debit": "Débit", "credit": "Crédit" },
    "currency": "EUR"
  }
}
```

- `header` is the header row exactly as the bank writes it, or `null` for an export without one. Aide matches a new file to a profile by this row, compared without case, accents or punctuation, wherever it sits in the first 50 lines (French banks put account and balance lines above it).
- `profile.delimiter`: `,` `;` `|` or a tab (`"\t"`). Leave it out to detect it.
- `profile.encoding`: `utf-8` or `windows-1252` (which also reads Latin-1). Leave it out to detect it.
- `profile.columns` names columns by their header text, or by position counted from 1 when `hasHeader` is false. `description` takes one or several columns, joined with a space. Optional: `balance` (the running balance after each row), `id` (a transaction id from the bank), `currency` (a currency code per row), `account` (an account number per row).
- `profile.dateFormat` uses `YYYY`, `YY`, `MM` (or `M`), `DD` (or `D`), `MMM` (a month name in English or French: `nov.`, `Nov`, `novembre`) and the separators `/ - .`, space and comma: `DD/MM/YYYY`, `M/D/YYYY`, `YYYY-MM-DD`, `YYYYMMDD`, `DD MMM YYYY`, `MMM D, YYYY`.
- `profile.amount` is one of:
  - `{ "kind": "signed", "column": "Montant", "expenses": "negative" }`: one signed column. Use `"expenses": "positive"` for exports (often credit cards) where a purchase is a positive number.
  - `{ "kind": "debit-credit", "debit": "Débit", "credit": "Crédit" }`: separate columns for money out and money in, read as magnitudes.
  - `{ "kind": "indicator", "column": "Montant", "indicator": "Sens", "debitValues": ["D"], "creditValues": ["C"] }`: an amount plus a column saying which way it went.
- Optional: `currency` (when every row is in one currency), `accountLabel` (the start of a preamble line carrying the account number, e.g. `"Numéro de compte"`), `accountType` (`checking`, `savings`, `credit-card`, `other`).

Add an invented sample file that mimics the layout to `packages/core/test/fixtures/csv/` (fake names, fake account numbers, never a real statement) and a test in `packages/core/test/money/profiles/shipped.test.ts` that the profile reads it. `npm test` also checks every profile file against the schema.
