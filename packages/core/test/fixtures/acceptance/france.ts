// The French half of the acceptance scenario: five months and ten days of an invented current
// account at an invented bank of the BPCE group, exported as the group's CSV (three files whose
// periods overlap) and then as an OFX 1.x statement (Windows-1252, comma decimals, FITIDs, a
// LEDGERBAL) that overlaps the last CSV and runs past it. Later, a short OFX brings the late
// insurance payment.
//
// Layouts mimic what real exports of the group look like (see samples-external/ for the
// patterns, nothing is copied): card rows carry the shop's name cut to 15 characters with the
// department and town glued on ("SUPERMARCHE FIC69LYON") and the operation date and masked card
// in "Informations complementaires" (CSV) or NAME (OFX); direct debits carry the SEPA mandate
// noise, and in the OFX the phone and insurance debits repeat the payee in MEMO before a
// "Ref Prlvt SEPA" reference; the OFX writes accents, the CSV does not.
//
// Today is 2026-12-10. The data is designed so the analysis must find, on that day:
//   series     salary (+2150.00, 28th; paid the 27th in November, a Saturday 28th),
//              rent (-850.00, 3rd), electricity (variable, 17th), phone (-19.99, 21st),
//              insurance (-48.50, 5th), streaming (-13.49 then -15.99 from 15 Nov, 15th)
//   price      streaming: -13.49 four times, then -15.99 on 2026-11-15 (one charge at the new
//   change     price; PRICE_CHANGE_RECENT_CHARGES is 2, SAME_AMOUNT_PERCENT 3)
//   missed     insurance: due 2026-12-05, grace 3 days (CADENCE_RULE.monthly.graceDays, the series
//              is punctual), data through 2026-12-09 (the OFX): 4 days late, so overdue
//   duplicate  LIBRAIRIE 34.90 on 2026-11-12 and 2026-11-13: above DUPLICATE_MIN_MAJOR (10), within
//              DUPLICATE_WINDOW_DAYS (2), within RECENT_DAYS (45) of today, shopping, no earlier pair
//   unfamiliar ELECTROMENAGER 1290.00 on 2026-11-24: first seen then (more than
//              UNFAMILIAR_NEW_AFTER_DAYS after 2026-07-01), above UNFAMILIAR_FLOOR_MAJOR (100) and far
//              above 1.5 x the 95th percentile of the everyday payments (all under 100)
//   low        the OFX balance on 2026-12-09, minus the insurance assumed tomorrow, the streaming,
//   balance    electricity and phone debits and the everyday spending, goes below the 400.00
//              safety buffer before the salary of the 28th (computed in the test, see `expected`)
// Everyday spending (groceries, bakery, restaurants, pharmacy, taxi, parking, cash) never repeats an
// amount at one shop, so it forms no series and no duplicate. Two genuine identical payments on
// one day (two baguettes, two parking tickets) must stay two rows and raise nothing: both are
// under the duplicate floor or in an excluded category.
import {
  addDays,
  ascii,
  byDate,
  cp1252,
  ddmmyy,
  ddmmyyyy,
  decimal,
  FRENCH_MONTHS,
  FRENCH_MONTHS_ACCENTED,
  Ledger,
  median,
  monthIndex,
  ofxText,
  seeded,
  designed,
  type DesignedSeries,
  type Entry,
  type ScenarioFile,
} from './common.js'

export const FR_TODAY = '2026-12-10'
export const FR_ACCOUNT = 'fr-checking'
export const FR_START = '2026-07-01'
/** Balance before the first row. Chosen so the low point lands under the buffer: see the test. */
export const FR_OPENING = 210_000
/** Set through the settings API: the display currency is EUR, so it applies to this account. */
export const FR_BUFFER = 40_000
export const FR_ACCT_ID = '04012345678'
export const FR_SALARY = 215_000

const CARD = 'CB****4821'

/** The payees, with the category each must end up with (null: no built-in rule knows it). */
export const FR_PAYEES = {
  salary: 'income',
  rent: 'rent',
  electricity: 'utilities',
  phone: 'utilities',
  insurance: 'insurance',
  streaming: null,
  supermarket: 'groceries',
  bakery: 'groceries',
  grocer: 'groceries',
  brasserie: 'dining',
  pizzeria: 'dining',
  pharmacy: 'health',
  taxi: 'transport',
  parking: 'transport',
  cash: 'cash',
  bookshop: 'shopping',
  appliances: null,
} as const
export type FrPayee = keyof typeof FR_PAYEES


