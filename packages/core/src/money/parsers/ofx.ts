// OFX 1.x (SGML, leaf elements unclosed) and 2.x (XML); QFX is OFX with Intuit's sign-on
// elements. Bank (STMTRS) and credit-card (CCSTMTRS) statements, any number per file.
import { isIsoDate, type AccountType } from '@aide/shared'
import type { ParsedBalance, ParsedStatement, ParsedTransaction, ParseResult, ParseWarning } from '../types.js'
import {
  convertMinor,
  currencyCode,
  duplicateIdChecker,
  failure,
  guarded,
  joinDescription,
  readDecimal,
  warning,
  type ParseOptions,
} from './common.js'
import { decodeText, sniffDeclaredEncoding } from './encoding.js'
import { child, children, findAll, parseMarkup, textAt, type ContentModel, type Element, type MarkupResult } from './markup.js'

// YYYYMMDD, then optionally HHMM, SS, .XXX and a zone such as [-5:EST] or [+5.30:IST].
const OFX_DATE = /^(\d{4})(\d{2})(\d{2})(?:\d{4}(?:\d{2}(?:\.\d{1,6})?)?)?\s*(?:\[[+-]?\d{1,2}(?:[.:]\d{1,2})?(?::[A-Za-z_]{0,12})?\])?$/

/**
 * The calendar date an OFX date-time is written for. The zone suffix is deliberately ignored:
 * the bank wrote the booking day in its own zone, and converting to UTC would move evening
 * transactions to the next day.
 */
export function readOfxDate(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined
  const m = OFX_DATE.exec(raw.trim())
  if (!m) return undefined
  const date = `${m[1]}-${m[2]}-${m[3]}`
  return isIsoDate(date) ? date : undefined
}

const ACCOUNT_TYPES: Readonly<Record<string, AccountType>> = {
  CHECKING: 'checking',
  SAVINGS: 'savings',
  MONEYMRKT: 'savings',
  CREDITLINE: 'other',
}

// What each OFX aggregate holds, from the OFX specification, down to the statement level.
// Banks writing OFX 1.x often omit closing tags of aggregates too (a real card export never
// closes BANKTRANLIST); with this model the SGML reader closes them where the next element
// shows they ended, instead of reading what follows as a leaf's siblings.
const AGGREGATES: Readonly<Record<string, readonly string[]>> = {
  OFX: ['SIGNONMSGSRSV1', 'SIGNUPMSGSRSV1', 'BANKMSGSRSV1', 'CREDITCARDMSGSRSV1', 'INVSTMTMSGSRSV1', 'INTERXFERMSGSRSV1',
    'WIREXFERMSGSRSV1', 'BILLPAYMSGSRSV1', 'EMAILMSGSRSV1', 'SECLISTMSGSRSV1', 'PROFMSGSRSV1'],
  SIGNONMSGSRSV1: ['SONRS'],
  SONRS: ['STATUS', 'DTSERVER', 'USERKEY', 'TSKEYEXPIRE', 'LANGUAGE', 'DTPROFUP', 'DTACCTUP', 'FI', 'SESSCOOKIE', 'ACCESSKEY', 'INTU.BID', 'INTU.USERID'],
  STATUS: ['CODE', 'SEVERITY', 'MESSAGE'],
  FI: ['ORG', 'FID'],
  BANKMSGSRSV1: ['STMTTRNRS'],
  CREDITCARDMSGSRSV1: ['CCSTMTTRNRS'],
  STMTTRNRS: ['TRNUID', 'STATUS', 'CLTCOOKIE', 'STMTRS'],
  CCSTMTTRNRS: ['TRNUID', 'STATUS', 'CLTCOOKIE', 'CCSTMTRS'],
  STMTRS: ['CURDEF', 'BANKACCTFROM', 'BANKTRANLIST', 'LEDGERBAL', 'AVAILBAL', 'CASHADVBALAMT', 'INTRATE', 'BALLIST', 'MKTGINFO'],
  CCSTMTRS: ['CURDEF', 'CCACCTFROM', 'BANKTRANLIST', 'LEDGERBAL', 'AVAILBAL', 'CASHADVBALAMT', 'INTRATEPURCH', 'INTRATECASH',
    'INTRATEXFER', 'REWARDINFO', 'BALLIST', 'MKTGINFO'],
  BANKACCTFROM: ['BANKID', 'BRANCHID', 'ACCTID', 'ACCTTYPE', 'ACCTKEY'],
  BANKACCTTO: ['BANKID', 'BRANCHID', 'ACCTID', 'ACCTTYPE', 'ACCTKEY'],
  CCACCTFROM: ['ACCTID', 'ACCTKEY'],
  CCACCTTO: ['ACCTID', 'ACCTKEY'],
  BANKTRANLIST: ['DTSTART', 'DTEND', 'STMTTRN'],
  STMTTRN: ['TRNTYPE', 'DTPOSTED', 'DTUSER', 'DTAVAIL', 'TRNAMT', 'FITID', 'CORRECTFITID', 'CORRECTACTION', 'SRVRTID', 'CHECKNUM',
    'REFNUM', 'SIC', 'PAYEEID', 'NAME', 'EXTDNAME', 'PAYEE', 'BANKACCTTO', 'CCACCTTO', 'MEMO', 'IMAGEDATA', 'CURRENCY', 'ORIGCURRENCY',
    'INV401KSOURCE'],
  PAYEE: ['NAME', 'ADDR1', 'ADDR2', 'ADDR3', 'CITY', 'STATE', 'POSTALCODE', 'COUNTRY', 'PHONE'],
  LEDGERBAL: ['BALAMT', 'DTASOF'],
  AVAILBAL: ['BALAMT', 'DTASOF'],
  CURRENCY: ['CURRATE', 'CURSYM'],
  ORIGCURRENCY: ['CURRATE', 'CURSYM'],
}
const OFX_MODEL: ContentModel = new Map(Object.entries(AGGREGATES).map(([name, kids]) => [name, new Set(kids)]))

