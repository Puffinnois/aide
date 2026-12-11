// The Canadian half of the acceptance scenario: a chequing account and a credit card at an
// invented Canadian bank, July to 9 December 2026.
//   chequing  two CSV exports in the RBC layout the shipped `ca/rbc` profile reads (no
//             transaction ids, account number per row, M/D/YYYY) whose periods overlap, then a
//             QFX of the same account (no FI block, INTU.BID, a LEDGERBAL) overlapping the second
//             CSV: the same transactions in two formats with different wording
//   card      two QFX statements (CCSTMTRS, CAD, INTU.BID, dates with a zone suffix, Windows-1252
//             accents) that overlap by a week; it is paid from chequing
// Later, a short chequing QFX brings the late insurance payment.
//
// Today is 2026-12-10. Designed, on chequing:
//   series     pay every other Friday (+1842.31, biweekly), rent by Interac e-Transfer (-1650.00,
//              1st), hydro (variable, 12th), phone (-65.00, then -70.00 from 20 Nov, 20th),
//              insurance (-112.40, 2nd), all pre-authorised debits but the rent (the QFX
//              writes hydro's rail after the payee: "HYDRO FICTIF PREAUTH DEBIT")
//   missed     insurance: due 2026-12-02, grace 3 days, data through 2026-12-09: overdue
//   price      phone: -65.00 four times, then -70.00 on 2026-11-20
//   change
// and on the card:
//   series     streaming (-16.99, 9th)
//   duplicate  RESTO FICTIF 48.75 twice on 2026-11-28
// No low balance: the display currency is CAD and the 500.00 buffer stays well under the
// projection (checked in the test). Card payments from chequing are irregular in date and
// amount (the balance owed), so they form no series. Everyday spending repeats no amount at one
// payee; two coffees of 4.50 on one day (twice) must stay two rows and raise nothing.
import {
  addDays,
  ascii,
  byDate,
  cp1252,
  decimal,
  designed,
  Ledger,
  mdyyyy,
  median,
  ofxText,
  seeded,
  type DesignedSeries,
  type Entry,
  type ScenarioFile,
} from './common.js'

export const CA_TODAY = '2026-12-10'
export const CHEQUING = 'ca-chequing'
export const CARD = 'ca-card'
export const CA_CHEQUING_NUMBER = '09999-1234567'
/** The QFX writes the same number without the dash. */
export const CA_CHEQUING_ACCTID = '099991234567'
export const CA_CARD_ACCTID = '4510999988887777'
export const CA_CHEQUING_OPENING = 350_000
/** What was owed on the card before the first row: a debt, negative like money out. */
export const CA_CARD_OPENING = -31_245
export const CA_BUFFER = 50_000
export const CA_PAY = 184_231

export const CA_PAYEES = {
  payroll: 'income',
  rent: 'rent',
  hydro: 'utilities',
  phone: 'utilities',
  insurance: 'insurance',
  cardPayment: null,
  grocer: 'groceries',
  cafe: 'dining',
  pharmacy: 'health',
  cash: 'cash',
  alex: null,
  sam: null,
  cheque: null,
  // the card
  streaming: null,
  resto: 'dining',
  depanneur: 'groceries',
  gas: 'transport',
  bookshop: 'shopping',
  paymentReceived: 'transfers',
} as const
export type CaPayee = keyof typeof CA_PAYEES

const HYDRO = [-8_812, -7_965, -9_340, -10_275, -11_890]