const ELECTRICITY = [-6420, -5890, -6175, -7240, -8810]

interface CardShop {
  label: string
  simple: string
  town: string
  category: [string, string]
}
const SHOPS: Record<string, CardShop> = {
  supermarket: { label: 'SUPERMARCHE FIC', simple: 'SUPERMARCHE FICTIF', town: '69LYON', category: ['Alimentation', 'Supermarche'] },
  bakery: { label: 'BOULANGERIE FIC', simple: 'BOULANGERIE FICTIVE', town: '69LYON', category: ['Alimentation', 'Boulangerie'] },
  grocer: { label: 'EPICERIE FICTIV', simple: 'EPICERIE FICTIVE', town: '69LYON', category: ['Alimentation', 'Epicerie'] },
  brasserie: { label: 'BRASSERIE FICTI', simple: 'BRASSERIE FICTIVE', town: '75PARIS', category: ['Loisirs', 'Restaurant'] },
  pizzeria: { label: 'PIZZERIA FICTIV', simple: 'PIZZERIA FICTIVE', town: '69LYON', category: ['Loisirs', 'Restaurant'] },
  pharmacy: { label: 'PHARMACIE FICTI', simple: 'PHARMACIE FICTIVE', town: '69VILLEURBANNE', category: ['Sante', 'Pharmacie'] },
  taxi: { label: 'TAXI FICTIF', simple: 'TAXI FICTIF', town: '69LYON', category: ['Transports', 'Taxi'] },
  parking: { label: 'PARKING FICTIF', simple: 'PARKING FICTIF', town: '69LYON', category: ['Transports', 'Parking'] },
  bookshop: { label: 'LIBRAIRIE FICTI', simple: 'LIBRAIRIE FICTIVE', town: '69LYON', category: ['Loisirs', 'Livres'] },
  appliances: { label: 'ELECTROMENAGER', simple: 'ELECTROMENAGER FICTIF', town: '69VENISSIEUX', category: ['Maison', 'Equipement'] },
}

/** How one row is written: the BPCE CSV columns and the OFX NAME/MEMO. */
interface Wording {
  simple: string
  operation: string
  info: string
  type: string
  category: [string, string]
  operationDate: string
  ofxName: string
  ofxMemo?: string
}

const titleCase = (s: string) => s.toLowerCase().replace(/(^|\s)(\p{L})/gu, (_m, space: string, letter: string) => space + letter.toUpperCase())

