// Which account a statement belongs to. Pure: given the accounts that exist and what the file and
// the caller say, a decision; the importer writes it.
//
// A statement with an account number:
//   1. the account with the same number at the same bank;
//   2. else the only account with that number, whatever the bank says. One bank writes its name
//      (OFX ORG) through one export path and its bank code (BANKID) through another, and a CSV
//      gives no bank at all; a user with the same account number at two banks is far rarer.
//      Two accounts with that number and neither at this bank: the user says which;
//   3. else, when one side is masked ("****1234", "XXXX XXXX XXXX 1234"), the only account of the
//      same currency whose number ends with the visible digits (at least four);
//   4. else, when accounts of the same currency without a number exist (an account first imported
//      from CSV exports that carry none, then exported as OFX): the one whose stored rows the
//      statement's rows match strongly (see isStrongEvidence), which then takes the number; the
//      caller's account or new account when the user has answered; otherwise the user says which.
//      Answered once, the account has its number and later files of it match by step 1;
//   5. else a new account.
// A statement without one (most CSV exports, every QIF file):
//   1. the caller's account;
//   2. else, for a CSV file, the only account of that currency bound to the profile that read it;
//   3. else a new account when no account of that currency exists at all: there is nothing to
//      choose from, and the user can rename it;
//   4. else the user says which.
// A matched account in another currency is refused, never mixed.
import type { Account, AccountType } from '@aide/shared'
import type { ParsedStatement } from '../types.js'

export interface NewAccountRequest {
  name: string
  type?: AccountType
  institution?: string
}

export interface AccountContext {
  accounts: readonly Account[]
  /** The caller's account (ImportOptions.accountId), already looked up. */
  target?: Account
  /**
   * The caller asked for a new account: for a statement without a number, or for a numbered one
   * that matches no account, rather than one of the accounts without a number it was asked about.
   */
  newAccount?: NewAccountRequest
  /** The CSV profile that read the file. */
  profile?: { id: string; name: string; institution: string | null }
  /** The file holds a single statement, so the caller's account applies to it even when it has a number. */
  single: boolean
  /** A last-resort name for a new account, e.g. the file name without extension. */
  fallbackName?: string
  /** How well a statement's rows match an account's stored rows (the importer reads the database). */
  evidence?: (statement: ParsedStatement, account: Account) => ContentEvidence
}

/** The statement's rows dated within the account's stored range, and how many of them deduplication finds stored. */
export interface ContentEvidence {
  overlap: number
  matched: number
}

/**
 * Fewest matching rows that tie a numbered statement to an account without a number. A month of
 * an everyday account has dozens of rows; two different accounts sharing a rent and a salary
 * agree on two or three a month.
 */
export const CONTENT_MIN_ROWS = 5
/** Least share of the statement's rows inside the account's stored range that must match, in percent. */
export const CONTENT_MIN_SHARE_PERCENT = 80

/**
 * Strong evidence: at least CONTENT_MIN_ROWS of the statement's rows are found stored in the
 * account, and they are at least 80 % of its rows dated within the account's stored range. Both:
 * the count keeps a few shared payments (the same rent in two accounts) from deciding, the share
 * keeps a long statement that happens to repeat five amounts from deciding.
 */
export function isStrongEvidence(e: ContentEvidence | undefined): boolean {
  return e !== undefined && e.matched >= CONTENT_MIN_ROWS && e.matched * 100 >= e.overlap * CONTENT_MIN_SHARE_PERCENT
}

export type AccountDecision =
  | { kind: 'existing'; account: Account; how: 'external-id' | 'external-id-other-bank' | 'masked' | 'caller' | 'profile' | 'same-file' }
  /**
   * An account without a number takes the statement's: the caller's account, or the one its rows
   * match (`evidence` set).
   */
  | { kind: 'learn'; account: Account; externalId: string; institution: string | null; evidence?: ContentEvidence }
  | {
      kind: 'create'
      key: string
      account: { name: string; nameIsDefault: boolean; type: AccountType; currency: string; institution: string | null; externalId: string | null }
    }
  | { kind: 'ask'; candidates: string[] }
  | { kind: 'refuse'; code: 'currency-mismatch' | 'account-mismatch'; detail: string }

