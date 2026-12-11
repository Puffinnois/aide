// ISO 20022 CAMT.053 bank-to-customer statements, versions .001.02 onwards. Elements are read
// by local name, so the namespace (which changes with every version) does not matter.
import { isIsoDate } from '@aide/shared'
import type { ParsedAccount, ParsedBalance, ParsedStatement, ParsedTransaction, ParseResult, ParseWarning } from '../types.js'
import {
  currencyCode,
  dayBefore,
  duplicateIdChecker,
  failure,
  guarded,
  joinDescription,
  readDecimal,
  warning,
  type ParseOptions,
} from './common.js'
import { decodeText, sniffDeclaredEncoding } from './encoding.js'
import { at, child, children, parseMarkup, textAt, type Element } from './markup.js'

/** `Dt` or the date part of `DtTm`, as written (the bank's local day, not converted). */
function readDate(el: Element | undefined): string | undefined {
  const date = textAt(el, 'Dt') ?? textAt(el, 'DtTm')?.slice(0, 10)
  return date !== undefined && isIsoDate(date) ? date : undefined
}

function readSigned(el: Element, currency: string): { minor: number } | { reason: string } {
  const amt = child(el, 'Amt')
  const ccy = currencyCode(amt?.attrs.Ccy)
  if (ccy !== undefined && ccy !== currency) return { reason: 'currency-mismatch' }
  const raw = amt?.text.trim() ?? ''
  // CAMT amounts are unsigned with a "." decimal; the direction is CdtDbtInd.
  if (!/^[0-9]+(\.[0-9]+)?$/.test(raw)) return { reason: 'amount-invalid' }
  const value = readDecimal(raw, currency)
  if (!value.ok) return { reason: 'amount-invalid' }
  const indicator = textAt(el, 'CdtDbtInd')
  if (indicator === 'CRDT') return { minor: value.minor }
  if (indicator === 'DBIT') return { minor: value.minor === 0 ? 0 : -value.minor }
  return { reason: 'amount-invalid' }
}

function partyName(tx: Element, role: 'Dbtr' | 'Cdtr'): string | undefined {
  // .02-.07 put the name at Dbtr/Nm; .08 onwards at Dbtr/Pty/Nm.
  return textAt(tx, `RltdPties/${role}/Nm`) ?? textAt(tx, `RltdPties/${role}/Pty/Nm`)
}

/**
 * One transaction detail's description: the counterparty's name (the debtor for money in,
 * the creditor for money out) followed by the unstructured remittance lines, or the creditor
 * reference when there are none; failing both, AddtlTxInf.
 */
function detailDescription(tx: Element, credit: boolean): string {
  const party = partyName(tx, credit ? 'Dbtr' : 'Cdtr')
  const rmtInf = children(tx, 'RmtInf')
  const ustrd = rmtInf.flatMap((r) => children(r, 'Ustrd')).map((u) => u.text.trim()).filter((u) => u !== '').join(' ')
  const remittance = ustrd !== '' ? ustrd : rmtInf.map((r) => textAt(r, 'Strd/CdtrRefInf/Ref')).find((r) => r !== undefined)
  return joinDescription(party, remittance) || (textAt(tx, 'AddtlTxInf') ?? '')
}

/**
 * An entry is one transaction, even a batch with several TxDtls: the entry is what the bank
 * booked and what moves the balance, and its AcctSvcrRef is the stable id. A batch is
 * described by AddtlNtryInf, or else by its details' descriptions joined with " ; ".
 */
function entryDescription(ntry: Element, details: Element[], credit: boolean): string {
  const additional = textAt(ntry, 'AddtlNtryInf')
  if (details.length > 1 && additional !== undefined) return additional
  const fromDetails = details.map((d) => detailDescription(d, credit)).filter((d) => d !== '').join(' ; ')
  return fromDetails !== '' ? fromDetails : (additional ?? '')
}

function readEntry(ntry: Element, currency: string, warnings: ParseWarning[]): ParsedTransaction | undefined {
  const line = ntry.line
  // .02-.07 write <Sts>BOOK</Sts>; .08 onwards <Sts><Cd>BOOK</Cd></Sts>. Pending and
  // information-only entries are not final and would not reconcile with the balances.
  const status = textAt(ntry, 'Sts/Cd') ?? textAt(ntry, 'Sts')
  if (status !== undefined && status !== 'BOOK') {
    warnings.push(warning('entry-not-booked', line, status.slice(0, 10)))
    return undefined
  }
  const signed = readSigned(ntry, currency)
  if ('reason' in signed) {
    warnings.push(warning(signed.reason, line, child(ntry, 'Amt')?.text.trim().slice(0, 40)))
    return undefined
  }
  // A reversal is booked with the original entry's direction; RvslInd turns it around.
  const reversal = /^(true|1)$/i.test(textAt(ntry, 'RvslInd') ?? '')
  const amountMinor = reversal && signed.minor !== 0 ? -signed.minor : signed.minor

  let date = readDate(child(ntry, 'BookgDt'))
  if (date === undefined) {
    date = readDate(child(ntry, 'ValDt'))
    if (date === undefined) {
      warnings.push(warning('date-invalid', line))
      return undefined
    }
    warnings.push(warning('booking-date-missing', line))
  }

  const details = children(ntry, 'NtryDtls').flatMap((d) => children(d, 'TxDtls'))
  const credit = textAt(ntry, 'CdtDbtInd') === 'CRDT'
  const description = entryDescription(ntry, details, credit)
  if (description === '') warnings.push(warning('description-missing', line))

  const tx: ParsedTransaction = { date, amountMinor, description, line }
  const ref = textAt(ntry, 'AcctSvcrRef') ?? (details.length === 1 ? textAt(details[0], 'Refs/AcctSvcrRef') : undefined)
  if (ref !== undefined) tx.externalId = ref
  return tx
}