function wording(e: Entry, n: number): Wording {
  const month = monthIndex(e.date)
  // `repeated`: the OFX writes the payee again in MEMO, in mixed case, then the mandate
  // reference phrase, as Caisse d'Épargne-style exports do.
  const debit = (
    name: string,
    accented: string,
    mandate: string,
    emitter: string,
    ofxRef: string,
    category: [string, string],
    repeated = false,
  ): Wording => ({
    simple: name,
    operation: `PRLV SEPA ${name}`,
    info: `ECH/${ddmmyy(e.date)} ID EMETTEUR/${emitter} MDT/${mandate} REF/${ofxRef}`,
    type: 'Prelevement',
    category,
    operationDate: e.date,
    ofxName: `PRLV SEPA ${accented}`,
    ofxMemo: repeated ? `${titleCase(accented)} Ref Prlvt SEPA ${mandate}-01 ${ofxRef}` : `${mandate} ${ofxRef}`,
  })
  const shop = SHOPS[e.payee]
  if (shop !== undefined) {
    // Bought the day before it was booked, as card payments usually are.
    const operationDate = addDays(e.date, -1)
    const label = `${shop.label.padEnd(15)}${shop.town}`
    return {
      simple: shop.simple,
      operation: label,
      info: `${ddmmyy(operationDate)} ${CARD}`,
      type: 'Carte bancaire',
      category: shop.category,
      operationDate,
      ofxName: `${ddmmyy(operationDate)} ${CARD}`,
      ofxMemo: label,
    }
  }
  switch (e.payee) {
    case 'salary':
      return {
        simple: 'SOCIETE FICTIVE SARL',
        operation: 'VIR SEPA SOCIETE FICTIVE SARL',
        info: `SALAIRE ${FRENCH_MONTHS[month]} 2026`,
        type: 'Virement recu',
        category: ['Revenus', 'Salaires'],
        operationDate: e.date,
        ofxName: 'VIR SEPA SOCIÉTÉ FICTIVE SARL',
        ofxMemo: `SALAIRE ${FRENCH_MONTHS_ACCENTED[month]} 2026`,
      }
    case 'rent':
      return {
        simple: 'SCI TILLEULS FICTIFS',
        operation: 'VIR PERMANENT SCI TILLEULS FICTIFS',
        info: `LOYER ${FRENCH_MONTHS[month]} 2026`,
        type: 'Virement emis',
        category: ['Logement', 'Loyer'],
        operationDate: e.date,
        ofxName: 'VIR SCI TILLEULS FICTIFS',
        ofxMemo: `Virement permanent loyer ${String(month + 1).padStart(2, '0')}/2026`,
      }
    case 'electricity':
      return debit('ELECTRICITE FICTIVE', 'ÉLECTRICITÉ FICTIVE', 'EF00123456', 'FR00ZZZ999001', `77812345${String(n).padStart(2, '0')}`, ['Logement', 'Energie'])
    case 'phone':
      return debit('TELECOM FICTIF', 'TÉLÉCOM FICTIF', 'TF0099887', 'FR00ZZZ999002', `FACT${String(month + 1).padStart(2, '0')}2026`, ['Abonnements', 'Telephonie'], true)
    case 'insurance':
      return debit('MUTUELLE FICTIVE', 'MUTUELLE FICTIVE', 'MF20260042', 'FR00ZZZ999003', `000051${String(n).padStart(2, '0')}`, ['Banque et assurances', 'Assurance'], true)
    case 'streaming':
      return debit('STREAMFLIX FICTIF', 'STREAMFLIX FICTIF', 'SFX778899', 'FR00ZZZ999004', `S26${String(month + 1).padStart(2, '0')}`, ['Loisirs', 'Abonnements'])
    case 'cash': {
      const operationDate = addDays(e.date, -1)
      return {
        simple: 'RETRAIT DAB',
        operation: 'RETRAIT DAB LYON BELLECOUR',
        info: `${ddmmyy(operationDate)} 14H${String(10 + (n % 49)).padStart(2, '0')} ${CARD}`,
        type: 'Retrait',
        category: ['Retraits', 'Retrait DAB'],
        operationDate,
        ofxName: `${ddmmyy(operationDate)} ${CARD}`,
        ofxMemo: 'RETRAIT DAB LYON BELLECOUR',
      }
    }
  }
  throw new Error(`generator: no wording for ${e.payee}`)
}

export interface FranceScenario {
  ledger: Ledger
  /** Dropped in this order: CSV A, B, C, then the OFX. */
  files: ScenarioFile[]
  /** The later statement with the late insurance payment (lifecycle step). */
  late: ScenarioFile
  series: DesignedSeries[]
  planted: {
    identicalPairs: { payee: string; date: string; amountMinor: number }[]
    duplicate: { payee: string; date: string; amountMinor: number; count: number }
    unfamiliar: { payee: string; date: string; amountMinor: number }
    priceChange: { payee: string; date: string; amountMinor: number; previousMinor: number }
    missed: { payee: string; expectedDate: string; amountMinor: number; occurrences: number }
    latePayment: { payee: string; date: string; amountMinor: number }
  }
  /** The OFX statement balance, and its date. */
  anchor: { date: string; amountMinor: number }
  lateAnchor: { date: string; amountMinor: number }
}

