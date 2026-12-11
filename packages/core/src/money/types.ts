// The shape every statement parser returns. Core-internal: it never crosses the API as such.
import type { AccountType, ImportError, ImportFormat, ImportWarning } from '@aide/shared'

export type StatementFormat = ImportFormat

/** A row or record that was skipped or read with a doubt. Same shape as an import run's warnings. */
export type ParseWarning = ImportWarning

/** Why a file could not be read at all. */
export type ParseError = ImportError

export interface ParsedAccount {
  /** The bank's account id (OFX ACCTID, CAMT IBAN or Othr/Id). */
  externalId?: string
  institution?: string
  name?: string
  /** When the file says so (an OFX card statement or ACCTTYPE, a QIF CCard section). */
  type?: AccountType
  /** ISO 4217. */
  currency?: string
}

export interface ParsedTransaction {
  /** YYYY-MM-DD, booking date. */
  date: string
  /** Minor units of the statement's currency; negative = money out. */
  amountMinor: number
  /** Raw, as the bank wrote it. */
  description: string
  /** Bank-supplied id (OFX FITID, CAMT AcctSvcrRef). */
  externalId?: string
  /** Source line or record index, for error reports. */
  line?: number
}

export interface ParsedBalance {
  /** The balance at the end of this day, as balance anchors are stored. */
  date: string
  amountMinor: number
}

export interface ParsedStatement {
  format: StatementFormat
  account: ParsedAccount
  transactions: ParsedTransaction[]
  /** Statement balances; they become anchors. */
  balances: ParsedBalance[]
  /** Skipped rows, with line numbers. */
  warnings: ParseWarning[]
}

/** One file can hold several statements: several accounts in one OFX, several Stmt in one CAMT. */
export type ParseResult = { ok: true; statements: ParsedStatement[] } | { ok: false; error: ParseError }
