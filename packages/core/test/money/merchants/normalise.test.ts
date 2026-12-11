import { describe, expect, it } from 'vitest'
import { BRANDS, foldDescription, GENERIC_MERCHANTS, MAX_DESCRIPTION_LENGTH, MOVEMENT_KINDS, normaliseDescription, type MovementKind } from '../../../src/money/merchants/index.js'

// Invented descriptions written the way French and Canadian banks write them: OFX NAME and MEMO
// joined, CSV labels, card network layouts with FX annotations. No line comes from a real export.
const TABLE: readonly (readonly [description: string, key: string, name: string, kind: MovementKind])[] = [
  // French card payments
  ['CB DECATHLON FACT 120326', 'decathlon', 'Decathlon', 'card'],
  ['150326 CB****0042 DELIVEROO FR WWW 24,50EUR 1 EURO = 1,000000', 'deliveroo', 'Deliveroo', 'card'],
  ['CARTE 14/03/26 CARREFOUR MARKET CB*0042', 'carrefour market', 'Carrefour Market', 'card'],
  ['PAIEMENT PAR CARTE X0042 BOULANGERIE DU MOULIN 12/03', 'boulangerie du moulin', 'Boulangerie du Moulin', 'card'],
  ['CB 0815 MONOP FACT 110326', 'monoprix', 'Monoprix', 'card'],
  ['110326 CB****0042 PHARMACIE DU MARCHE 69LYON', 'pharmacie du marche', 'Pharmacie du Marche', 'card'],
  ['090326 CB****0042 FROMAGERIE EXEMP33BORDEAUX', 'fromagerie exemp', 'Fromagerie Exemp', 'card'],
  ['080326 CB****0042 PIZZERIA LUIGI  IT ROMA 18,50EUR 1 EURO = 1,000000', 'pizzeria luigi', 'Pizzeria Luigi', 'card'],
  ['070326 CB****0042 BOOKSHOP.COM US HTTPSBOOKSH 25,00USD 1 EURO = 1,082000', 'bookshop', 'Bookshop', 'card'],
  ['060326 CB****0042 CAVE DU PORTFR NANTES 31,00EUR 1 EURO = 1,000000', 'cave du port', 'Cave du Port', 'card'],
  ['SNCF INTERNET PARIS 08 130326 CB****0042', 'sncf', 'SNCF', 'card'],
  ['CB TOTALENERGIES 0451 FACT 020326', 'totalenergies', 'TotalEnergies', 'card'],
  ['CARTE X0042 27/02 LIBRAIRIE DES QUAIS', 'librairie des quais', 'Librairie des Quais', 'card'],
  ['RESTAURANT LE PETIT ZINC 75PARIS', 'restaurant le petit zinc', 'Restaurant le Petit Zinc', 'unknown'],
  ['SUMUP *CAFE DES ARTS FR PARIS 4,20EUR 1 EURO = 1,000000', 'cafe des arts', 'Cafe des Arts', 'unknown'],
  ['PAYPAL *SPOTIFY 35314369001', 'spotify', 'Spotify', 'unknown'],
  ['E.LECLERC 0421 MONTPELLIER', 'leclerc', 'E.Leclerc', 'unknown'],
  ["MC DONALD'S 1234 TOULOUSE", 'mcdonalds', "McDonald's", 'unknown'],
  ['AMAZON PAYMENTS EUROPE', 'amazon', 'Amazon', 'unknown'],
  ['ÉPICERIE DU COIN 75PARIS', 'epicerie du coin', 'Epicerie du Coin', 'unknown'],
  // French direct debits
  ['PRLV SEPA FREE MOBILE ECH/050326 ID EMETTEUR/FR00ZZZ000000', 'free mobile', 'Free Mobile', 'direct-debit'],
  ['PRLV SEPA EDF CLIENTS PARTICULIERS', 'edf', 'EDF', 'direct-debit'],
  ['PRELEVEMENT EUROPEEN 4521 DE: MUTUELLE EXEMPLE ID: FR00ZZZ111111 REF: ABC123', 'mutuelle exemple', 'Mutuelle Exemple', 'direct-debit'],
  ['PRLV SEPA DGFIP IMPOT 2026 REF 0012', 'dgfip', 'DGFiP', 'direct-debit'],
  ['PRLV SEPA URSSAF RHONE ALPES', 'urssaf', 'URSSAF', 'direct-debit'],
  ['PRLV SEPA TOTALENERGIES ELECTRICITE ET GAZ', 'totalenergies', 'TotalEnergies', 'direct-debit'],
  ['ECHEANCE PRET 00012345', 'pret', 'Pret', 'direct-debit'],
  // French transfers: the counterparty is the merchant, civilities and purpose words go
  ['VIR SEPA RECU EXEMPLE INDUSTRIES SA Salaire Mars 2026', 'exemple industries', 'Exemple Industries', 'transfer-in'],
  ['VIR RECU 7654321 DE: SOCIETE EXEMPLE MOTIF: SALAIRE FEV', 'societe exemple', 'Societe Exemple', 'transfer-in'],
  ['VIREMENT EN VOTRE FAVEUR M OU MME EXEMPLE JEAN', 'exemple jean', 'Exemple Jean', 'transfer-in'],
  ['VIR SEPA CAF DU RHONE', 'caf', 'CAF', 'transfer'],
  ['VIR INST MME CLAIRE EXEMPLE', 'claire exemple', 'Claire Exemple', 'transfer'],
  ['VIR SEPA LOYER APPARTEMENT EXEMPLE', 'appartement exemple', 'Appartement Exemple', 'transfer'],
  ['VIR SEPA EMIS LIVRET A EXEMPLE', 'livret a exemple', 'Livret a Exemple', 'transfer-out'],
  ['VIREMENT EMIS VERS LDD EXEMPLE', 'ldd exemple', 'LDD Exemple', 'transfer-out'],
  ['VIR INST Camille EXEMPLE BIPT000000000000000001_C Virement de Camille EXEMPLE', 'camille exemple', 'Camille Exemple', 'transfer'],
  ['VIR MME ODILE EXEMPLE contribution mensuelle', 'odile exemple', 'Odile Exemple', 'transfer'],
  ['VIR Anne-Lise ROUEN M0000001 epargne', 'anne lise rouen', 'Anne Lise Rouen', 'transfer'],
  ['VIR SEPA RECU LEA B Part du cadeau', 'lea b part du cadeau', 'Lea B Part du Cadeau', 'transfer-in'],
  ['EVI C.P.A.M. LYON 000011112222333344', 'cpam', 'CPAM', 'transfer'],
  ['PRLV SEPA EXEMPLESERVICE EXEMPLESERVICE REF-0000-1111', 'exempleservice', 'Exempleservice', 'direct-debit'],
  ['130326 CB****0042 CREPERIE BRETONNE 35ST MALO', 'creperie bretonne', 'Creperie Bretonne', 'card'],
  // French cash, cheques and fees
  ['RETRAIT DAB 10/03/26 LYON 3', 'cash withdrawal', 'Cash withdrawal', 'withdrawal'],
  ['CARTE X0042 RETRAIT DAB 05/03 MARSEILLE', 'cash withdrawal', 'Cash withdrawal', 'withdrawal'],
  ['CHQ 0001234', 'cheque', 'Cheque', 'cheque'],
  ['REMISE CHEQUES 0004567', 'cheque deposit', 'Cheque deposit', 'cheque-deposit'],
  ['FRAIS TENUE DE COMPTE', 'frais tenue de compte', 'Frais Tenue de Compte', 'fee'],
  ['COTISATION CARTE VISA PREMIER', 'cotisation carte visa premier', 'Cotisation Carte Visa Premier', 'fee'],
  ['INTERETS CREDITEURS', 'interets crediteurs', 'Interets Crediteurs', 'interest'],
  // Canadian card payments
  ['CDN TIRE GASBAR #04512 KINGSTON ON', 'canadian tire gas bar', 'Canadian Tire Gas Bar', 'unknown'],
  ['EPICERIE BELLE-VUE #123 MONTREAL QC', 'epicerie belle vue', 'Epicerie Belle Vue', 'unknown'],
  ['IDP PURCHASE - 4821 METRO PLUS 0123', 'metro plus', 'Metro Plus', 'card'],
  ['POS PURCHASE TIM HORTONS #2201 TORONTO ON', 'tim hortons', 'Tim Hortons', 'card'],
  ['SHOPPERS DRUG MART #0876 VANCOUVER BC', 'shoppers drug mart', 'Shoppers Drug Mart', 'unknown'],
  ['PAIEMENT DIRECT PHARMAPRIX 0345', 'pharmaprix', 'Pharmaprix', 'card'],
  ['AMZN Mktp CA*2B4XY0Z12 WWW.AMAZON.CA ON', 'amazon', 'Amazon', 'unknown'],
  ['COFFEE EXAMPLE TORONTO ON', 'coffee example', 'Coffee Example', 'unknown'],
  ['Interac purchase - 1234 GROCERY EXAMPLE', 'grocery example', 'Grocery Example', 'card'],
  ['LOCAL GROCER IDP PURCHASE - 4410', 'local grocer', 'Local Grocer', 'card'],
  ['A & W #4410 OTTAWA ON', 'aw', 'A&W', 'unknown'],
  // Canadian pre-authorised debits, bill payments, transfers and the bank's own lines
  ['PREAUTHORIZED DEBIT HYDRO-QUEBEC', 'hydro quebec', 'Hydro-Québec', 'direct-debit'],
  ['PAD - ROGERS WIRELESS', 'rogers wireless', 'Rogers Wireless', 'direct-debit'],
  ['MISC PAYMENT GOODLIFE CLUBS', 'goodlife clubs', 'Goodlife Clubs', 'direct-debit'],
  ['Online Banking payment - 4410 BELL CANADA', 'bell canada', 'Bell Canada', 'bill-payment'],
  ['INTERAC e-Transfer To: SAM EXAMPLE', 'sam example', 'SAM Example', 'transfer-out'],
  ['INTERAC E-TRANSFER FROM JORDAN SAMPLE', 'jordan sample', 'Jordan Sample', 'transfer-in'],
  ['PAYROLL DEPOSIT EXAMPLE TECH INC', 'example tech', 'Example Tech', 'transfer-in'],
  ['DEPOT DIRECT GOUV. DU QUEBEC', 'gouv du quebec', 'Gouv du Quebec', 'transfer-in'],
  ['TRANSFER TO SAVINGS 0012345', 'savings', 'Savings', 'transfer-out'],
  ['ABM WITHDRAWAL 7-ELEVEN 32C1A', 'cash withdrawal', 'Cash withdrawal', 'withdrawal'],
  ['CHEQUE - # 045', 'cheque', 'Cheque', 'cheque'],
  ['SERVICE CHARGE MONTHLY PLAN', 'service charge monthly plan', 'Service Charge Monthly Plan', 'fee'],
  ['PAYMENT - THANK YOU', 'payment thank you', 'Payment Thank You', 'unknown'],
  ['IDP PURCHASE - 0815', 'card payment', 'Card payment', 'card'],
  // OFX exports where NAME and MEMO both carry the payee, then a mandate reference phrase
  ['PRLV SEPA TELECOM FICTIF Telecom Fictif Ref Prlvt SEPA TF-0099887-01 77881126', 'telecom fictif', 'Telecom Fictif', 'direct-debit'],
  ['PRLV ASSURANCE FICT Assurance Fictive Ref Prlvt 0042-AF-07', 'assurance fictive', 'Assurance Fictive', 'direct-debit'],
  ['PRLV SEPA EAU FICTIVE Eau Fictive Réf. mandat EF-2026-01', 'eau fictive', 'Eau Fictive', 'direct-debit'],
  ['PRLV SEPA GAZ FICTIF Reference 000123456', 'gaz fictif', 'GAZ Fictif', 'direct-debit'],
  ['VIR SEPA CLUB FICTIF NORD Club Fictif Nord', 'club fictif nord', 'Club Fictif Nord', 'transfer'],
  // Canadian QFX lines whose rail is written after the payee, or in the middle
  ['HYDRO FICTIF PREAUTH DEBIT', 'hydro fictif', 'Hydro Fictif', 'direct-debit'],
  ['TELECOM FICTIF MOBILITE PAD', 'telecom fictif mobilite', 'Telecom Fictif Mobilite', 'direct-debit'],
  ['ASSURANCE FICTIVE PRE-AUTH 0042', 'assurance fictive', 'Assurance Fictive', 'direct-debit'],
  ['HYDRO EXEMPLE BILL PMT', 'hydro exemple', 'Hydro Exemple', 'bill-payment'],
  ['GYM FICTIF MISC PAYMENT', 'gym fictif', 'Gym Fictif', 'direct-debit'],
  ['SAM FICTIF E-TRANSFER SENT', 'sam fictif', 'SAM Fictif', 'transfer-out'],
  ['EPICERIE FICTIVE IDP', 'epicerie fictive', 'Epicerie Fictive', 'card'],
  ['CAFE FICTIF POS PURCHASE - 4821', 'cafe fictif', 'Cafe Fictif', 'card'],
  ['PRET ETUDIANT FICTIF DEBIT MEMO 0042', 'pret etudiant fictif', 'Pret Etudiant Fictif', 'direct-debit'],
  ['PRET ETUDIANT FICTIF PRE-AUTH PMT Electronic Funds Transfer', 'pret etudiant fictif', 'Pret Etudiant Fictif', 'direct-debit'],
]

