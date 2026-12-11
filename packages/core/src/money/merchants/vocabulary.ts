// Words the normaliser recognises in bank descriptions, as data. Entries are written the way a
// description is folded before it is compared: upper case, no accents. The payment-rail
// prefixes are regular expressions because banks vary spacing and abbreviations inside them.
import type { MovementKind } from './types.js'

/**
 * Payment-rail prefixes, tried in order at the start of the description; the first that matches
 * is removed and gives the movement's kind. Longer and more specific forms come first.
 */
export const RAIL_PREFIXES: readonly (readonly [RegExp, MovementKind])[] = [
  // Card payments
  [/^PAIEMENT (?:PAR )?CARTE(?: BANCAIRE)?(?! DE CREDIT)\b/i, 'card'],
  [/^(?:ACHAT|FACTURE|FACT|DEBIT) (?:PAR )?(?:CB|CARTE)\b/i, 'card'],
  [/^(?:CONTACTLESS )?INTERAC (?:RETAIL )?(?:PURCHASE|PURCH)\b/i, 'card'],
  [/^(?:IDP|POS|VISA DEBIT|DEBIT) (?:PURCHASE|PURCH|ACHAT)\b/i, 'card'],
  [/^(?:ACHAT INTERAC|PAIEMENT DIRECT|ACHAT DIRECT)\b/i, 'card'],
  [/^(?:POS|IDP|PURCHASE)\b/i, 'card'],
  [/^(?:CARTE|CB)\b(?! (?:DE )?CREDIT\b)/i, 'card'],
  // Direct debits and pre-authorised payments
  [/^(?:PRLV|PRLVT|PRELEVEMENT)(?: SEPA)?(?: EUROPEEN)?(?: (?:RECU|EMIS|COR1|CORE|B2B))?\b/i, 'direct-debit'],
  [/^PRE-?AUTH(?:ORI[SZ]ED)? (?:DEBIT|PAYMENT|PMT)\b/i, 'direct-debit'],
  [/^(?:DEBIT|PAIEMENT) PRE-?AUTORISE\b/i, 'direct-debit'],
  [/^PAD(?= ?-| (?:DEBIT|PMT|PAYMENT)\b)(?: (?:DEBIT|PMT|PAYMENT))?/i, 'direct-debit'],
  [/^MISC(?:ELLANEOUS)? (?:PAYMENT|PMT)\b/i, 'direct-debit'],
  [/^(?:ECHEANCE|ECH)\b/i, 'direct-debit'],
  // Bill payments the holder makes from online banking
  [/^(?:ONLINE BANKING|ONLINE|INTERNET|TELEBANKING|WEB|MOBILE)(?: BILL)? (?:PAYMENT|PMT)\b/i, 'bill-payment'],
  [/^BILL (?:PAYMENT|PMT)\b/i, 'bill-payment'],
  [/^PAIEMENT (?:DE )?FACTURES?\b/i, 'bill-payment'],
  // Transfers. A direction word, when the bank writes one, says which way the money went.
  [/^(?:VIR(?:EMENT)?|VRT|VIRT)(?: SEPA)?(?: INST(?:ANTANE)?)?(?: (?:RECU|EN VOTRE FAVEUR))(?: (?:DE|FROM))?\b/i, 'transfer-in'],
  [/^(?:VIR(?:EMENT)?|VRT|VIRT)(?: SEPA)?(?: INST(?:ANTANE)?)? (?:DE|FROM)\b/i, 'transfer-in'],
  [/^(?:VIR(?:EMENT)?|VRT|VIRT)(?: SEPA)?(?: INST(?:ANTANE)?)? (?:EMIS|POUR|VERS|A|TO)(?: (?:VERS|POUR|A))?\b/i, 'transfer-out'],
  [/^(?:VIR(?:EMENT)?|VRT|VIRT)(?: SEPA)?(?: (?:INST(?:ANTANE)?|PERM(?:ANENT)?|INTERAC))?\b/i, 'transfer'],
  [/^EVI\b/i, 'transfer'],
  [/^(?:INTERAC )?E-?TRANSFER(?: SENT| RECEIVED| AUTODEPOSIT)?(?: (?:TO|FROM)\b)?/i, 'transfer'],
  [/^(?:SEND|SENT) E-?TFR\b/i, 'transfer-out'],
  [/^E-?TFR\b/i, 'transfer'],
  [/^(?:EFT|DIRECT|PAYROLL|PAY) (?:DEPOSIT|DEP)(?: FROM)?\b/i, 'transfer-in'],
  [/^DEPOT (?:DIRECT|PAIE|DE PAIE)\b/i, 'transfer-in'],
  [/^(?:ONLINE )?(?:TRANSFER|TFR)[- ]?(?:FROM|FR)\b/i, 'transfer-in'],
  [/^(?:ONLINE )?(?:TRANSFER|TFR)[- ]?TO\b/i, 'transfer-out'],
  [/^(?:TRANSFER|TFR)\b/i, 'transfer'],
  // Cash and cheques
  [/^(?:RETRAIT|WITHDRAWAL|(?:ATM|ABM|CASH|INSTANT TELLER) WITHDRAWAL)\b/i, 'withdrawal'],
  [/^(?:REMISE|REM) (?:DE )?(?:CHQ|CHEQUES?)\b/i, 'cheque-deposit'],
  [/^(?:CHQ|CHEQUE|CHECK)\b/i, 'cheque'],
  [/^(?:(?:INSTANT TELLER|MOBILE|ATM|ABM|BRANCH) )?(?:DEPOSIT|DEPOT|VERSEMENT)(?: (?:ESPECES|CASH|MOBILE|ATM|ABM|GUICHET|BRANCH))?\b/i, 'deposit'],
  [/^INTERAC\b/i, 'card'],
]

