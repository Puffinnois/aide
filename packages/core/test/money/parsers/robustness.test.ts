// Parsers must return a result object for any input: truncated files, mutated files, random
// bytes and random markup. A thrown exception, or the guard's `parser-crashed`, fails the test.
import { CsvInferenceSchema, isIsoDate, type BankProfile, type CsvProfile } from '@aide/shared'
import { describe, expect, it } from 'vitest'
import {
  parseCamt053,
  parseCsv,
  parseOfx,
  parseQif,
  parseStatementFile,
  previewCsv,
  readCsvRecords,
  type StatementParser,
} from '../../../src/money/parsers/index.js'
import { inferCsvProfile, loadShippedProfiles, readCsvStatement, repositoryProfilesDir } from '../../../src/money/profiles/index.js'
import type { ParseResult } from '../../../src/money/types.js'
import { bytes, fixture } from './helpers.js'

const SHIPPED = loadShippedProfiles(repositoryProfilesDir()).profiles
const csvProfile = (id: string): CsvProfile => {
  const p = SHIPPED.find((x) => x.id === id)
  if (p === undefined) throw new Error(`no shipped profile ${id}`)
  return p.profile
}
const INDICATOR: CsvProfile = {
  version: 1,
  hasHeader: true,
  dateFormat: 'DD MMM YYYY',
  decimalSeparator: ',',
  columns: { date: 'Date', description: ['Libellé', 'Détail'], balance: 'Solde', id: 'Ref', currency: 'Devise', account: 'Compte' },
  amount: { kind: 'indicator', column: 'Montant', indicator: 'Sens', debitValues: ['D'], creditValues: ['C'] },
  accountLabel: 'Compte',
}
const RECORDS: BankProfile[] = SHIPPED.map((p) => ({
  id: p.id, name: p.name, country: p.country, institution: p.institution, origin: 'shipped', format: 'csv',
  headerSignature: p.headerSignature, profile: p.profile, createdAt: '2026-12-10T08:00:00.000Z', updatedAt: '2026-12-10T08:00:00.000Z',
}))

const PARSERS: Record<string, StatementParser> = {
  parseOfx,
  parseCamt053,
  parseQif: (b, o) => parseQif(b, { currency: 'EUR', ...o }),
  parseStatementFile: (b, o) => parseStatementFile(b, { currency: 'EUR', ...o }),
  'parseCsv(fr/credit-agricole)': (b, o) => parseCsv(b, csvProfile('fr/credit-agricole'), o),
  'parseCsv(ca/td)': (b, o) => parseCsv(b, csvProfile('ca/td'), o),
  'parseCsv(indicator)': (b, o) => parseCsv(b, INDICATOR, { currency: 'EUR', ...o }),
  'parseStatementFile(csv)': (b, o) => parseStatementFile(b, { format: 'csv', csvProfile: csvProfile('ca/rbc'), ...o }),
}

const FIXTURES = [
  'ofx/fr-banque-fictive-1252.ofx',
  'ofx/ca-carte-fictive.qfx',
  'ofx/ofx2-xml.ofx',
  'camt/camt053-v02-two-statements.xml',
  'camt/camt053-v08.xml',
  'qif/us-month-first.qif',
  'qif/fr-day-first-1252.qif',
  'qif/ambiguous-dates.qif',
  'csv/fr-credit-agricole-1252.csv',
  'csv/fr-boursorama.csv',
  'csv/fr-societe-generale-1252.csv',
  'csv/ca-rbc.csv',
  'csv/ca-td.csv',
  'csv/ca-tangerine.csv',
  'csv/ca-caisse-fictive-fr.csv',
  'csv/ambiguous-dates.csv',
  'csv/revolut-like.csv',
  'csv/fr-bpce.csv',
  'csv/fr-credit-agricole-variant.csv',
  'ofx/unclosed-banktranlist.ofx',
  'ofx/unclosed-stmttrn.ofx',
]