describe('normaliseDescription', () => {
  it.each(TABLE)('%s', (description, key, name, kind) => {
    expect(normaliseDescription(description)).toMatchObject({ key, name, kind })
  })

  it('has a table of at least 40 entries from both countries', () => {
    expect(TABLE.length).toBeGreaterThanOrEqual(40)
  })

  it('is idempotent over every table entry: the name normalises to the same key and name', () => {
    for (const [description] of TABLE) {
      const once = normaliseDescription(description)
      const twice = normaliseDescription(once.name)
      expect({ description, key: twice.key, name: twice.name }).toEqual({ description, key: once.key, name: once.name })
      expect(normaliseDescription(once.key).key).toBe(once.key)
    }
  })

  it('gives one key to the same merchant written three ways', () => {
    const ways = (descriptions: string[]) => new Set(descriptions.map((d) => normaliseDescription(d).key))
    expect(ways(['CB CARREFOUR MARKET FACT 040326', 'CARTE 03/03/26 CARREFOUR MARKET CB*0042', 'PAIEMENT PAR CARTE X0042 CARREFOUR MARKET 03/03'])).toEqual(
      new Set(['carrefour market']),
    )
    expect(ways(['POS PURCHASE TIM HORTONS #2201 TORONTO ON', 'TIM HORTONS #0412', 'Interac purchase - 5521 TIM HORTONS'])).toEqual(new Set(['tim hortons']))
    expect(ways(['PRELEVEMENT SEPA FREE MOBILE', 'PRELEVEMENT FREE MOBILE ECH/010426', 'PRLV SEPA FREE MOBILE ID EMETTEUR/FR00ZZZ222222 MDT/FM0000001'])).toEqual(
      new Set(['free mobile']),
    )
  })

  it('gives the CSV wording and the OFX or QFX wording of one payee the same key', () => {
    const pairs: [string, string][] = [
      ['PRLV SEPA TELECOM FICTIF Telecom Fictif Ref Prlvt SEPA TF-0099887-01 77881126', 'PRLV SEPA TELECOM FICTIF ECH/210326 ID EMETTEUR/FR00ZZZ999002 MDT/TF0099887'],
      ['PRLV TELECOM FIC Telecom Fictif Ref Prlvt SEPA 12-AB-01 1234', 'PRLV SEPA TELECOM FICTIF'],
      ['PRLV ASSURANCE FICT Assurance Fictive Ref Prlvt 0042-AF-07', 'PRLV SEPA ASSURANCE FICTIVE ECH/050326 ID EMETTEUR/FR00ZZZ999003'],
      ['PRLV SEPA EAU FICTIVE Eau Fictive Réf. mandat EF-2026-01', 'PRELEVEMENT EAU FICTIVE'],
      ['PRLV SEPA GAZ FICTIF Reference 000123456', 'PRLV SEPA GAZ FICTIF'],
      ['HYDRO FICTIF PREAUTH DEBIT', 'PREAUTHORIZED DEBIT HYDRO FICTIF'],
      ['HYDRO FICTIF PREAUTH DEBIT', 'Pre-authorized Debit HYDRO FICTIF'],
      ['TELECOM FICTIF MOBILITE PAD', 'PAD - TELECOM FICTIF MOBILITE'],
      ['HYDRO EXEMPLE BILL PMT', 'Online Banking payment - 4410 HYDRO EXEMPLE'],
      ['GYM FICTIF MISC PAYMENT', 'MISC PAYMENT GYM FICTIF'],
      ['SAM FICTIF E-TRANSFER SENT', 'e-Transfer sent SAM FICTIF'],
      ['EPICERIE FICTIVE IDP PURCHASE - 4821', 'Interac purchase - 4821 EPICERIE FICTIVE'],
      ['EPICERIE FICTIVE IDP', 'IDP PURCHASE EPICERIE FICTIVE'],
    ]
    for (const [ofx, csv] of pairs) expect({ ofx, key: normaliseDescription(ofx).key }).toEqual({ ofx, key: normaliseDescription(csv).key })
  })

  it('collapses a repeated payee but keeps names that only look repeated', () => {
    expect(normaliseDescription('PRLV SEPA FICTIF ET CIE FICTIF ET CIE').key).toBe('fictif et cie')
    expect(normaliseDescription('VIR SEPA JEAN JEANNE EXEMPLE').key).toBe('jean jeanne exemple')
    expect(normaliseDescription('CB AGENCE LA REFERENCE FACT 010326').key).toBe('agence la reference')
    expect(normaliseDescription('CB PAD THAI EXPRESS FACT 010326').key).toBe('pad thai express')
    expect(normaliseDescription('CB BILLARD CLUB FACT 010326').key).toBe('billard club')
    // Accepted: a name that is one word said twice is kept once.
    expect(normaliseDescription('CB BORA BORA FACT 010326').key).toBe('bora')
  })

  it('keeps payees apart when only the payee differs', () => {
    expect(normaliseDescription('VIR SEPA RECU MARTIN EXEMPLE').key).not.toBe(normaliseDescription('VIR SEPA RECU MARTINE EXEMPLE').key)
    expect(normaliseDescription('CB UBER EATS FACT 010326').key).toBe('uber eats')
    expect(normaliseDescription('CB UBER BV FACT 010326').key).toBe('uber')
    expect(normaliseDescription('PRELEVEMENT SEPA FREE MOBILE').key).not.toBe(normaliseDescription('PRLV SEPA FREEBOX').key)
    // A city is cut from a card payment, never from a person's name on a transfer.
    expect(normaliseDescription('VIR SEPA RECU JEAN EXEMPLE').key).toBe('jean exemple')
    expect(normaliseDescription('CB HOTEL DE PARIS FACT 010326').key).toBe('hotel de paris')
  })

  it('gives every generic merchant back as itself', () => {
    for (const kind of MOVEMENT_KINDS) {
      const generic = GENERIC_MERCHANTS[kind]
      expect(normaliseDescription(generic.name)).toMatchObject({ key: generic.key, name: generic.name })
    }
  })

  it('maps every brand spelling to a brand key that is its own fixed point', () => {
    for (const brand of BRANDS) {
      expect(normaliseDescription(brand.match).key).toBe(brand.key)
      expect(normaliseDescription(brand.name)).toMatchObject({ key: brand.key, name: brand.name })
    }
  })

  it('falls back to the generic merchant of the kind when nothing identifies the payee', () => {
    expect(normaliseDescription('140326 CB****0042')).toMatchObject({ key: 'card payment', kind: 'card' })
    expect(normaliseDescription('PRLV SEPA ECH/010426 REF: 000123')).toMatchObject({ key: 'direct debit', kind: 'direct-debit' })
    expect(normaliseDescription('')).toMatchObject({ key: 'unknown payee', name: 'Unknown payee', kind: 'unknown' })
    expect(normaliseDescription('0000004711')).toMatchObject({ key: 'unknown payee' })
  })
})