/**
 * Multi-word rail phrases that are unambiguous wherever they appear: at the start, in the middle
 * (CIBC's MEMO fields) or at the end (a QFX whose NAME is the payee and MEMO the rail). Each is
 * removed and sets the kind, as a leading prefix does.
 */
export const RAIL_PHRASES: readonly (readonly [RegExp, MovementKind])[] = [
  [/\bPRE-?AUTH(?:ORI[SZ]ED)? (?:DEBIT|PAYMENT|PMT|DR)\b/gi, 'direct-debit'],
  [/\b(?:INSTANT TELLER|ATM|ABM) WITHDRAWAL\b/gi, 'withdrawal'],
  [/\bPRLV SEPA\b/gi, 'direct-debit'],
  [/\b(?:CONTACTLESS )?(?:IDP|POS|INTERAC|DEBIT|VISA DEBIT) (?:RETAIL )?(?:PURCHASE|PURCH)\b/gi, 'card'],
  [/\bBILL (?:PAYMENT|PMT)\b/gi, 'bill-payment'],
  [/\bMISC(?:ELLANEOUS)? (?:PAYMENT|PMT)\b/gi, 'direct-debit'],
  [/\bDEBIT MEMO\b/gi, 'direct-debit'],
  [/\b(?:INTERAC )?E-TRANSFER(?: SENT| RECEIVED| AUTODEPOSIT)?(?: (?:TO|FROM)\b)?/gi, 'transfer'],
]

/**
 * Short rail words that are only a rail at the very end of a line ("HYDRO FICTIF PAD"); at the
 * start they are handled by RAIL_PREFIXES, and elsewhere they may be part of a name.
 */
export const RAIL_SUFFIXES: readonly (readonly [RegExp, MovementKind])[] = [
  [/ (?:PRE-?AUTH|PAD)$/i, 'direct-debit'],
  [/ (?:IDP|POS)$/i, 'card'],
  [/ (?:PRLV|PRELEVEMENT)$/i, 'direct-debit'],
]

/** Channel descriptions some banks add as a field of their own; they say nothing about the payee. */
export const CHANNEL_NOISE = /\b(?:ELECTRONIC FUNDS TRANSFER|AUTOMATED BANK MACHINE|IN-BRANCH BANKING|POINT OF SALE|INTERNET BANKING|TELEPHONE BANKING|MOBILE BANKING|PTB (?:PMT|DEP|WD))\b/gi

/**
 * Payment facilitators written before the real merchant: "SUMUP *LE FOURNIL". Only removed
 * when followed by the star, so a plain "PAYPAL" stays the payee.
 */
export const FACILITATOR = /^(?:SUMUP|SUM UP|SQ|SQU|IZ|IZETTLE|ZETTLE|ZTL|PAYPAL|PP|TST|PAYPLUG|STRIPE|LYF|SP) ?\* ?/i

/**
 * Markers after which a description holds only references: mandate, creditor id, motive,
 * loan details. Everything from the marker on is cut.
 */