/** Spaces and dashes are layout, not part of the number: "FR76 3000 ..." is "FR763000...". */
export function normaliseAccountNumber(raw: string): string {
  return raw.replace(/[\s-]+/g, '').toUpperCase()
}

const MASK = /[*•#]|X{3,}/

/** The digits a masked number shows, or undefined for a number that is not masked. */
export function visibleTail(number: string): string | undefined {
  if (!MASK.test(number)) return undefined
  const m = /([0-9]+)$/.exec(number)
  return m ? m[1] : ''
}

function maskedMatch(a: string, b: string): boolean {
  const ta = visibleTail(a)
  const tb = visibleTail(b)
  if (ta === undefined && tb === undefined) return false
  const tail = ta !== undefined && tb !== undefined ? (ta.length <= tb.length ? ta : tb) : (ta ?? tb ?? '')
  if (tail.length < 4) return false
  const other = tail === ta ? (tb ?? b) : (ta ?? a)
  return other.endsWith(tail)
}

const sameBank = (a: string | null, b: string | undefined) => (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase()

/**
 * Whether matching an account by its number alone is worth telling the user: only when the file
 * names a bank, the account's bank name came from a statement file too, and they differ. A CSV
 * names no bank, so there is nothing to compare; an account bound to a CSV profile may carry the
 * profile's display name ("Royal Bank of Canada"), which a file's ORG ("RBC") or BANKID never
 * equals. Neither is anything the user could act on.
 */
function otherBankWorthSaying(account: Account, statement: ParsedStatement): boolean {
  const named = statement.account.institution?.trim()
  return named !== undefined && named !== '' && account.institution !== null && account.bankProfileId === null
}

/** The last four characters of an account number, for a display name that does not spell it out. */
function shortNumber(n: string): string {
  const clean = normaliseAccountNumber(n).replace(/[^0-9A-Z]/g, '')
  return clean.length <= 4 ? clean : `…${clean.slice(-4)}`
}

/**
 * The name of an account a statement creates: the name the file gives it (a QIF account), else one
 * made up from the bank and the number, which the interface replaces with a label of its own.
 */
function newAccountName(statement: ParsedStatement, ctx: AccountContext): { name: string; nameIsDefault: boolean } {
  const parsed = statement.account.name?.trim()
  if (parsed) return { name: parsed.slice(0, 120), nameIsDefault: false }
  return { name: madeUpName(statement, ctx), nameIsDefault: true }
}

function madeUpName(statement: ParsedStatement, ctx: AccountContext): string {
  // A bank code (OFX BANKID) is no name; a bank's name is.
  const bank = statement.account.institution?.trim() || ctx.profile?.institution?.trim() || ctx.profile?.name
  const bankName = bank !== undefined && bank !== '' && !/^[0-9]+$/.test(bank) ? bank : undefined
  const number = statement.account.externalId === undefined ? undefined : shortNumber(statement.account.externalId)
  const parts = [bankName, number].filter((p): p is string => p !== undefined && p !== '')
  if (parts.length > 0) return parts.join(' ').slice(0, 120)
  return (ctx.fallbackName?.trim() || `${statement.format.toUpperCase()} ${statement.account.currency ?? ''}`.trim()).slice(0, 120)
}

function checkCurrency(account: Account, currency: string): AccountDecision | undefined {
  return account.currency === currency ? undefined : { kind: 'refuse', code: 'currency-mismatch', detail: `file ${currency}, account ${account.currency}` }
}

function byNumber(statement: ParsedStatement, accounts: readonly Account[]): AccountDecision | { kind: 'none' } {
  const number = normaliseAccountNumber(statement.account.externalId as string)
  const currency = statement.account.currency as string
  const numbered = accounts.filter((a) => a.externalId !== null)
  const same = numbered.filter((a) => normaliseAccountNumber(a.externalId as string) === number)
  const exact = same.filter((a) => sameBank(a.institution, statement.account.institution))
  if (exact.length === 1) return { kind: 'existing', account: exact[0] as Account, how: 'external-id' }
  if (same.length === 1) {
    const account = same[0] as Account
    return { kind: 'existing', account, how: otherBankWorthSaying(account, statement) ? 'external-id-other-bank' : 'external-id' }
  }
  if (same.length > 1) return { kind: 'ask', candidates: same.map((a) => a.id) }
  const masked = numbered.filter((a) => a.currency === currency && maskedMatch(normaliseAccountNumber(a.externalId as string), number))
  if (masked.length === 1) return { kind: 'existing', account: masked[0] as Account, how: 'masked' }
  if (masked.length > 1) return { kind: 'ask', candidates: masked.map((a) => a.id) }
  return { kind: 'none' }
}

/** The decision for one statement. The statement's currency must be known. */
export function resolveAccount(statement: ParsedStatement, ctx: AccountContext): AccountDecision {
  const currency = statement.account.currency as string
  const type = statement.account.type ?? 'checking'
  const { target } = ctx

  if (statement.account.externalId !== undefined) {
    const found = byNumber(statement, ctx.accounts)
    if (target !== undefined && ctx.single) {
      if (found.kind === 'existing') {
        if (found.account.id !== target.id) return { kind: 'refuse', code: 'account-mismatch', detail: 'the file names another account' }
        return checkCurrency(found.account, currency) ?? found
      }
      if (target.externalId !== null) return { kind: 'refuse', code: 'account-mismatch', detail: 'the account has another number' }
      return (
        checkCurrency(target, currency) ?? {
          kind: 'learn',
          account: target,
          externalId: statement.account.externalId,
          institution: target.institution ?? statement.account.institution ?? null,
        }
      )
    }
    if (found.kind === 'existing') return checkCurrency(found.account, currency) ?? found
    if (found.kind === 'ask') return found
    const externalId = statement.account.externalId
    const learn = (account: Account, evidence?: ContentEvidence): AccountDecision => {
      const d: AccountDecision = { kind: 'learn', account, externalId, institution: account.institution ?? statement.account.institution ?? null }
      if (evidence !== undefined) d.evidence = evidence
      return d
    }
    const unnumbered = ctx.accounts.filter((a) => a.externalId === null && a.currency === currency)
    if (unnumbered.length > 0 && ctx.newAccount === undefined) {
      // The user's answer for a file of several statements: the account goes to the one asking for it.
      if (target !== undefined && unnumbered.some((a) => a.id === target.id)) return learn(target)
      const scored = unnumbered.map((account) => ({ account, evidence: ctx.evidence?.(statement, account) }))
      const strong = scored.filter((x) => isStrongEvidence(x.evidence))
      if (strong.length === 1) return learn((strong[0] as (typeof strong)[number]).account, strong[0]?.evidence)
      return { kind: 'ask', candidates: unnumbered.map((a) => a.id) }
    }
    const institution = statement.account.institution ?? ctx.newAccount?.institution ?? ctx.profile?.institution ?? null
    const given = ctx.single ? ctx.newAccount?.name.trim().slice(0, 120) : undefined
    const named = given ? { name: given, nameIsDefault: false } : newAccountName(statement, ctx)
    return {
      kind: 'create',
      key: `${(institution ?? '').toLowerCase()}\u0000${normaliseAccountNumber(externalId)}`,
      account: { ...named, type: ctx.newAccount?.type ?? type, currency, institution, externalId },
    }
  }

  if (target !== undefined) return checkCurrency(target, currency) ?? { kind: 'existing', account: target, how: 'caller' }
  const create = ({ name, nameIsDefault }: { name: string; nameIsDefault: boolean }, t: AccountType, institution: string | null): AccountDecision => ({
    kind: 'create',
    key: `\u0001${name}\u0000${currency}`,
    account: { name, nameIsDefault, type: t, currency, institution, externalId: null },
  })
  if (ctx.newAccount !== undefined) {
    const name = ctx.newAccount.name.trim().slice(0, 120)
    return create({ name, nameIsDefault: false }, ctx.newAccount.type ?? type, ctx.newAccount.institution ?? ctx.profile?.institution ?? null)
  }
  if (ctx.profile !== undefined) {
    const bound = ctx.accounts.filter((a) => a.bankProfileId === ctx.profile?.id && a.currency === currency)
    if (bound.length === 1) return { kind: 'existing', account: bound[0] as Account, how: 'profile' }
  }
  const candidates = ctx.accounts.filter((a) => a.currency === currency)
  if (candidates.length === 0) return create(newAccountName(statement, ctx), type, ctx.profile?.institution ?? null)
  return { kind: 'ask', candidates: candidates.map((a) => a.id) }
}
