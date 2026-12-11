// The built-in rule table (spec §7.6 step 2), as data: common French and Canadian payees and
// generic words, each mapped to a category. Patterns are merchant keys as normaliseDescription
// writes them (lower case, no accents, single spaces). How a rule matches and which one wins is
// in match.ts; integrity (valid categories, no duplicate, shadowed or redundant entry, patterns
// in normalised form) is checked by the tests.
//
// A rule is about the payee, not the transaction: a refund from a supermarket is still
// `groceries` (a positive amount in a spending category reduces that spending), never income.
// Rules that only make sense one way carry a direction or kinds condition.
import type { Category } from '@aide/shared'
import type { MerchantRule, MovementKind } from './types.js'

interface Group {
  category: Category
  exact?: readonly string[]
  prefix?: readonly string[]
  token?: readonly string[]
}

const TRANSFER_KINDS: readonly MovementKind[] = ['transfer', 'transfer-in', 'transfer-out']
/** For brands that are also first names or surnames: a transfer to "Paul Rogers" is a person. */
const NOT_TRANSFER: readonly MovementKind[] = ['card', 'direct-debit', 'bill-payment', 'unknown']

const GROUPS: readonly Group[] = [
  {
    category: 'groceries',
    prefix: [
      'carrefour', 'auchan', 'leclerc', 'intermarche', 'super u', 'hyper u', 'u express', 'casino', 'monoprix',
      'franprix', 'lidl', 'aldi', 'picard', 'biocoop', 'grand frais', 'loblaws', 'no frills', 'maxi', 'provigo',
      'metro', 'sobeys', 'real canadian superstore', 'costco',
    ],
    token: [
      'boulangerie', 'patisserie', 'epicerie', 'primeur', 'fromagerie', 'boucherie', 'supermarche', 'grocery',
      'bakery', 'marche', 'depanneur', 'iga', 'safeway',
    ],
  },
  {
    category: 'dining',
    prefix: [
      'mcdonalds', 'quick', 'kfc', 'subway', 'starbucks', 'brioche doree', 'five guys', 'dominos', 'uber eats',
      'deliveroo', 'just eat', 'tim hortons', 'aw', 'skip the dishes', 'doordash', 'wendys',
    ],
    token: [
      'restaurant', 'resto', 'brasserie', 'bistrot', 'bistro', 'cafe', 'pizzeria', 'pizza', 'sushi', 'kebab', 'burger',
      'creperie', 'traiteur', 'bar', 'pub', 'grill', 'coffee', 'tacos',
    ],
  },
  {
    category: 'transport',
    prefix: [
      'sncf', 'ratp', 'navigo', 'blablacar', 'uber', 'esso', 'shell', 'indigo', 'air france',
      'easyjet', 'ryanair', 'ouigo', 'petro canada', 'canadian tire gas bar', 'stm', 'presto', 'ttc', 'translink',
      'via rail', 'air canada', 'westjet', 'lyft', 'saaq',
    ],
    token: ['parking', 'peage', 'autoroute', 'autoroutes', 'carburant', 'station service', 'gasbar', 'gas bar', 'fuel', 'taxi'],
  },
  {
    category: 'utilities',
    prefix: [
      'edf', 'engie', 'ekwateur', 'grdf', 'veolia', 'suez', 'orange', 'sosh', 'sfr', 'red by sfr', 'byou',
      'free mobile', 'freebox', 'enbridge', 'energir', 'videotron', 'telus', 'fido', 'koodo', 'freedom mobile',
      'cogeco',
    ],
    token: ['electricite', 'hydro', 'telecom', 'internet', 'energie'],
  },
  {
    category: 'subscriptions',
    prefix: [
      'netflix', 'spotify', 'deezer', 'disney plus', 'canal', 'amazon prime', 'apple', 'google', 'youtube',
      'microsoft', 'adobe', 'dropbox', 'openai', 'basic fit', 'l orange bleue', 'goodlife', 'energie cardio',
    ],
    token: ['abonnement', 'subscription', 'fitness', 'gym'],
  },
  {
    category: 'insurance',
    prefix: [
      'axa', 'maif', 'macif', 'maaf', 'matmut', 'mma', 'gmf', 'allianz', 'generali', 'groupama', 'aviva', 'abeille',
      'mgen', 'ag2r', 'intact', 'sun life', 'manulife', 'canada life',
    ],
    token: ['assurance', 'assurances', 'insurance', 'mutuelle', 'prevoyance'],
  },
  {
    category: 'health',
    prefix: [
      'doctolib', 'cpam', 'ameli', 'jean coutu', 'pharmaprix', 'shoppers drug mart', 'uniprix', 'rexall', 'afflelou',
      'clinique',
    ],
    token: [
      'pharmacie', 'pharmacy', 'medecin', 'docteur', 'dentiste', 'dentaire', 'opticien', 'optique', 'kine',
      'osteopathe', 'laboratoire', 'hopital', 'clinic', 'dental', 'physio', 'medical', 'sante', 'radiologie',
    ],
  },
  {
    category: 'taxes',
    prefix: [
      'dgfip', 'urssaf', 'antai', 'receiver general', 'canada revenue', 'agence du revenu', 'revenu quebec', 'tresor',
    ],
    token: ['impot', 'impots', 'taxe', 'taxes', 'tax'],
  },
  {
    category: 'rent',
    prefix: ['foncia', 'nexity', 'citya', 'hlm'],
    token: ['loyer', 'loyers', 'syndic', 'rent', 'copropriete'],
  },
  {
    category: 'fees',
    prefix: [
      'frais', 'commission', 'commissions', 'cotisation', 'cotis', 'agios', 'interets debiteurs', 'service charge',
      'nsf', 'overdraft', 'interest charge',
    ],
    token: ['fee', 'fees'],
  },
  {
    category: 'cash',
    exact: ['cash withdrawal'],
  },
  {
    category: 'transfers',
    prefix: [
      'payment thank you', 'paiement merci', 'credit card payment', 'payment received', 'top up', 'revolut', 'wise',
      'wealthsimple', 'questrade', 'tfsa', 'rrsp', 'reer', 'celi',
    ],
  },
  {
    category: 'shopping',
    prefix: [
      'amazon', 'fnac', 'darty', 'boulanger', 'decathlon', 'ikea', 'leroy merlin', 'castorama', 'zara', 'hm', 'uniqlo',
      'galeries lafayette', 'cdiscount', 'vinted', 'leboncoin', 'aliexpress', 'shein', 'temu', 'zalando', 'action',
      'sephora', 'canadian tire', 'walmart', 'best buy', 'home depot', 'dollarama', 'bureau en gros', 'apple store',
      'ebay',
    ],
    token: ['librairie', 'bookstore', 'fleuriste', 'tabac', 'presse', 'quincaillerie'],
  },
  {
    // Not groceries or telecoms although the name starts like the chain: these are banks.
    category: 'other',
    exact: ['carrefour banque', 'orange bank'],
  },
]

