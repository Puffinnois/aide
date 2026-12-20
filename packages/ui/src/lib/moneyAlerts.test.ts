import { describe, expect, it } from 'vitest'
import { AlertListSchema, type Alert } from '@aide/shared'
import { i18n } from '../i18n'
import { moneyAlertText } from '../i18n/moneyAlerts'
import { fmtShort } from './dates'
import { minorToDecimal, trueMinus } from './format'
import * as rec from './testdata/recorded'

const recorded = AlertListSchema.parse(rec.alerts).items
const base = recorded[0]
const stamp = base.createdAt
const extra: Alert[] = [
  { ...base, kind: 'low-balance', date: '2026-12-27', balanceMinor: 26795, bufferMinor: 40000, currency: 'EUR', cause: { label: 'Rent', amountMinor: -85000 } },
  { ...base, kind: 'missed', merchantId: base.id, merchant: 'Mutuelle', recurringId: base.id, amountMinor: -4850, currency: 'EUR', expectedDate: '2026-12-05', occurrences: 5 },
  { ...base, kind: 'stale', lastDate: '2026-11-02', rhythmDays: 30 },
  { ...base, kind: 'balance-gap', fromDate: '2026-11-02', toDate: '2026-11-05', differenceMinor: -21206, currency: 'EUR', missingDays: 3, createdAt: stamp },
]

describe('alert text', () => {
  for (const locale of ['en', 'fr'] as const) {
    it(`says every alert kind in ${locale}, with no placeholder or double stop left`, async () => {
      await i18n.changeLanguage(locale)
      const f = {
        minor: (m: number, c: string) => new Intl.NumberFormat(locale, { style: 'currency', currency: c }).format(minorToDecimal(m, c)),
        date: (d: string) => fmtShort(d, locale),
      }
      for (const a of [...recorded, ...extra]) {
        const text = moneyAlertText(a, i18n.t, f, 'Current account')
        for (const s of [text.title, text.detail, text.suggestion ?? '']) {
          expect(s).not.toMatch(/\{\{|\.\.(\s|$)|undefined/)
        }
        expect(text.title.length).toBeGreaterThan(5)
      }
    })
  }

  it('says “twice” for two identical payments', async () => {
    await i18n.changeLanguage('en')
    const dup = recorded.find((a) => a.kind === 'duplicate')
    if (!dup) throw new Error('expected a duplicate')
    expect(moneyAlertText(dup, i18n.t, { minor: String, date: String }, 'x').title).toMatch(/^Charged twice by/)
  })
})

describe('minorToDecimal', () => {
  it('writes minor units as an exact decimal', () => {
    expect(minorToDecimal(123456, 'EUR')).toBe('1234.56')
    expect(minorToDecimal(-5, 'EUR')).toBe('-0.05')
    expect(minorToDecimal(1234, 'JPY')).toBe('1234')
    expect(minorToDecimal(1, 'KWD')).toBe('0.001')
  })
})

describe('trueMinus', () => {
  it('draws the minus sign in place of the hyphen Intl writes', () => {
    for (const locale of ['en', 'fr']) {
      const written = trueMinus(new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' }).format(-64.18))
      expect(written).toContain('\u2212')
      expect(written).not.toContain('-')
    }
    expect(trueMinus('+€12.00')).toBe('+€12.00')
  })
})

describe('copy corrections from the task 3 review', () => {
  it('the merchant toast states no count, and the balance dialog promises no card payment forecast', async () => {
    for (const locale of ['en', 'fr'] as const) {
      await i18n.changeLanguage(locale)
      const toast = i18n.t('money.category.merchantToast', { merchant: 'Monoprix', category: i18n.t('category.groceries') })
      expect(toast).not.toMatch(/\d/)
      const balance = Object.values(i18n.getResourceBundle(locale, 'translation').money.balance).join(' ')
      expect(balance).not.toMatch(/current account|compte courant|payment is forecast|paiement.*prévu/i)
      expect(i18n.t('money.tiles.committed')).toMatch(/each month|chaque mois/)
    }
    await i18n.changeLanguage('en')
    expect(i18n.t('money.category.merchantToast', { merchant: 'Monoprix', category: 'Groceries' })).toBe('Monoprix is now Groceries, with its past transactions.')
  })
})