// Deterministic, so a failure can be reproduced: mulberry32.
function rng(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function check(name: string, input: Uint8Array, result: ParseResult): void {
  expect(typeof result.ok, name).toBe('boolean')
  if (!result.ok) {
    expect(result.error.code, `${name}: ${result.error.detail ?? ''}`).not.toBe('parser-crashed')
    return
  }
  for (const s of result.statements) {
    for (const t of s.transactions) {
      expect(isIsoDate(t.date), name).toBe(true)
      expect(Number.isSafeInteger(t.amountMinor), name).toBe(true)
      expect(typeof t.description, name).toBe('string')
    }
    for (const b of s.balances) {
      expect(isIsoDate(b.date), name).toBe(true)
      expect(Number.isSafeInteger(b.amountMinor), name).toBe(true)
    }
    for (const w of s.warnings) expect(w.line === undefined || w.line > 0, name).toBe(true)
  }
  expect(input).toBeInstanceOf(Uint8Array)
}

// The CSV entry points that return something other than a ParseResult.
function runCsvExtras(label: string, input: Uint8Array): void {
  const inferred = inferCsvProfile(input, { currency: 'EUR' })
  if (inferred.ok) CsvInferenceSchema.parse(inferred.inference)
  else expect(inferred.error.code, `inferCsvProfile on ${label}`).not.toBe('parser-crashed')
  const read = readCsvStatement(input, { profiles: RECORDS, profileId: 'ca/td' })
  if (read.status === 'failed') expect(read.error.code, `readCsvStatement on ${label}`).not.toBe('parser-crashed')
  if (read.status === 'parsed') check(`readCsvStatement on ${label}`, input, read.result)
  const preview = previewCsv(input, INDICATOR)
  if (!preview.ok) expect(preview.error.code, `previewCsv on ${label}`).not.toBe('parser-crashed')
}

function runAll(label: string, input: Uint8Array): void {
  for (const [name, parse] of Object.entries(PARSERS)) {
    let result: ParseResult | undefined
    expect(() => {
      result = parse(input)
    }, `${name} threw on ${label}`).not.toThrow()
    check(`${name} on ${label}`, input, result as ParseResult)
  }
  expect(() => runCsvExtras(label, input), `CSV entry points threw on ${label}`).not.toThrow()
}

describe('parsers never throw', () => {
  it('on every fixture cut at many points', () => {
    for (const f of FIXTURES) {
      const full = fixture(f)
      const step = Math.max(1, Math.floor(full.length / 150))
      for (let end = 0; end <= full.length; end += step) runAll(`${f}[0:${end}]`, full.subarray(0, end))
      for (let start = 1; start < full.length; start += step * 7) runAll(`${f}[${start}:]`, full.subarray(start))
    }
  })

  it('on fixtures with random bytes changed', () => {
    const random = rng(42)
    for (const f of FIXTURES) {
      const full = fixture(f)
      for (let i = 0; i < 40; i++) {
        const copy = full.slice()
        const changes = 1 + Math.floor(random() * 20)
        for (let c = 0; c < changes; c++) copy[Math.floor(random() * copy.length)] = Math.floor(random() * 256)
        runAll(`${f} mutated #${i}`, copy)
      }
    }
  })

  it('on random bytes', () => {
    const random = rng(7)
    for (let i = 0; i < 300; i++) {
      const length = Math.floor(random() * 2048)
      const b = new Uint8Array(length)
      for (let j = 0; j < length; j++) b[j] = Math.floor(random() * 256)
      runAll(`random #${i}`, b)
    }
  })

  it('on random soups of statement markup', () => {
    const pieces = [
      '<', '>', '</', '/>', '<?', '?>', '<!--', '-->', '<![CDATA[', ']]>', '<!DOCTYPE', '&', '&amp;', '&#', '&#x', ';', '"', "'", '=',
      '\n', '\r\n', ' ', 'OFXHEADER:100\n', 'CHARSET:1252\n', '<OFX>', '</OFX>', '<STMTRS>', '</STMTRS>', '<CCSTMTRS>', '<CURDEF>EUR',
      '<BANKTRANLIST>', '</BANKTRANLIST>', '<STMTTRN>', '</STMTTRN>', '<DTPOSTED>20261131', '<DTPOSTED>20261101[-5:EST]',
      '<TRNAMT>-1,5', '<TRNAMT>9999999999999999999', '<FITID>1', '<NAME>X', '<LEDGERBAL>', '<BALAMT>1', '<DTASOF>00000101',
      '<CURRENCY><CURRATE>0<CURSYM>USD</CURRENCY>', '<CURRATE>99999999999999',
      '<Document>', '</Document>', '<BkToCstmrStmt>', '</BkToCstmrStmt>', '<Stmt>', '</Stmt>', '<Ntry>', '</Ntry>',
      '<Amt Ccy="EUR">', '<Amt Ccy="JPY">', '</Amt>', '1.00', '<CdtDbtInd>DBIT</CdtDbtInd>', '<RvslInd>true</RvslInd>',
      '<BookgDt><Dt>0000-01-01</Dt></BookgDt>', '<Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp>', '</Bal>', '<Dt><Dt>0000-01-01</Dt></Dt>',
      '!Type:Bank\n', '!Type:CCard\n', '!Account\n', '!Option:AutoSwitch\n', '^\n', 'D01/01/00\n', "D1/ 1'00\n", 'D0000-01-01\n',
      'T-1,234.56\n', 'T1.234,56\n', 'POpening Balance\n', 'L[X]\n', 'S\n', 'M\n',
    ]
    const random = rng(2026)
    for (let i = 0; i < 400; i++) {
      const parts: string[] = []
      const n = 1 + Math.floor(random() * 80)
      for (let j = 0; j < n; j++) parts.push(pieces[Math.floor(random() * pieces.length)] as string)
      runAll(`soup #${i}`, bytes(parts.join('')))
    }
  })

  it('on random soups of CSV', () => {
    const pieces = [
      ';', ',', '\t', '|', '"', '""', '\n', '\r\n', '\r', ' ', '\uFEFF', 'Date', 'Libellé', 'Montant', 'Débit', 'Crédit', 'Solde', 'Sens',
      'Date;Libellé;Débit euros;Crédit euros;', 'Date,Description,Amount', 'Date;Libellé;Détail;Montant;Sens;Solde;Ref;Devise;Compte\n',
      'Compte : 0001\n', '01/11/2026', '31/02/2026', '11/31/2026', '2026-11-01', '20261101', '01 nov. 2026', 'Nov 1, 2026', '1/1/70',
      '-12,50', '1 234,56', '1,234.56', '(5.00)', '9999999999999999999', '0', 'D', 'C', 'EUR', 'JPY', 'xx', '="0001"', 'Total',
    ]
    const random = rng(1252)
    for (let i = 0; i < 400; i++) {
      const parts: string[] = []
      const n = 1 + Math.floor(random() * 120)
      for (let j = 0; j < n; j++) parts.push(pieces[Math.floor(random() * pieces.length)] as string)
      runAll(`csv soup #${i}`, bytes(parts.join('')))
    }
  })

  it('on hostile CSV shapes, in bounded time', () => {
    const shapes: Record<string, string> = {
      'one wide line': ';'.repeat(2_000_000),
      'only quotes': '"'.repeat(2_000_000),
      'only line breaks': '\n'.repeat(1_000_000),
      'an unclosed quote at the start': `Date;Libellé;Débit euros;Crédit euros\n01/11/2026;"${'x;'.repeat(500_000)}`,
      'many short rows': 'Date;Libellé;Débit euros;Crédit euros\n' + '01/11/2026;A;1,00;\n'.repeat(100_000),
    }
    for (const [name, text] of Object.entries(shapes)) {
      const input = bytes(text)
      const started = performance.now()
      runAll(name, input)
      expect(performance.now() - started, name).toBeLessThan(20_000)
    }
    expect(readCsvRecords(shapes['one wide line'] as string, ';').records).toEqual([])
  }, 120_000)

  it('on a large but valid file, in reasonable time', () => {
    const entry = (i: number) =>
      `<Ntry><Amt Ccy="EUR">${i % 1000}.${String(i % 100).padStart(2, '0')}</Amt><CdtDbtInd>${i % 2 ? 'DBIT' : 'CRDT'}</CdtDbtInd>` +
      `<BookgDt><Dt>2026-11-${String((i % 28) + 1).padStart(2, '0')}</Dt></BookgDt><AcctSvcrRef>R${i}</AcctSvcrRef>` +
      `<NtryDtls><TxDtls><RmtInf><Ustrd>Payment ${i}</Ustrd></RmtInf></TxDtls></NtryDtls></Ntry>\n`
    const file = bytes(`<Document><BkToCstmrStmt><Stmt><Acct><Id><Othr><Id>X</Id></Othr></Id><Ccy>EUR</Ccy></Acct>\n` +
      Array.from({ length: 30_000 }, (_, i) => entry(i)).join('') + '</Stmt></BkToCstmrStmt></Document>')
    expect(file.length).toBeGreaterThan(5_000_000)
    const result = parseCamt053(file)
    expect(result.ok && result.statements[0]?.transactions.length).toBe(30_000)
    expect(result.ok && result.statements[0]?.transactions[29_999]).toEqual({
      date: '2026-11-12', amountMinor: -99999, description: 'Payment 29999', externalId: 'R29999', line: 30_001,
    })
  })
})