export const TAIL_MARKERS =
  /\s(?:MOTIF|REF|REFERENCE|RUM|MDT|MANDAT|ID EMETTEUR|ICS|NUM|LIB|CREANCIER|DEBITEUR|NPY|IID|ECH|ID)\s?[:/].*$|\sREF\.? ?(?:PRLVT|PRLV|SEPA|MANDAT|MDT|CLIENT|CONTRAT|DOSSIER)\b.*$|\s(?:REF|REFERENCE|REF\.)\s?(?:N[O°]?\.?\s?)?\S*\d.*$|\sDONT CAP\b.*$/i

/** Months in French and English, full and abbreviated. Removed only next to a year or a purpose word. */
export const MONTHS =
  'JANVIER|JANV|FEVRIER|FEVR|FEV|MARS|AVRIL|AVR|MAI|JUIN|JUILLET|JUIL|AOUT|SEPTEMBRE|SEPT|OCTOBRE|NOVEMBRE|DECEMBRE|' +
  'JANUARY|JAN|FEBRUARY|FEB|MARCH|MAR|APRIL|APR|MAY|JUNE|JUN|JULY|JUL|AUGUST|AUG|SEPTEMBER|SEP|OCTOBER|OCT|NOVEMBER|NOV|DECEMBER|DEC'

/** Words that say what a transfer is for. On a transfer, the counterparty is the merchant, not the purpose. */
export const PURPOSE_WORDS: ReadonlySet<string> = new Set([
  'salaire', 'salaires', 'salary', 'paie', 'payroll', 'remuneration', 'loyer', 'loyers', 'rent', 'pension', 'acompte',
])
/** Purpose words after which a bare month is the period paid for: "SALAIRE OCTOBRE". */
export const PERIOD_WORDS = 'SALAIRE|SALARY|PAIE|PAYROLL|REMUNERATION|LOYER|RENT|PENSION|ACOMPTE|ECHEANCE|COTISATION|MOIS'