/** RBC CSV: Description 1 and 2; QFX: NAME and MEMO (chequing), NAME (card). */
function wording(e: Entry, n: number): { d1: string; d2: string; cheque?: string; name: string; memo?: string } {
  const purchase = (shop: string) => ({ d1: 'Interac purchase - 4821', d2: shop, name: shop, memo: 'IDP PURCHASE - 4821' })
  const pad = (payee: string) => ({ d1: 'Pre-authorized Debit', d2: payee, name: 'PREAUTHORIZED DEBIT', memo: payee })
  const card = (name: string) => ({ d1: '', d2: '', name })
  switch (e.payee as CaPayee) {
    case 'payroll':
      return { d1: 'Payroll Deposit', d2: 'FICTIVE EMPLOYER INC', name: 'PAYROLL DEPOSIT', memo: 'FICTIVE EMPLOYER INC' }
    case 'rent':
      return { d1: 'e-Transfer sent', d2: 'FICTIVE LANDLORD RENT', name: 'E-TRANSFER SENT', memo: 'FICTIVE LANDLORD RENT' }
    case 'hydro':
      // This bank's QFX writes the payee in NAME and the rail after it in MEMO.
      return { d1: 'Pre-authorized Debit', d2: 'HYDRO FICTIF', name: 'HYDRO FICTIF', memo: 'PREAUTH DEBIT' }
    case 'phone':
      return pad('TELECOM FICTIF MOBILITE')
    case 'insurance':
      return pad('FICTIVE MUTUAL INSURANCE')
    case 'cardPayment':
      return { d1: 'Online Banking payment - 7777', d2: 'BANQUE FICTIVE VISA', name: 'ONLINE BANKING PAYMENT', memo: 'BANQUE FICTIVE VISA' }
    case 'grocer':
      return purchase('EPICERIE FICTIVE')
    case 'cafe':
      return purchase('CAFE FICTIF')
    case 'pharmacy':
      return purchase('PHARMACIE FICTIVE')
    case 'cash':
      return { d1: 'ATM withdrawal - 4821', d2: 'BANQUE FICTIVE', name: 'WITHDRAWAL', memo: `ATM WD --- WC72${String(6400 + n)}` }
    case 'alex':
      return { d1: 'e-Transfer received', d2: 'ALEX FICTIF', name: 'E-TRANSFER RECEIVED', memo: 'ALEX FICTIF' }
    case 'sam':
      return { d1: 'e-Transfer sent', d2: 'SAM FICTIF', name: 'E-TRANSFER SENT', memo: 'SAM FICTIF' }
    case 'cheque':
      return { d1: 'Cheque - 104', d2: '', cheque: '104', name: 'CHEQUE - # 104' }
    case 'streaming':
      return card('STREAMFLIX FICTIF 866-000-0000 ON')
    case 'resto':
      return card('RESTO FICTIF #12 MONTREAL QC')
    case 'depanneur':
      return card('DÉPANNEUR FICTIF LAVAL QC')
    case 'gas':
      return card('STATION FICTIVE GAS BAR #44 LAVAL QC')
    case 'bookshop':
      return card('LIBRAIRIE FICTIVE MONTREAL QC')
    case 'paymentReceived':
      return card('**PAYMENT THANK YOU - PAIEMENT')
  }
}

export interface CanadaScenario {
  ledger: Ledger
  /** Dropped in this order: chequing CSV 1, card QFX 1, chequing CSV 2, card QFX 2, chequing QFX. */
  files: ScenarioFile[]
  late: ScenarioFile
  series: { chequing: DesignedSeries[]; card: DesignedSeries[] }
  planted: {
    identicalPairs: { payee: string; date: string; amountMinor: number }[]
    duplicate: { payee: string; date: string; amountMinor: number; count: number }
    priceChange: { payee: string; date: string; amountMinor: number; previousMinor: number }
    missed: { payee: string; expectedDate: string; amountMinor: number; occurrences: number }
    latePayment: { payee: string; date: string; amountMinor: number }
  }
  anchors: { chequing: { date: string; amountMinor: number }; card: { date: string; amountMinor: number }; lateChequing: { date: string; amountMinor: number } }
}