// CLBD and PRCD are closing booked balances, dated the day they close. OPBD is the opening
// booked balance of its date, which is the previous day's close. Available (CLAV, OPAV, FWAV)
// and interim (ITBD, ITAV) balances are left out: they do not reconcile with booked entries.
const BALANCE_CODES = new Set(['CLBD', 'PRCD', 'OPBD'])

function readBalances(stmt: Element, currency: string, warnings: ParseWarning[]): ParsedBalance[] {
  const balances: ParsedBalance[] = []
  for (const bal of children(stmt, 'Bal')) {
    const code = textAt(bal, 'Tp/CdOrPrtry/Cd')
    if (code === undefined || !BALANCE_CODES.has(code)) continue
    const signed = readSigned(bal, currency)
    const written = readDate(child(bal, 'Dt'))
    const date = written !== undefined && code === 'OPBD' ? dayBefore(written) : written
    if ('reason' in signed || date === undefined) {
      warnings.push(warning('balance-invalid', bal.line, code))
      continue
    }
    const anchor = { date, amountMinor: signed.minor }
    const same = balances.find((b) => b.date === anchor.date)
    if (same === undefined) balances.push(anchor)
    else if (same.amountMinor !== anchor.amountMinor) {
      warnings.push(warning('balance-conflict', bal.line, `${code} ${anchor.date}`))
      balances.push(anchor)
    }
  }
  return balances
}

function readAccount(acct: Element | undefined, currency: string, warnings: ParseWarning[], line: number): ParsedAccount {
  const account: ParsedAccount = { currency }
  const iban = textAt(acct, 'Id/IBAN')
  const id = iban !== undefined ? iban.replace(/\s+/g, '').toUpperCase() : textAt(acct, 'Id/Othr/Id')
  if (id !== undefined) account.externalId = id
  else warnings.push(warning('account-id-missing', line))
  const servicer = at(acct, 'Svcr/FinInstnId')
  const institution = textAt(servicer, 'Nm') ?? textAt(servicer, 'BICFI') ?? textAt(servicer, 'BIC')
  if (institution !== undefined) account.institution = institution
  const name = textAt(acct, 'Nm')
  if (name !== undefined) account.name = name
  return account
}

/**
 * The statement's currency: the account's Ccy, else the first currency attribute on a balance
 * or entry amount, else the caller's.
 */
function statementCurrency(stmt: Element, fallback: string | undefined): string | undefined {
  const fromAcct = currencyCode(textAt(stmt, 'Acct/Ccy'))
  if (fromAcct !== undefined) return fromAcct
  for (const el of [...children(stmt, 'Bal'), ...children(stmt, 'Ntry')]) {
    const ccy = currencyCode(child(el, 'Amt')?.attrs.Ccy)
    if (ccy !== undefined) return ccy
  }
  return fallback
}

/** Reads a CAMT.053 file. Never throws. */
export function parseCamt053(bytes: Uint8Array, options: ParseOptions = {}): ParseResult {
  return guarded(bytes, options, () => {
    const decoded = decodeText(bytes, { declared: sniffDeclaredEncoding(bytes) })
    const tree = parseMarkup(decoded.text.replace(/^\uFEFF/, ''), 'xml')
    if (!tree.ok) return failure(tree.code, tree.line === undefined ? undefined : `line ${tree.line}`)
    const container = child(tree.root, 'BkToCstmrStmt')
    if (tree.root.name !== 'Document' || container === undefined) return failure('camt-not-statement')
    const stmts = children(container, 'Stmt')
    if (stmts.length === 0) return failure('camt-no-statement')

    const statements: ParsedStatement[] = []
    for (const stmt of stmts) {
      const warnings: ParseWarning[] = []
      const currency = statementCurrency(stmt, options.currency)
      if (currency === undefined) return failure('currency-required', `line ${stmt.line}`)
      const account = readAccount(child(stmt, 'Acct'), currency, warnings, stmt.line)
      const balances = readBalances(stmt, currency, warnings)
      const transactions: ParsedTransaction[] = []
      const checkId = duplicateIdChecker(warnings)
      for (const ntry of children(stmt, 'Ntry')) {
        const tx = readEntry(ntry, currency, warnings)
        if (tx === undefined) continue
        checkId(tx.externalId, ntry.line)
        transactions.push(tx)
      }
      statements.push({ format: 'camt053', account, transactions, balances, warnings })
    }
    ;(statements[0] as ParsedStatement).warnings.unshift(...decoded.warnings)
    return { ok: true, statements }
  })
}