/** ISO country codes a card network writes after the merchant: "DELIVEROO FR WWW 39,20EUR". */
export const COUNTRIES: ReadonlySet<string> = new Set([
  'FR', 'US', 'GB', 'UK', 'NL', 'IE', 'LU', 'DE', 'ES', 'IT', 'BE', 'CH', 'PT', 'AT', 'SE', 'DK', 'NO', 'FI', 'PL', 'CZ',
  'CA', 'AU', 'MA', 'TN', 'SN', 'CY', 'MT', 'GR', 'HK', 'SG', 'JP', 'CN', 'AE', 'IL', 'MC', 'RO', 'HU', 'EE', 'LT', 'LV',
  'USA', 'FRA', 'CAN', 'GBR', 'NLD', 'IRL', 'LUX', 'DEU', 'ESP', 'ITA', 'BEL', 'CHE',
])
/** Codes looked for glued to the end of a truncated name ("BRASSERIE BREDOFR"): the common ones only. */
export const GLUED_COUNTRIES = /^([A-Z0-9'&.-]{2,}?|\d)(FR|US|GB|NL|IE|LU|DE|ES|IT|BE|CH|PT|CA)$/

/** Canadian provinces and territories, as card networks write them after the city. */
export const PROVINCES: ReadonlySet<string> = new Set(['ON', 'QC', 'BC', 'AB', 'MB', 'SK', 'NS', 'NB', 'NL', 'PE', 'PEI', 'YT', 'NT', 'NU', 'PQ'])
/** First words of multi-word city names: "ST CATHARINES ON". */
export const CITY_PREFIXES: ReadonlySet<string> = new Set([
  'ST', 'STE', 'SAINT', 'SAINTE', 'NORTH', 'SOUTH', 'EAST', 'WEST', 'NEW', 'PORT', 'FORT', 'MONT', 'LA', 'LE', 'LES', 'ILE', 'GRAND', 'GRANDE',
])

/**
 * Large French and Canadian cities removed when they end a card payment's description. Names
 * that are also common words or first names (Nice, Tours, Nancy, Victoria, London...) are left
 * out on purpose, and so is Quebec (Hydro-Québec, Revenu Québec): keeping a city is better than
 * cutting a payee.
 */
export const CITIES: ReadonlySet<string> = new Set([
  'PARIS', 'MARSEILLE', 'LYON', 'TOULOUSE', 'NANTES', 'MONTPELLIER', 'STRASBOURG', 'BORDEAUX', 'LILLE', 'RENNES', 'REIMS',
  'TOULON', 'GRENOBLE', 'DIJON', 'ANGERS', 'NIMES', 'VILLEURBANNE', 'BREST', 'AMIENS', 'LIMOGES', 'BESANCON', 'PERPIGNAN',
  'ORLEANS', 'ROUEN', 'CAEN', 'AVIGNON', 'MULHOUSE', 'POITIERS', 'PAU', 'BAYONNE', 'BIARRITZ', 'ANNECY', 'MERIGNAC',
  'BOULOGNE', 'NANTERRE', 'VERSAILLES', 'MONTREUIL', 'CRETEIL', 'ARGENTEUIL', 'ROUBAIX', 'TOURCOING', 'CERGY',
  'MONTREAL', 'TORONTO', 'VANCOUVER', 'CALGARY', 'EDMONTON', 'OTTAWA', 'WINNIPEG', 'HALIFAX', 'GATINEAU',
  'LONGUEUIL', 'SHERBROOKE', 'SASKATOON', 'MISSISSAUGA', 'BRAMPTON', 'MARKHAM', 'VAUGHAN', 'BURNABY', 'OAKVILLE',
  'LEVIS', 'SAGUENAY', 'WATERLOO', 'KITCHENER', 'BARRIE', 'SCARBOROUGH', 'ETOBICOKE', 'TERREBONNE', 'BROSSARD',
])

/** Words a city is not cut after: "HOTEL DE PARIS" keeps its city. */
export const LINKING_WORDS: ReadonlySet<string> = new Set([
  'DE', 'DU', 'DES', 'D', 'L', 'LA', 'LE', 'LES', 'A', 'AU', 'AUX', 'EN', 'OF', 'THE', 'ET', 'AND', 'SUR', 'SOUS',
])

/** Legal forms dropped at the end of a name, or at its start for the French ones. */
export const LEGAL_SUFFIXES: ReadonlySet<string> = new Set([
  'sa', 'sas', 'sasu', 'sarl', 'eurl', 'snc', 'scop', 'inc', 'incorporated', 'ltd', 'ltee', 'limited', 'llc', 'llp',
  'corp', 'corporation', 'bv', 'gmbh', 'plc', 'spa', 'srl', 'ulc', 'enr', 'limitee',
])
export const LEGAL_PREFIXES: ReadonlySet<string> = new Set(['sa', 'sas', 'sasu', 'sarl', 'eurl', 'snc'])

/** Civilities before a person's name on a transfer: "VIR SEPA MME DUPONT". */
export const CIVILITIES: ReadonlySet<string> = new Set([
  'm', 'mr', 'mme', 'mlle', 'mrs', 'ms', 'miss', 'monsieur', 'madame', 'mademoiselle', 'mmes', 'mm', 'et', 'ou',
])

/** Address noise at the end of a name. */
export const TRAILING_NOISE: ReadonlySet<string> = new Set(['www', 'http', 'https', 'com'])

/** Fee and interest wording: a description starting with these is the bank's own line. */
export const FEE_START = /^(?:frais|commissions?|cotisation|cotis|agios|interets debiteurs|int debiteurs|service charge|monthly fee|annual fee|account fee|plan fee|nsf|overdraft|interest charge|minimum balance fee)\b/
export const INTEREST_START = /^(?:interets|interest|int crediteurs)\b/

/** Small words written in lower case inside a display name. */
export const SMALL_WORDS: ReadonlySet<string> = new Set([
  'de', 'du', 'des', 'la', 'le', 'les', 'et', 'a', 'au', 'aux', 'en', 'sur', 'of', 'the', 'and', 'for', 'by', 'd', 'l',
])
/** Three-letter words that are words, not acronyms, when title-casing an all-capitals name. */
export const SHORT_WORDS: ReadonlySet<string> = new Set([
  'bar', 'pub', 'sur', 'aux', 'des', 'les', 'tax', 'gas', 'pay', 'bus', 'car', 'net', 'top', 'bio', 'zoo', 'spa', 'bel',
  'bon', 'new', 'old', 'art', 'air', 'big', 'via', 'one', 'two', 'and', 'the', 'for', 'eau', 'vin', 'mer', 'sun', 'fit',
  'box', 'van', 'pro', 'max', 'son', 'tim', 'jan', 'red', 'eat', 'you', 'our', 'all', 'day', 'way', 'gym', 'rue', 'mal',
  'pay', 'tip', 'bay', 'key', 'joy', 'toy', 'sky', 'fry', 'dry', 'spy', 'buy', 'guy', 'lys', 'pyl', 'cry', 'shy', 'try',
])