describe('foldDescription', () => {
  it('folds without removing anything, for a fingerprint that survives normaliser changes', () => {
    expect(foldDescription('  CB Épicerie  DU COIN  FACT 120326 ')).toBe('cb epicerie du coin fact 120326')
    expect(foldDescription(foldDescription('PRLV SEPA L’ŒUVRE D’ART'))).toBe('prlv sepa l oeuvre d art')
  })
})

// A small deterministic generator: the same strings on every run, so a failure can be replayed.
function random(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const ALPHABET = [
  ...'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
  ...'      ',
  ...'*/-.,;:#&\'"()+_=@%$€£', ...'éèêàçôûœÉÀÇŒßØ', '\t', '\n', ' ', '’', '́', '😀', '中', 'Ж', '\u0000', '�',
  'CB ', 'CARTE ', 'PRLV SEPA ', 'VIR ', 'FR ', ' ON', ' 1 EURO = ', 'EUR', 'X1234', '****', '75PARIS', 'DE: ', 'MOTIF:', ' SA',
]

describe('normaliseDescription on arbitrary input', () => {
  const KEY = /^[\p{L}\p{N}]+(?: [\p{L}\p{N}]+)*$/u

  it('never throws, always returns a non-empty normalised key and is idempotent', () => {
    const next = random(20261210)
    for (let i = 0; i < 3000; i++) {
      const length = Math.floor(next() * 80)
      let input = ''
      for (let j = 0; j < length; j++) input += ALPHABET[Math.floor(next() * ALPHABET.length)]
      const result = normaliseDescription(input)
      expect(result.key, JSON.stringify(input)).toMatch(KEY)
      expect(result.key).toBe(result.key.toLowerCase())
      expect(result.key.length).toBeLessThanOrEqual(64)
      expect(result.name.trim()).not.toBe('')
      const again = normaliseDescription(result.name)
      expect({ input, key: again.key, name: again.name }).toEqual({ input, key: result.key, name: result.name })
    }
  })

  it('stays fast and bounded on very long input', () => {
    const long = [
      'CB '.repeat(200_000),
      '9'.repeat(500_000),
      'A'.repeat(1_000_000),
      `${'1 234,56EUR '.repeat(50_000)}`,
      `PRLV SEPA ${'EXEMPLE '.repeat(100_000)}`,
      '*'.repeat(300_000),
      ' '.repeat(300_000),
      `${'é'.repeat(200_000)}`,
    ]
    const started = performance.now()
    for (const input of long) {
      const result = normaliseDescription(input)
      expect(result.key).toMatch(KEY)
      expect(result.key.length).toBeLessThanOrEqual(64)
      expect(result.text.length).toBeLessThanOrEqual(MAX_DESCRIPTION_LENGTH)
    }
    expect(performance.now() - started).toBeLessThan(10_000)
  })

  it('takes a non-string without throwing', () => {
    expect(normaliseDescription(undefined as unknown as string).key).toBe('unknown payee')
  })
})