export function franceScenario(): FranceScenario {
  const ledger = new Ledger('fr')
  const A = FR_ACCOUNT
  const add = (date: string, amount: number, payee: FrPayee) => ledger.add(A, date, amount, payee)

  // Designed series, July to December. Insurance does not come in December (the missed payment).
  const months = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11']
  months.forEach((m, i) => {
    add(m === '2026-11' ? `${m}-27` : `${m}-28`, FR_SALARY, 'salary')
    add(`${m}-03`, -85_000, 'rent')
    add(`${m}-17`, ELECTRICITY[i] as number, 'electricity')
    add(`${m}-21`, -1_999, 'phone')
    add(`${m}-05`, -4_850, 'insurance')
    add(`${m}-15`, m === '2026-11' ? -1_599 : -1_349, 'streaming')
  })
  add('2026-12-03', -85_000, 'rent')

  // Planted problems and special days.
  add('2026-11-06', -380, 'bakery')
  add('2026-11-06', -380, 'bakery')
  add('2026-09-08', -450, 'parking')
  add('2026-09-08', -450, 'parking')
  add('2026-11-12', -3_490, 'bookshop')
  add('2026-11-13', -3_490, 'bookshop')
  add('2026-11-24', -129_000, 'appliances')
  // 31 October: CSV B was exported that day at noon and holds only the first of these.
  add('2026-10-31', -5_712, 'supermarket')
  add('2026-10-31', -265, 'bakery')

  // Everyday spending: amounts never repeat at one shop, never reach 100.00.
  const rnd = seeded(20261210)
  const used = new Map<string, Set<number>>()
  const spend = (date: string, payee: FrPayee, min: number, max: number, step = 1) => {
    const set = used.get(payee) ?? new Set<number>()
    used.set(payee, set)
    let amount = -rnd.int(min / step, max / step) * step
    while (set.has(amount) || !ledger.free(A, date, amount, payee) || (payee === 'bakery' && amount === -380)) amount -= step
    set.add(amount)
    add(date, amount, payee)
  }
  for (let d = FR_START; d <= '2026-12-09'; d = addDays(d, 1)) {
    if (d === '2026-10-31') continue
    if (rnd.chance(30)) spend(d, 'supermarket', 2_500, 9_400)
    if (rnd.chance(45)) spend(d, 'bakery', 110, 890, 5)
    if (rnd.chance(9)) spend(d, 'grocer', 600, 2_400)
    if (rnd.chance(8)) spend(d, 'brasserie', 1_400, 4_800, 10)
    if (rnd.chance(6)) spend(d, 'pizzeria', 1_200, 3_600, 10)
    if (rnd.chance(4)) spend(d, 'taxi', 1_100, 3_200, 10)
    if (rnd.chance(4) && d !== '2026-09-08') spend(d, 'parking', 200, 900, 10)
  }
  // Irregular: pharmacy and cash do not form series (the first gap is not monthly, cash never does).
  for (const [d, amount] of [['2026-07-22', -1_290], ['2026-09-09', -2_345], ['2026-10-30', -870], ['2026-11-18', -1_615]] as const) add(d, amount, 'pharmacy')
  for (const [d, amount] of [['2026-07-04', -4_000], ['2026-07-25', -6_000], ['2026-08-14', -4_000], ['2026-09-19', -8_000], ['2026-10-10', -4_000], ['2026-10-24', -6_000], ['2026-11-14', -4_000], ['2026-12-05', -6_000]] as const) {
    add(d, amount, 'cash')
  }

  // The late statement: the insurance payment arrives on the 10th, with a bakery purchase.
  const lateInsurance = add('2026-12-10', -4_850, 'insurance')
  add('2026-12-10', -415, 'bakery')

  const rows = ledger.of(A)
  rows.forEach((e, i) => {
    const w = wording(e, i)
    e.text = { ofxName: w.ofxName, ofxMemo: w.ofxMemo, csv: csvRow(e, w) }
  })

  const main = rows.filter((e) => e.date <= '2026-12-09')
  const oct31 = main.filter((e) => e.date === '2026-10-31')
  const csvA = main.filter((e) => e.date <= '2026-09-15')
  const csvB = [...main.filter((e) => e.date >= '2026-09-01' && e.date <= '2026-10-30'), oct31[0] as Entry]
  const csvC = main.filter((e) => e.date >= '2026-10-31' && e.date <= '2026-11-20')
  const ofxRows = main.filter((e) => e.date >= '2026-11-01')
  const anchor = { date: '2026-12-09', amountMinor: ledger.balance(A, FR_OPENING, '2026-12-09') }
  const lateRows = rows.filter((e) => e.date >= '2026-12-09')
  const lateAnchor = { date: '2026-12-10', amountMinor: ledger.balance(A, FR_OPENING, '2026-12-10') }

  const files: ScenarioFile[] = [
    { name: 'export_compte_20260915.csv', bytes: bpceCsv(csvA, false), entries: csvA },
    { name: 'export_compte_20261031.csv', bytes: bpceCsv(csvB, true), entries: csvB },
    { name: 'export_compte_20261120.csv', bytes: bpceCsv(csvC, false), entries: csvC },
    { name: 'releve_04012345678_20261209.ofx', bytes: frOfx(ofxRows, '2026-11-01', '2026-12-09', anchor, '20261209183012'), entries: ofxRows },
  ]
  const late: ScenarioFile = {
    name: 'releve_04012345678_20261210.ofx',
    bytes: frOfx(lateRows, '2026-12-09', '2026-12-10', lateAnchor, '20261210191544'),
    entries: lateRows,
  }

  const monthly = (payee: string, day: number, entries: Entry[], next: string, state: 'active' | 'overdue', category: string, usual: number, previous: number | null = null) =>
    designed(payee, { cadence: 'monthly', day }, entries, next, state, category, usual, previous)
  const of = (payee: string) => main.filter((e) => e.payee === payee)
  const series: DesignedSeries[] = [
    monthly('salary', 28, of('salary'), '2026-12-28', 'active', 'income', FR_SALARY),
    monthly('rent', 3, of('rent'), '2027-01-03', 'active', 'rent', -85_000),
    // Variable: the median of the latest six (VARIABLE_USUAL_WINDOW), here all five.
    monthly('electricity', 17, of('electricity'), '2026-12-17', 'active', 'utilities', median(ELECTRICITY)),
    monthly('phone', 21, of('phone'), '2026-12-21', 'active', 'utilities', -1_999),
    monthly('insurance', 5, of('insurance'), '2026-12-05', 'overdue', 'insurance', -4_850),
    // The user files the streaming service under subscriptions in the test (no rule knows it).
    monthly('streaming', 15, of('streaming'), '2026-12-15', 'active', 'subscriptions', -1_599, -1_349),
  ]

  return {
    ledger,
    files,
    late,
    series,
    planted: {
      identicalPairs: [
        { payee: 'bakery', date: '2026-11-06', amountMinor: -380 },
        { payee: 'parking', date: '2026-09-08', amountMinor: -450 },
      ],
      duplicate: { payee: 'bookshop', date: '2026-11-12', amountMinor: -3_490, count: 2 },
      unfamiliar: { payee: 'appliances', date: '2026-11-24', amountMinor: -129_000 },
      priceChange: { payee: 'streaming', date: '2026-11-15', amountMinor: -1_599, previousMinor: -1_349 },
      missed: { payee: 'insurance', expectedDate: '2026-12-05', amountMinor: -4_850, occurrences: 5 },
      latePayment: { payee: lateInsurance.payee, date: lateInsurance.date, amountMinor: lateInsurance.amountMinor },
    },
    anchor,
    lateAnchor,
  }
}