/** Rules that depend on the movement, read from the whole description where noted. */
const CONDITIONAL: readonly MerchantRule[] = [
  // Pay and benefits: money in with a pay word anywhere in the text, or from a known body.
  ...['salaire', 'salary', 'paie', 'payroll', 'remuneration', 'pension', 'retraite', 'allocation', 'allocations', 'indemnites']
    .map((pattern): MerchantRule => ({ match: 'token', pattern, on: 'text', direction: 'in', category: 'income' })),
  ...['caf', 'pole emploi', 'france travail', 'carsat', 'cnav', 'agirc arrco', 'msa', 'govt canada', 'gouv canada', 'gouv quebec', 'gouv du quebec']
    .map((pattern): MerchantRule => ({ match: 'prefix', pattern, direction: 'in', category: 'income' })),
  // Rent paid by transfer: the purpose word is not in the key (the landlord is), but in the text.
  ...['loyer', 'loyers', 'rent'].map((pattern): MerchantRule => ({ match: 'token', pattern, on: 'text', direction: 'out', category: 'rent' })),
  // Own savings and investment accounts, when the line is a transfer.
  ...['epargne', 'livret', 'compte commun', 'compte joint', 'savings', 'ldd', 'assurance vie', 'virement interne', 'compte a compte']
    .map((pattern): MerchantRule => ({ match: 'token', pattern, on: 'text', kinds: TRANSFER_KINDS, category: 'transfers' })),
  // TotalEnergies sells fuel at the pump and electricity by direct debit.
  { match: 'prefix', pattern: 'totalenergies', kinds: ['card', 'unknown'], category: 'transport' },
  { match: 'prefix', pattern: 'totalenergies', kinds: ['direct-debit', 'bill-payment'], category: 'utilities' },
  { match: 'prefix', pattern: 'total', kinds: ['card'], category: 'transport' },
  { match: 'prefix', pattern: 'bp', kinds: ['card'], category: 'transport' },
  // Chains whose name is also a first name, a surname or a word.
  ...(
    [
      ['paul', 'dining'], ['jules', 'shopping'], ['but', 'shopping'], ['alan', 'insurance'], ['april', 'insurance'],
      ['bell', 'utilities'], ['rogers', 'utilities'], ['dr', 'health'],
    ] as const
  ).map(([pattern, category]): MerchantRule => ({ match: 'prefix', pattern, kinds: NOT_TRANSFER, category })),
]

/** Kind-level defaults: the weakest rules, used when nothing names the payee. */
const BY_KIND: readonly MerchantRule[] = [
  { match: 'kind', pattern: 'withdrawal', category: 'cash' },
  { match: 'kind', pattern: 'fee', category: 'fees' },
  { match: 'kind', pattern: 'interest', category: 'income' },
]

function flatten(groups: readonly Group[]): MerchantRule[] {
  return groups.flatMap((g) => [
    ...(g.exact ?? []).map((pattern): MerchantRule => ({ match: 'exact', pattern, category: g.category })),
    ...(g.prefix ?? []).map((pattern): MerchantRule => ({ match: 'prefix', pattern, category: g.category })),
    ...(g.token ?? []).map((pattern): MerchantRule => ({ match: 'token', pattern, category: g.category })),
  ])
}

export const BUILTIN_RULES: readonly MerchantRule[] = [...flatten(GROUPS), ...CONDITIONAL, ...BY_KIND]
