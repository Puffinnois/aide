import { describe, expect, it } from 'vitest'
import { parseCamt053 } from '../../../src/money/parsers/index.js'
import { bytes, codes, errorOf, fixture, statementsOf } from './helpers.js'

describe('parseCamt053: version .001.02, two statements', () => {
  const result = parseCamt053(fixture('camt/camt053-v02-two-statements.xml'))

  it('reads both accounts', () => {
    const [eur, chf] = statementsOf(result)
    expect(statementsOf(result)).toHaveLength(2)
    expect(eur?.format).toBe('camt053')
    expect(eur?.account).toEqual({
      externalId: 'FR7699999000010000012345693',
      institution: 'FICTFRPPXXX',
      name: 'Compte courant fictif',
      currency: 'EUR',
    })
    // No Acct/Ccy: the currency comes from the amounts.
    expect(chf?.account).toEqual({ externalId: 'ACCT-0002-FICTIF', institution: 'Banque Exemple SA', currency: 'CHF' })
  })

  it('reads entries: direction, reversal, batch as one entry, remittance and fallbacks', () => {
    const [eur] = statementsOf(result)
    expect(eur?.transactions).toEqual([
      { date: '2026-11-05', amountMinor: 25000, description: 'Jean Fictif Remboursement dîner du 2 novembre', externalId: 'FICT-REF-0001', line: 35 },
      { date: '2026-11-10', amountMinor: -1544, description: 'CARTE 09/11 LIBRAIRIE IMAGINAIRE & CIE', externalId: 'FICT-REF-0002', line: 51 },
      // A reversed debit is money back.
      { date: '2026-11-12', amountMinor: 3000, description: 'ANNULATION PRLV SEPA ABONNEMENT FICTIF', externalId: 'FICT-REF-0003', line: 60 },
      {
        date: '2026-11-20',
        amountMinor: -10000,
        description: 'Plombier Exemple Facture 2026-001 ; Jardinier Exemple RF18539007547034',
        externalId: 'FICT-REF-0004',
        line: 69,
      },
    ])
  })

  it('anchors OPBD to the previous day and CLBD to its own, ignoring CLAV', () => {
    const [eur, chf] = statementsOf(result)
    expect(eur?.balances).toEqual([
      { date: '2026-10-31', amountMinor: 100000 },
      { date: '2026-11-30', amountMinor: 116456 },
    ])
    expect(chf?.balances).toEqual([
      { date: '2026-10-31', amountMinor: -5000 },
      { date: '2026-11-30', amountMinor: 3000 },
    ])
  })

  it('balances reconcile with the entries', () => {
    for (const s of statementsOf(result)) {
      const [open, close] = s.balances
      const sum = s.transactions.reduce((acc, t) => acc + t.amountMinor, 0)
      expect((open?.amountMinor ?? 0) + sum).toBe(close?.amountMinor)
    }
  })

  it('skips the pending entry with a warning; takes the date of a DtTm as written and a detail AcctSvcrRef', () => {
    const [eur, chf] = statementsOf(result)
    expect(eur?.warnings).toEqual([{ code: 'entry-not-booked', line: 91, detail: 'PDNG' }])
    expect(chf?.transactions).toEqual([
      { date: '2026-11-20', amountMinor: 8000, description: 'Marie Exemple', externalId: 'FICT-TX-0077', line: 118 },
    ])
    expect(chf?.warnings).toEqual([])
  })
})

describe('parseCamt053: version .001.08 with a namespace prefix', () => {
  it('reads Sts/Cd, Pty/Nm, BICFI, DtTm and PRCD, and skips an entry in another currency', () => {
    const [s] = statementsOf(parseCamt053(fixture('camt/camt053-v08.xml')))
    expect(s?.account).toEqual({ externalId: 'DE97999999990000012345', institution: 'FICTDEFFXXX', currency: 'EUR' })
    expect(s?.transactions).toEqual([
      { date: '2026-12-01', amountMinor: -4490, description: 'Stadtwerke Beispiel Abschlag Dezember', externalId: 'FICT-DE-0001', line: 24 },
    ])
    expect(s?.balances).toEqual([
      { date: '2026-11-30', amountMinor: 20000 },
      { date: '2026-12-01', amountMinor: 15510 },
    ])
    expect(s?.warnings).toEqual([{ code: 'currency-mismatch', line: 38, detail: '10.00' }])
  })
})

function camt(stmt: string): Uint8Array {
  return bytes(`<?xml version="1.0" encoding="UTF-8"?>
<Document xmlns="urn:iso:std:iso:20022:tech:xsd:camt.053.001.04"><BkToCstmrStmt><Stmt>
<Acct><Id><IBAN>FR7699999000010000012345693</IBAN></Id><Ccy>EUR</Ccy></Acct>${stmt}</Stmt></BkToCstmrStmt></Document>`)
}

