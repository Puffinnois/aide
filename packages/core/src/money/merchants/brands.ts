// Spellings of one chain that banks write differently, as data. A key that starts with `match`
// (whole words) becomes `key`, and the rest of it (a store, a city, a service word) is dropped:
// "e leclerc st etienne" and "leclerc" are one merchant. Kept short on purpose: only chains where
// what follows the brand never names a different payee. Matches and keys are folded keys.
import type { MovementKind } from './types.js'

export interface Brand {
  match: string
  key: string
  name: string
}

const brand = (key: string, name: string, ...also: string[]): Brand[] => [key, ...also].map((match) => ({ match, key, name }))

export const BRANDS: readonly Brand[] = [
  // Groceries
  ...brand('leclerc', 'E.Leclerc', 'e leclerc', 'centre leclerc', 'leclerc drive'),
  ...brand('monoprix', 'Monoprix', 'monop'),
  ...brand('carrefour city', 'Carrefour City', 'carrefourcity'),
  ...brand('carrefour market', 'Carrefour Market', 'carrefourmarket'),
  ...brand('carrefour express', 'Carrefour Express'),
  ...brand('carrefour contact', 'Carrefour Contact'),
  ...brand('carrefour banque', 'Carrefour Banque'),
  ...brand('intermarche', 'Intermarché', 'itm'),
  ...brand('auchan', 'Auchan'),
  ...brand('lidl', 'Lidl'),
  ...brand('aldi', 'Aldi'),
  ...brand('franprix', 'Franprix'),
  ...brand('picard', 'Picard', 'picard surgeles'),
  ...brand('biocoop', 'Biocoop'),
  ...brand('real canadian superstore', 'Real Canadian Superstore', 'real cdn supers', 'real cdn superstore', 'real canadian super', 'rcss'),
  ...brand('shoppers drug mart', 'Shoppers Drug Mart', 'shoppers drug', 'shoppersdrugmart'),
  // Dining
  ...brand('mcdonalds', "McDonald's", 'mc donalds', 'mcdo', 'mc do', 'mcdonald'),
  ...brand('burger king', 'Burger King'),
  ...brand('starbucks', 'Starbucks'),
  ...brand('tim hortons', 'Tim Hortons', 'tims', 'tim horton'),
  ...brand('aw', 'A&W'),
  ...brand('uber eats', 'Uber Eats', 'ubereats'),
  ...brand('deliveroo', 'Deliveroo'),
  // Transport
  ...brand('uber', 'Uber', 'uber trip', 'uber bv'),
  ...brand('sncf', 'SNCF', 'sncf internet', 'sncf connect', 'oui sncf', 'ouisncf'),
  ...brand('ratp', 'RATP'),
  ...brand('totalenergies', 'TotalEnergies', 'total energies'),
  ...brand('petro canada', 'Petro-Canada', 'petrocanada', 'petro can'),
  ...brand('canadian tire gas bar', 'Canadian Tire Gas Bar', 'cdn tire gasbar', 'cdn tire gas bar', 'canadian tire gasbar'),
  ...brand('canadian tire', 'Canadian Tire', 'cdn tire'),
  ...brand('blablacar', 'BlaBlaCar'),
  // Utilities and telecoms
  ...brand('edf', 'EDF'),
  ...brand('engie', 'Engie'),
  ...brand('free mobile', 'Free Mobile'),
  ...brand('freebox', 'Freebox', 'free telecom', 'free haut debit'),
  ...brand('sfr', 'SFR'),
  ...brand('orange', 'Orange'),
  ...brand('orange bank', 'Orange Bank'),
  ...brand('bouygues telecom', 'Bouygues Telecom', 'bouygtel', 'bouygues tel'),
  ...brand('hydro quebec', 'Hydro-Québec'),
  // Subscriptions and shopping
  ...brand('netflix', 'Netflix'),
  ...brand('spotify', 'Spotify'),
  ...brand('disney plus', 'Disney Plus', 'disneyplus'),
  ...brand('amazon prime', 'Amazon Prime', 'amzn prime', 'prime video', 'amazon prime video'),
  ...brand('amazon', 'Amazon', 'amzn', 'amzn mktp', 'amazon mktp', 'amazon payments', 'amazon eu', 'amazon marketplace'),
  ...brand('paypal', 'PayPal'),
  ...brand('ikea', 'IKEA'),
  ...brand('decathlon', 'Decathlon'),
  ...brand('fnac', 'Fnac'),
  ...brand('hm', 'H&M'),
  // Public bodies
  ...brand('dgfip', 'DGFiP', 'direction generale des finances publiques', 'finances publiques', 'tresor public'),
  ...brand('caf', 'CAF', 'caisse d allocations familiales'),
  ...brand('cpam', 'CPAM'),
  ...brand('urssaf', 'URSSAF'),
  ...brand('pole emploi', 'Pôle emploi'),
  ...brand('france travail', 'France Travail'),
]

/**
 * Fixed merchants for movements that name no payee, and the fallback when a description
 * normalises to nothing: every cash withdrawal is one merchant whatever the ATM.
 */
export const GENERIC_MERCHANTS: Readonly<Record<MovementKind, { key: string; name: string }>> = {
  card: { key: 'card payment', name: 'Card payment' },
  'direct-debit': { key: 'direct debit', name: 'Direct debit' },
  'bill-payment': { key: 'bill payment', name: 'Bill payment' },
  transfer: { key: 'transfer', name: 'Transfer' },
  'transfer-in': { key: 'transfer', name: 'Transfer' },
  'transfer-out': { key: 'transfer', name: 'Transfer' },
  withdrawal: { key: 'cash withdrawal', name: 'Cash withdrawal' },
  deposit: { key: 'deposit', name: 'Deposit' },
  cheque: { key: 'cheque', name: 'Cheque' },
  'cheque-deposit': { key: 'cheque deposit', name: 'Cheque deposit' },
  fee: { key: 'bank fee', name: 'Bank fee' },
  interest: { key: 'interest', name: 'Interest' },
  unknown: { key: 'unknown payee', name: 'Unknown payee' },
}
