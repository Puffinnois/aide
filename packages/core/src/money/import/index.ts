// The import service (spec §7.1, §7.4): statement bytes in, accounts, transactions and balance
// anchors out, deduplicated against what is stored.
export {
  CONTENT_MIN_ROWS,
  CONTENT_MIN_SHARE_PERCENT,
  isStrongEvidence,
  normaliseAccountNumber,
  resolveAccount,
  visibleTail,
  type AccountContext,
  type AccountDecision,
  type ContentEvidence,
  type NewAccountRequest,
} from './accounts.js'
export {
  deduplicate,
  fingerprintOf,
  idNamespace,
  NEAR_DAYS,
  type DedupOptions,
  type ExistingRow,
  type IncomingRow,
  type MatchKind,
  type RowDecision,
} from './dedup.js'
export { importStatement, MAX_RUN_WARNINGS, StatementImporter, type ImporterDeps, type ImportOptions } from './importer.js'