export function canadaScenario(): CanadaScenario {
  const ledger = new Ledger('ca')
  const chq = (date: string, amount: number, payee: CaPayee) => ledger.add(CHEQUING, date, amount, payee)
  const crd = (date: string, amount: number, payee: CaPayee) => ledger.add(CARD, date, amount, payee)

  // Pay every other Friday from 3 July.
  for (let d = '2026-07-03'; d <= '2026-12-09'; d = addDays(d, 14)) chq(d, CA_PAY, 'payroll')
  const months = ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11']
  months.forEach((m, i) => {
    chq(`${m}-01`, -165_000, 'rent')
    chq(`${m}-12`, HYDRO[i] as number, 'hydro')
    chq(`${m}-20`, m === '2026-11' ? -7_000 : -6_500, 'phone')
    chq(`${m}-02`, -11_240, 'insurance')
    crd(`${m}-09`, -1_699, 'streaming')
  })
  chq('2026-12-01', -165_000, 'rent')
  // Card payments: irregular, the balance owed.
  for (const [d, amount] of [['2026-08-14', 51_250], ['2026-09-03', 58_760], ['2026-10-20', 66_310], ['2026-11-25', 62_680]] as const) {
    chq(d, -amount, 'cardPayment')
    crd(d, amount, 'paymentReceived')
  }

  // Planted: genuine pairs, the duplicate, a partial day at the end of CSV 1.
  for (const d of ['2026-09-20', '2026-11-12']) {
    chq(d, -450, 'cafe')
    chq(d, -450, 'cafe')
  }
  crd('2026-11-28', -4_875, 'resto')
  crd('2026-11-28', -4_875, 'resto')
  chq('2026-09-30', -6_123, 'grocer')
  chq('2026-09-30', -515, 'cafe')

  for (const [d, amount] of [['2026-07-15', -2_310], ['2026-08-29', -1_845], ['2026-10-03', -3_120], ['2026-11-16', -1_275]] as const) chq(d, amount, 'pharmacy')
  for (const [d, amount] of [['2026-07-10', -6_000], ['2026-08-07', -10_000], ['2026-09-04', -4_000], ['2026-09-26', -6_000], ['2026-10-16', -8_000], ['2026-11-13', -6_000], ['2026-12-05', -4_000]] as const) {
    chq(d, amount, 'cash')
  }
  for (const [d, amount] of [['2026-07-24', 4_500], ['2026-09-18', 12_000], ['2026-11-07', 3_750]] as const) chq(d, amount, 'alex')
  for (const [d, amount] of [['2026-07-18', -3_000], ['2026-08-22', -6_550], ['2026-10-11', -2_275], ['2026-11-29', -4_120]] as const) chq(d, amount, 'sam')
  chq('2026-09-10', -32_000, 'cheque')
  for (const [d, amount] of [['2026-07-26', -2_999], ['2026-09-13', -4_450], ['2026-10-25', -1_875], ['2026-12-02', -3_620]] as const) crd(d, amount, 'bookshop')

  const rnd = seeded(20261211)
  const used = new Map<string, Set<number>>()
  const spend = (account: string, date: string, payee: CaPayee, min: number, max: number, step = 1) => {
    const set = used.get(payee) ?? new Set<number>()
    used.set(payee, set)
    let amount = -rnd.int(min / step, max / step) * step
    while (set.has(amount) || !ledger.free(account, date, amount, payee) || (payee === 'cafe' && amount === -450) || (payee === 'resto' && amount === -4_875)) amount -= step
    set.add(amount)
    ledger.add(account, date, amount, payee)
  }
  for (let d = '2026-07-01'; d <= '2026-12-09'; d = addDays(d, 1)) {
    if (d === '2026-09-30') continue
    if (rnd.chance(18)) spend(CHEQUING, d, 'grocer', 2_000, 9_000)
    if (rnd.chance(30)) spend(CHEQUING, d, 'cafe', 275, 690, 5)
    if (d <= '2026-12-08') {
      if (rnd.chance(12)) spend(CARD, d, 'grocer', 1_500, 8_900)
      if (rnd.chance(10)) spend(CARD, d, 'resto', 1_800, 6_500, 5)
      if (rnd.chance(10)) spend(CARD, d, 'depanneur', 300, 2_500)
      if (rnd.chance(6)) spend(CARD, d, 'gas', 3_000, 7_500)
    }
  }

  const lateInsurance = chq('2026-12-10', -11_240, 'insurance')
  chq('2026-12-10', -585, 'cafe')

  for (const account of [CHEQUING, CARD]) ledger.of(account).forEach((e, i) => (e.text = wording(e, i)))

  const chequing = ledger.of(CHEQUING, '0000-00-00', '2026-12-09')
  const card = ledger.of(CARD)
  const sep30 = chequing.filter((e) => e.date === '2026-09-30')
  const csv1 = [...chequing.filter((e) => e.date <= '2026-09-29'), sep30[0] as Entry]
  const csv2 = chequing.filter((e) => e.date >= '2026-09-15' && e.date <= '2026-11-30')
  const chqQfx = chequing.filter((e) => e.date >= '2026-11-01')
  const card1 = card.filter((e) => e.date <= '2026-09-30')
  const card2 = card.filter((e) => e.date >= '2026-09-24')
  const lateRows = ledger.of(CHEQUING, '2026-12-09', '2026-12-10')

  const anchors = {
    chequing: { date: '2026-12-09', amountMinor: ledger.balance(CHEQUING, CA_CHEQUING_OPENING, '2026-12-09') },
    card: { date: '2026-12-08', amountMinor: ledger.balance(CARD, CA_CARD_OPENING, '2026-12-08') },
    lateChequing: { date: '2026-12-10', amountMinor: ledger.balance(CHEQUING, CA_CHEQUING_OPENING, '2026-12-10') },
  }
  const card1Anchor = { date: '2026-09-30', amountMinor: ledger.balance(CARD, CA_CARD_OPENING, '2026-09-30') }

  const files: ScenarioFile[] = [
    { name: 'csv43018.csv', bytes: rbcCsv(csv1), entries: csv1 },
    { name: 'Visa_4510_20260930.qfx', bytes: cardQfx(card1, '2026-07-01', '2026-09-30', card1Anchor), entries: card1 },
    { name: 'csv43074.csv', bytes: rbcCsv(csv2), entries: csv2 },
    { name: 'Visa_4510_20261208.qfx', bytes: cardQfx(card2, '2026-09-24', '2026-12-08', anchors.card), entries: card2 },
    { name: 'Chequing_4567_20261209.qfx', bytes: chequingQfx(chqQfx, '2026-11-01', '2026-12-09', anchors.chequing, '20261209211500'), entries: chqQfx },
  ]
  const late: ScenarioFile = {
    name: 'Chequing_4567_20261210.qfx',
    bytes: chequingQfx(lateRows, '2026-12-09', '2026-12-10', anchors.lateChequing, '20261210203000'),
    entries: lateRows,
  }

  const of = (account: string, payee: string) => ledger.of(account, '0000-00-00', '2026-12-09').filter((e) => e.payee === payee)
  const monthly = (account: string, payee: string, day: number, next: string, state: 'active' | 'overdue', category: string, usual: number, previous: number | null = null) =>
    designed(payee, { cadence: 'monthly', day }, of(account, payee), next, state, category, usual, previous)
  return {
    ledger,
    files,
    late,
    series: {
      chequing: [
        designed('payroll', { cadence: 'biweekly' }, of(CHEQUING, 'payroll'), '2026-12-18', 'active', 'income', CA_PAY),
        monthly(CHEQUING, 'rent', 1, '2027-01-01', 'active', 'rent', -165_000),
        monthly(CHEQUING, 'hydro', 12, '2026-12-12', 'active', 'utilities', median(HYDRO)),
        monthly(CHEQUING, 'phone', 20, '2026-12-20', 'active', 'utilities', -7_000, -6_500),
        monthly(CHEQUING, 'insurance', 2, '2026-12-02', 'overdue', 'insurance', -11_240),
      ],
      card: [monthly(CARD, 'streaming', 9, '2026-12-09', 'active', 'other', -1_699)],
    },
    planted: {
      identicalPairs: [
        { payee: 'cafe', date: '2026-09-20', amountMinor: -450 },
        { payee: 'cafe', date: '2026-11-12', amountMinor: -450 },
      ],
      duplicate: { payee: 'resto', date: '2026-11-28', amountMinor: -4_875, count: 2 },
      priceChange: { payee: 'phone', date: '2026-11-20', amountMinor: -7_000, previousMinor: -6_500 },
      missed: { payee: 'insurance', expectedDate: '2026-12-02', amountMinor: -11_240, occurrences: 5 },
      latePayment: { payee: lateInsurance.payee, date: lateInsurance.date, amountMinor: lateInsurance.amountMinor },
    },
    anchors,
  }
}