// Errors that mean the XML reader refused the file for safety; those are never retried.
const SECURITY = new Set(['xml-declaration-refused', 'xml-too-deep'])

function parseTree(text: string, warnings: ParseWarning[]): MarkupResult {
  const body = text.replace(/^\uFEFF/, '')
  const looksXml = /^\s*<\?xml\b/i.test(body) || /<\?OFX\b/i.test(body.slice(0, 4096))
  const isSgml = !looksXml && /^\s*OFXHEADER\s*:/i.test(body)
  if (isSgml) return parseMarkup(body, 'sgml', { contentModel: OFX_MODEL })
  const xml = parseMarkup(body, 'xml')
  if (xml.ok || SECURITY.has(xml.code)) return xml
  // Some banks label SGML bodies as OFX 2 or leave raw "&" in names; the SGML reader is
  // lenient about exactly those things and refuses the same dangerous constructs.
  const sgml = parseMarkup(body, 'sgml', { contentModel: OFX_MODEL })
  if (sgml.ok) warnings.push(warning('ofx-not-well-formed', xml.line, xml.code))
  return sgml
}

function readAmount(
  el: Element,
  currency: string,
  warnings: ParseWarning[],
  line: number,
): number | undefined {
  const raw = textAt(el, 'TRNAMT')
  const amount = readDecimal(raw ?? '', currency)
  if (!amount.ok) {
    warnings.push(warning('amount-invalid', line, `${amount.reason}: ${raw ?? ''}`))
    return undefined
  }
  // With a CURRENCY aggregate the amount is in that currency, and CURRATE converts it to the
  // statement's. ORIGCURRENCY means the amount is already converted.
  const foreign = child(el, 'CURRENCY')
  const sym = currencyCode(textAt(foreign, 'CURSYM'))
  if (foreign === undefined || sym === undefined || sym === currency) return amount.minor
  const inForeign = readDecimal(raw ?? '', sym)
  const rate = textAt(foreign, 'CURRATE')
  const converted = inForeign.ok && rate !== undefined ? convertMinor(inForeign.minor, sym, rate, currency) : undefined
  if (converted === undefined) {
    warnings.push(warning('currency-mismatch', line, sym))
    return undefined
  }
  warnings.push(warning('amount-converted', line, `${raw ?? ''} ${sym} at ${rate ?? ''}`))
  return converted
}

function readTransaction(
  trn: Element,
  currency: string,
  warnings: ParseWarning[],
): ParsedTransaction | undefined {
  const line = trn.line
  const date = readOfxDate(textAt(trn, 'DTPOSTED'))
  if (date === undefined) {
    warnings.push(warning('date-invalid', line, textAt(trn, 'DTPOSTED') ?? ''))
    return undefined
  }
  const amountMinor = readAmount(trn, currency, warnings, line)
  if (amountMinor === undefined) return undefined

  const name = textAt(trn, 'NAME') ?? textAt(trn, 'PAYEE/NAME')
  let description = joinDescription(name, textAt(trn, 'MEMO'))
  if (description === '') {
    const check = textAt(trn, 'CHECKNUM')
    description = check !== undefined ? `CHECK ${check}` : (textAt(trn, 'TRNTYPE') ?? '')
    warnings.push(warning('description-missing', line))
  }
  const tx: ParsedTransaction = { date, amountMinor, description, line }
  const fitid = textAt(trn, 'FITID')
  if (fitid !== undefined) tx.externalId = fitid
  return tx
}

