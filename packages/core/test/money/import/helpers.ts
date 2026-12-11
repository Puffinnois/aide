import type { ImportResult } from '@aide/shared'
import { expect } from 'vitest'
import { StatementImporter, type ImporterDeps, type ImportOptions } from '../../../src/money/import/index.js'
import { loadShippedProfiles, repositoryProfilesDir, syncShippedProfiles } from '../../../src/money/profiles/index.js'
import { moneyStores, T0 } from '../helpers.js'

/** A migrated database with the shipped CSV profiles, and an importer over it. */
export function setup(deps: ImporterDeps = {}) {
  const stores = moneyStores()
  syncShippedProfiles(stores.bankProfiles, loadShippedProfiles(repositoryProfilesDir()).profiles, T0)
  const importer = new StatementImporter(stores.db, deps)
  let tick = 0
  /** Each call one second later, so runs and rows keep their order. */
  const run = (bytes: Uint8Array, options: Partial<ImportOptions> = {}): ImportResult =>
    importer.import(bytes, { source: 'upload', now: new Date(Date.UTC(2026, 11, 10, 9, 0, tick++)).toISOString(), ...options })
  return { ...stores, importer, run }
}

export type Imported = Extract<ImportResult, { status: 'imported' }>

export function imported(result: ImportResult): Imported {
  if (result.status !== 'imported') expect.fail(`expected imported, got ${result.status} ${JSON.stringify(result.status === 'failed' ? result.error : result.status === 'needs-input' ? result.needs : '')}`)
  return result
}

/** new / known / conflicting, summed over the file's accounts. */
export function counts(result: ImportResult): [number, number, number] {
  const r = imported(result)
  return [r.run.newCount, r.run.knownCount, r.run.conflictCount]
}

export interface OfxRow {
  date: string
  /** Decimal text as the bank writes it, e.g. "-42.50". */
  amount: string
  name: string
  memo?: string
  fitid?: string
}

export interface OfxStatement {
  acctId?: string
  bankId?: string
  currency?: string
  /** CHECKING, SAVINGS, or CC for a card statement. */
  type?: 'CHECKING' | 'SAVINGS' | 'CC'
  rows: OfxRow[]
  balance?: { amount: string; date: string }
}

const ofxDate = (d: string) => d.replaceAll('-', '')

/** An invented OFX 1.x file. */
export function ofx(o: { org?: string; statements: OfxStatement[] }): Uint8Array {
  const lines = ['OFXHEADER:100', 'DATA:OFXSGML', 'VERSION:102', 'SECURITY:NONE', 'ENCODING:USASCII', 'CHARSET:1252', 'COMPRESSION:NONE', 'OLDFILEUID:NONE', 'NEWFILEUID:NONE', '', '<OFX>']
  lines.push('<SIGNONMSGSRSV1><SONRS><STATUS><CODE>0<SEVERITY>INFO</STATUS><DTSERVER>20261210<LANGUAGE>FRA')
  if (o.org !== undefined) lines.push(`<FI><ORG>${o.org}<FID>99999</FI>`)
  lines.push('</SONRS></SIGNONMSGSRSV1>')
  const bank = o.statements.filter((s) => s.type !== 'CC')
  const cards = o.statements.filter((s) => s.type === 'CC')
  const body = (s: OfxStatement) => {
    const out: string[] = []
    if (s.currency !== undefined) out.push(`<CURDEF>${s.currency}`)
    if (s.type === 'CC') out.push(`<CCACCTFROM>${s.acctId === undefined ? '' : `<ACCTID>${s.acctId}`}</CCACCTFROM>`)
    else {
      out.push(`<BANKACCTFROM>${s.bankId === undefined ? '' : `<BANKID>${s.bankId}`}${s.acctId === undefined ? '' : `<ACCTID>${s.acctId}`}<ACCTTYPE>${s.type ?? 'CHECKING'}</BANKACCTFROM>`)
    }
    out.push('<BANKTRANLIST>')
    for (const r of s.rows) {
      out.push(`<STMTTRN><TRNTYPE>OTHER<DTPOSTED>${ofxDate(r.date)}<TRNAMT>${r.amount}${r.fitid === undefined ? '' : `<FITID>${r.fitid}`}<NAME>${r.name}${r.memo === undefined ? '' : `<MEMO>${r.memo}`}</STMTTRN>`)
    }
    out.push('</BANKTRANLIST>')
    if (s.balance !== undefined) out.push(`<LEDGERBAL><BALAMT>${s.balance.amount}<DTASOF>${ofxDate(s.balance.date)}120000</LEDGERBAL>`)
    return out
  }
  if (bank.length > 0) {
    lines.push('<BANKMSGSRSV1>')
    for (const s of bank) lines.push('<STMTTRNRS><TRNUID>1<STATUS><CODE>0<SEVERITY>INFO</STATUS><STMTRS>', ...body(s), '</STMTRS></STMTTRNRS>')
    lines.push('</BANKMSGSRSV1>')
  }
  if (cards.length > 0) {
    lines.push('<CREDITCARDMSGSRSV1>')
    for (const s of cards) lines.push('<CCSTMTTRNRS><TRNUID>1<STATUS><CODE>0<SEVERITY>INFO</STATUS><CCSTMTRS>', ...body(s), '</CCSTMTRS></CCSTMTTRNRS>')
    lines.push('</CREDITCARDMSGSRSV1>')
  }
  lines.push('</OFX>', '')
  return new TextEncoder().encode(lines.join('\n'))
}

export interface CsvRow {
  date: string
  label: string
  /** Signed decimal text with a comma, e.g. "-4,20". */
  amount: string
}

/**
 * An invented export in the Crédit Agricole layout the shipped profile reads: a preamble with
 * the account number, Date;Libellé;Débit euros;Crédit euros, newest first. No transaction ids.
 */
export function caCsv(rows: CsvRow[], account = '00000000001'): Uint8Array {
  const lines = ['Mme EXEMPLE CLAIRE;', `Compte de Dépôt carte n° ${account};`, ';', 'Date;Libellé;Débit euros;Crédit euros;']
  const sorted = [...rows].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  for (const r of sorted) {
    const [y, m, d] = r.date.split('-')
    const out = r.amount.startsWith('-')
    lines.push(`${d}/${m}/${y};"${r.label}";${out ? r.amount.slice(1) : ''};${out ? '' : r.amount};`)
  }
  return new TextEncoder().encode(lines.join('\n') + '\n')
}

/** A CSV in a layout no shipped profile knows: Day;Text;Value, no account number. */
export function unknownCsv(rows: CsvRow[]): Uint8Array {
  const lines = ['Jour;Texte;Valeur']
  for (const r of rows) {
    const [y, m, d] = r.date.split('-')
    lines.push(`${d}/${m}/${y};${r.label};${r.amount}`)
  }
  return new TextEncoder().encode(lines.join('\n') + '\n')
}