describe('parseCamt053: edge cases', () => {
  it('falls back to the value date, and skips entries with bad amounts or dates', () => {
    const [s] = statementsOf(parseCamt053(camt(`
<Ntry><Amt Ccy="EUR">1.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><ValDt><Dt>2026-11-02</Dt></ValDt><AddtlNtryInf>VALUE DATE</AddtlNtryInf></Ntry>
<Ntry><Amt Ccy="EUR">-1.00</Amt><CdtDbtInd>DBIT</CdtDbtInd><BookgDt><Dt>2026-11-02</Dt></BookgDt></Ntry>
<Ntry><Amt Ccy="EUR">1.00</Amt><CdtDbtInd>XXXX</CdtDbtInd><BookgDt><Dt>2026-11-02</Dt></BookgDt></Ntry>
<Ntry><Amt Ccy="EUR">1.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2026-02-30</Dt></BookgDt></Ntry>
<Ntry><Amt Ccy="EUR">1.005</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2026-11-03</Dt></BookgDt></Ntry>
<Ntry><Amt Ccy="EUR">2</Amt><CdtDbtInd>CRDT</CdtDbtInd><BookgDt><Dt>2026-11-03</Dt></BookgDt></Ntry>`)))
    expect(s?.transactions).toEqual([
      { date: '2026-11-02', amountMinor: -100, description: 'VALUE DATE', line: 4 },
      { date: '2026-11-03', amountMinor: 200, description: '', line: 9 },
    ])
    expect(codes(s!)).toEqual(['booking-date-missing', 'amount-invalid', 'amount-invalid', 'date-invalid', 'amount-invalid', 'description-missing'])
  })

  it('warns when two balances for one day disagree', () => {
    const [s] = statementsOf(parseCamt053(camt(`
<Bal><Tp><CdOrPrtry><Cd>PRCD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">10.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-10-31</Dt></Dt></Bal>
<Bal><Tp><CdOrPrtry><Cd>OPBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">10.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-11-01</Dt></Dt></Bal>
<Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">10.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-11-30</Dt></Dt></Bal>
<Bal><Tp><CdOrPrtry><Cd>CLBD</Cd></CdOrPrtry></Tp><Amt Ccy="EUR">11.00</Amt><CdtDbtInd>CRDT</CdtDbtInd><Dt><Dt>2026-11-30</Dt></Dt></Bal>`)))
    expect(s?.balances).toEqual([
      { date: '2026-10-31', amountMinor: 1000 },
      { date: '2026-11-30', amountMinor: 1000 },
      { date: '2026-11-30', amountMinor: 1100 },
    ])
    expect(s?.warnings).toEqual([{ code: 'balance-conflict', line: 7, detail: 'CLBD 2026-11-30' }])
  })

  it('needs a currency when the file has none', () => {
    const file = bytes('<Document><BkToCstmrStmt><Stmt><Acct><Id><Othr><Id>X</Id></Othr></Id></Acct></Stmt></BkToCstmrStmt></Document>')
    expect(errorOf(parseCamt053(file)).code).toBe('currency-required')
    expect(statementsOf(parseCamt053(file, { currency: 'EUR' }))[0]?.account).toEqual({ externalId: 'X', currency: 'EUR' })
  })

  it('refuses DOCTYPE and entity declarations, unknown entities, other messages and truncation', () => {
    const doctype = '<?xml version="1.0"?>\n<!DOCTYPE Document [<!ENTITY lol "lol">]>\n<Document><BkToCstmrStmt/></Document>'
    expect(errorOf(parseCamt053(bytes(doctype)))).toEqual({ code: 'xml-declaration-refused', detail: 'line 2' })
    expect(errorOf(parseCamt053(bytes('<Document><BkToCstmrStmt><Stmt>&lol;</Stmt></BkToCstmrStmt></Document>'))).code).toBe('xml-bad-entity')
    expect(errorOf(parseCamt053(bytes('<Document><BkToCstmrAcctRpt/></Document>'))).code).toBe('camt-not-statement')
    expect(errorOf(parseCamt053(bytes('<Document><BkToCstmrStmt><GrpHdr/></BkToCstmrStmt></Document>'))).code).toBe('camt-no-statement')
    const full = fixture('camt/camt053-v02-two-statements.xml')
    expect(errorOf(parseCamt053(full.subarray(0, full.length - 30))).code).toBe('xml-truncated')
    expect(errorOf(parseCamt053(full, { maxBytes: 1024 })).code).toBe('file-too-large')
  })
})