function readStatement(
  stmt: Element,
  format: 'ofx' | 'qfx',
  org: string | undefined,
  fileCurrency: string | undefined,
  seen: Set<Element>,
): ParsedStatement | { error: string } {
  const warnings: ParseWarning[] = []
  const declared = textAt(stmt, 'CURDEF')
  const currency = currencyCode(declared) ?? fileCurrency
  if (currency === undefined) return { error: 'currency-required' }
  if (declared !== undefined && currencyCode(declared) === undefined) warnings.push(warning('currency-invalid', stmt.line, declared))

  const from = child(stmt, 'BANKACCTFROM') ?? child(stmt, 'CCACCTFROM')
  const account: ParsedStatement['account'] = { currency }
  const acctId = textAt(from, 'ACCTID')
  if (acctId !== undefined) account.externalId = acctId
  else warnings.push(warning('account-id-missing', stmt.line))
  const type = stmt.name === 'CCSTMTRS' ? 'credit-card' : ACCOUNT_TYPES[(textAt(from, 'ACCTTYPE') ?? '').toUpperCase()]
  if (type !== undefined) account.type = type
  const institution = org ?? textAt(from, 'BANKID')
  if (institution !== undefined) account.institution = institution

  const transactions: ParsedTransaction[] = []
  const checkId = duplicateIdChecker(warnings)
  for (const trn of children(child(stmt, 'BANKTRANLIST'), 'STMTTRN')) {
    seen.add(trn)
    const tx = readTransaction(trn, currency, warnings)
    if (tx === undefined) continue
    checkId(tx.externalId, trn.line)
    transactions.push(tx)
  }

  // LEDGERBAL is the booked balance. AVAILBAL is left out: it includes holds and, on a card,
  // the credit limit, so it would not reconcile with the transactions.
  const balances: ParsedBalance[] = []
  const ledger = child(stmt, 'LEDGERBAL')
  if (ledger !== undefined) {
    const date = readOfxDate(textAt(ledger, 'DTASOF'))
    const amount = readDecimal(textAt(ledger, 'BALAMT') ?? '', currency)
    if (date !== undefined && amount.ok) balances.push({ date, amountMinor: amount.minor })
    else warnings.push(warning('balance-invalid', ledger.line))
  }
  return { format, account, transactions, balances, warnings }
}

/** Every descendant with this name, including inside one another. */
function allNamed(root: Element, name: string): Element[] {
  const out: Element[] = []
  const pending = [root]
  while (pending.length > 0) {
    const e = pending.pop() as Element
    if (e.name === name) out.push(e)
    pending.push(...e.children)
  }
  return out.sort((a, b) => a.line - b.line)
}

/** Reads an OFX or QFX file. Never throws. */
export function parseOfx(bytes: Uint8Array, options: ParseOptions = {}): ParseResult {
  return guarded(bytes, options, () => {
    const decoded = decodeText(bytes, { declared: sniffDeclaredEncoding(bytes) })
    const fileWarnings = [...decoded.warnings]
    const tree = parseTree(decoded.text, fileWarnings)
    if (!tree.ok) return failure(tree.code, tree.line === undefined ? undefined : `line ${tree.line}`)
    const root = tree.root
    if (root.name.toUpperCase() !== 'OFX') return failure('ofx-malformed', `root ${root.name.slice(0, 40)}`)

    const format = findAll(root, 'INTU.BID').length > 0 ? 'qfx' : 'ofx'
    const org = textAt(root, 'SIGNONMSGSRSV1/SONRS/FI/ORG')
    const stmts = [...findAll(root, 'STMTRS'), ...findAll(root, 'CCSTMTRS')].sort((a, b) => a.line - b.line)
    if (stmts.length === 0) return failure('ofx-no-statement')

    const statements: ParsedStatement[] = []
    const seen = new Set<Element>()
    for (const stmt of stmts) {
      const s = readStatement(stmt, format, org, options.currency, seen)
      if ('error' in s) return failure(s.error, `line ${stmt.line}`)
      statements.push(s)
    }
    // Safety net: a transaction found anywhere in the tree but not where a statement keeps
    // them (a structure no rule above foresaw) is reported, never dropped in silence.
    const unread = allNamed(root, 'STMTTRN').filter((e) => !seen.has(e))
    if (unread.length > 0) fileWarnings.push(warning('transactions-not-read', (unread[0] as Element).line, `${unread.length} STMTTRN`))
    ;(statements[0] as ParsedStatement).warnings.unshift(...fileWarnings)
    return { ok: true, statements }
  })
}