const BPCE_HEADER =
  'Date de comptabilisation;Libelle simplifie;Libelle operation;Reference;Informations complementaires;Type operation;Categorie;Sous categorie;Debit;Credit;Date operation;Date de valeur;Pointage operation'

/** One BPCE CSV line, dates as `{date}`/`{op}` placeholders filled per file (short or padded). */
function csvRow(e: Entry, w: Wording): string {
  const amount = decimal(e.amountMinor, ',')
  return [
    '{date}',
    w.simple,
    w.operation,
    e.ref,
    w.info,
    w.type,
    w.category[0],
    w.category[1],
    e.amountMinor < 0 ? amount : '',
    e.amountMinor > 0 ? `+${amount}` : '',
    `{op:${w.operationDate}}`,
    '{date}',
    '0',
  ].join(';')
}

/** The group's CSV: header, newest first, CRLF, plain ASCII. */
function bpceCsv(entries: Entry[], shortDates: boolean): Uint8Array {
  const lines = [BPCE_HEADER]
  for (const e of [...entries].sort(byDate).reverse()) {
    lines.push(
      (e.text.csv as string)
        .replaceAll('{date}', ddmmyyyy(e.date, shortDates))
        .replace(/\{op:(\d{4}-\d{2}-\d{2})\}/, (_m, d: string) => ddmmyyyy(d, shortDates)),
    )
  }
  return ascii(lines.join('\r\n') + '\r\n')
}

function frOfx(entries: Entry[], start: string, end: string, anchor: { date: string; amountMinor: number }, serverTime: string): Uint8Array {
  return cp1252(
    ofxText({
      serverTime,
      language: 'FRA',
      decimal: ',',
      newestFirst: true,
      statement: {
        kind: 'bank',
        currency: 'EUR',
        bankId: '13807',
        branchId: '00042',
        acctId: FR_ACCT_ID,
        start,
        end,
        txns: entries.map((e) => ({ entry: e, name: e.text.ofxName as string, ...(e.text.ofxMemo === undefined ? {} : { memo: e.text.ofxMemo }), checknum: e.ref })),
        ledger: { amountMinor: anchor.amountMinor, date: anchor.date, time: serverTime.slice(8) },
      },
    }),
  )
}