const RBC_HEADER = '"Account Type","Account Number","Transaction Date","Cheque Number","Description 1","Description 2","CAD$","USD$"'

/** The RBC download: oldest first, quoted descriptions, CRLF, ASCII. */
function rbcCsv(entries: Entry[]): Uint8Array {
  const lines = [RBC_HEADER]
  for (const e of [...entries].sort(byDate)) {
    const w = e.text as unknown as ReturnType<typeof wording>
    lines.push(`Chequing,${CA_CHEQUING_NUMBER},${mdyyyy(e.date)},${w.cheque ?? ''},"${w.d1}",${w.d2 === '' ? '' : `"${w.d2}"`},${decimal(e.amountMinor, '.')},`)
  }
  return ascii(lines.join('\r\n') + '\r\n')
}

function chequingQfx(entries: Entry[], start: string, end: string, anchor: { date: string; amountMinor: number }, serverTime: string): Uint8Array {
  return cp1252(
    ofxText({
      serverTime: `${serverTime}.000[-5:EST]`,
      language: 'ENG',
      intuBid: '00099',
      decimal: '.',
      statement: {
        kind: 'bank',
        currency: 'CAD',
        bankId: '900000999',
        acctId: CA_CHEQUING_ACCTID,
        start,
        end,
        txns: entries.map((e) => {
          const w = e.text as unknown as ReturnType<typeof wording>
          return { entry: e, name: w.name, ...(w.memo === undefined ? {} : { memo: w.memo }), time: '120000[-5:EST]' }
        }),
        ledger: { amountMinor: anchor.amountMinor, date: anchor.date, time: `${serverTime.slice(8)}[-5:EST]` },
      },
    }),
  )
}

function cardQfx(entries: Entry[], start: string, end: string, anchor: { date: string; amountMinor: number }): Uint8Array {
  return cp1252(
    ofxText({
      serverTime: `${end.replaceAll('-', '')}230000.000[-5:EST]`,
      language: 'ENG',
      fi: { org: 'Banque Fictive du Canada', fid: '00099' },
      intuBid: '00099',
      decimal: '.',
      statement: {
        kind: 'card',
        currency: 'CAD',
        acctId: CA_CARD_ACCTID,
        start,
        end,
        // Evening purchases keep their local date: the zone suffix must not move them to the next day.
        txns: entries.map((e, i) => ({ entry: e, name: (e.text as { name: string }).name, time: i % 3 === 0 ? '213000.000[-5:EST]' : '120000.000[-5:EST]' })),
        ledger: { amountMinor: anchor.amountMinor, date: anchor.date, time: '235959.000[-5:EST]' },
      },
    }),
  )
}
