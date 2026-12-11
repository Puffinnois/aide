// Header words banks use, in English, French and French-Canadian, as data. Entries are written
// the way normaliseHeaderCell leaves a cell: lower case, no accents, single spaces.
import { normaliseHeaderCell } from '@aide/shared'

export type HeaderRole =
  | 'operation-date'
  | 'date'
  | 'value-date'
  | 'description'
  | 'amount'
  | 'debit'
  | 'credit'
  /** Says whether the row is a debit or a credit; confirmed from the values. */
  | 'indicator'
  | 'balance'
  | 'id'
  | 'currency'
  | 'account'

const EXACT: Readonly<Record<HeaderRole, readonly string[]>> = {
  'operation-date': [
    'date operation', 'date d operation', 'date de l operation', 'date de operation', 'date des operations', 'date op', 'dateop',
    'date comptable', 'date de comptabilisation', 'date comptabilisation', 'date de transaction', 'date transaction',
    'date de la transaction', 'date d inscription', 'date de l opération', 'transaction date', 'posting date', 'posted date',
    'date posted', 'completed date', 'date completed', 'started date', 'booking date', 'booked date', 'date of transaction', 'trans date', 'post date',
  ],
  date: ['date', 'dates', 'jour'],
  'value-date': ['date de valeur', 'date valeur', 'dateval', 'date val', 'value date', 'valeur'],
  description: [
    'libelle', 'libelles', 'libelle operation', 'libelle de l operation', 'libelle simplifie', 'libelle complet', 'label',
    'description', 'descriptions', 'description de l operation', 'details', 'detail', 'detail de l ecriture', 'details de l operation',
    'nature de l operation', 'nature', 'intitule', 'operation', 'operations', 'memo', 'name', 'payee', 'beneficiaire', 'narrative',
    'transaction description', 'transaction details', 'merchant', 'merchant name', 'commercant', 'informations complementaires',
    'information complementaire', 'remarque', 'communication',
  ],
  amount: [
    'montant', 'montants', 'montant de l operation', 'montant operation', 'montant transaction', 'montant de la transaction',
    'amount', 'transaction amount', 'somme', 'net amount', 'valeur de l operation',
  ],
  debit: [
    'debit', 'debits', 'montant debit', 'debit amount', 'retrait', 'retraits', 'montant retrait', 'withdrawal', 'withdrawals',
    'withdrawal amount', 'money out', 'paid out', 'sortie', 'sorties', 'depense', 'depenses', 'decaissement',
  ],
  credit: [
    'credit', 'credits', 'montant credit', 'credit amount', 'depot', 'depots', 'montant depot', 'deposit', 'deposits',
    'deposit amount', 'money in', 'paid in', 'entree', 'entrees', 'encaissement',
  ],
  indicator: [
    'debit credit', 'credit debit', 'dc', 'cd', 'd c', 'c d', 'sens', 'cr dr', 'dr cr', 'type', 'transaction type',
    'type de transaction', 'type d operation', 'type operation', 'transaction',
  ],
  balance: [
    'solde', 'soldes', 'solde courant', 'nouveau solde', 'solde apres operation', 'solde progressif', 'balance', 'running balance',
    'account balance after', 'balance after',
  ],
  id: [
    'reference', 'ref', 'id', 'transaction id', 'id transaction', 'reference transaction', 'reference de l operation',
    'numero de transaction', 'no de transaction', 'n de transaction', 'numero d operation', 'no d operation', 'fitid',
    'transaction reference', 'reference number',
  ],
  currency: ['devise', 'currency', 'monnaie', 'ccy', 'code devise', 'currency code'],
  account: [
    'compte', 'numero de compte', 'no de compte', 'n de compte', 'numero compte', 'no compte', 'compte bancaire', 'account',
    'account number', 'accountnum', 'account no', 'iban',
  ],
}

// Longer headers starting with one of these ("Description 1", "Libellé complet de l'opération").
const PREFIXES: ReadonlyArray<readonly [HeaderRole, string]> = [
  ['value-date', 'date de valeur '],
  ['value-date', 'value date '],
  ['operation-date', 'date d operation '],
  ['operation-date', 'transaction date '],
  ['description', 'description '],
  ['description', 'libelle '],
  ['description', 'details '],
  ['description', 'detail '],
  ['description', 'memo '],
  ['debit', 'debit '],
  ['debit', 'retrait '],
  ['debit', 'withdrawal '],
  ['credit', 'credit '],
  ['credit', 'depot '],
  ['credit', 'deposit '],
  ['amount', 'montant '],
  ['amount', 'amount '],
  ['balance', 'solde '],
]

// Units banks append to amount headers: "Débit euros", "Montant (EUR)", "CAD$".
const UNITS: Readonly<Record<string, string>> = {
  eur: 'EUR', euro: 'EUR', euros: 'EUR', cad: 'CAD', usd: 'USD', chf: 'CHF', gbp: 'GBP',
}

// Words that mark a French header, for defaults the data cannot settle (day-first dates).
const FRENCH_WORDS = new Set([
  'libelle', 'montant', 'solde', 'retrait', 'depot', 'devise', 'compte', 'operation', 'valeur', 'date de valeur', 'date operation',
])

export interface HeaderReading {
  role?: HeaderRole
  /** A currency named in the header itself ("Montant (EUR)"). */
  currency?: string
  /** True when the role came from an exact entry rather than a prefix. */
  exact: boolean
}

const EXACT_INDEX = new Map<string, HeaderRole>()
for (const [role, words] of Object.entries(EXACT) as [HeaderRole, readonly string[]][]) {
  for (const w of words) if (!EXACT_INDEX.has(normaliseHeaderCell(w))) EXACT_INDEX.set(normaliseHeaderCell(w), role)
}

/** What a header cell is, if the vocabulary knows it. */
export function readHeaderCell(cell: string): HeaderReading {
  const words = normaliseHeaderCell(cell).split(' ').filter((w) => w !== '')
  let currency: string | undefined
  const kept = words.filter((w) => {
    const unit = UNITS[w]
    if (unit === undefined) return true
    currency ??= unit
    return false
  })
  // "Montant en euros" -> "montant"; "CAD$" -> "" with a currency: an amount column.
  if (currency !== undefined && kept[kept.length - 1] === 'en') kept.pop()
  const name = kept.join(' ')
  const reading = (role: HeaderRole | undefined, exact: boolean): HeaderReading => {
    const r: HeaderReading = { exact }
    if (role !== undefined) r.role = role
    if (currency !== undefined) r.currency = currency
    return r
  }
  if (name === '') return reading(currency === undefined ? undefined : 'amount', true)
  const exact = EXACT_INDEX.get(name)
  if (exact !== undefined) return reading(exact, true)
  for (const [role, prefix] of PREFIXES) if (name.startsWith(prefix)) return reading(role, false)
  return reading(undefined, false)
}

/** True when the header reads as French. */
export function looksFrench(cells: readonly string[]): boolean {
  return cells.some((c) => FRENCH_WORDS.has(normaliseHeaderCell(c)) || /[éèêà]/i.test(c))
}

/** Indicator values, compared after normaliseHeaderCell. */
export const DEBIT_VALUES = ['D', 'DR', 'DB', 'DBIT', 'Debit', 'Retrait', 'Withdrawal'] as const
export const CREDIT_VALUES = ['C', 'CR', 'CRDT', 'Credit', 'Depot', 'Deposit'] as const
