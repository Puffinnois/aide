import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { currencyExponent } from '@aide/shared'
import { diffDays, fmtLong, fmtShort, parse, startOfToday } from './dates'
import { useSettings } from './settings'

export interface MoneyOptions {
  sign?: boolean
  round?: boolean
}

/** Decimal places of a currency's minor unit (2 for EUR, 0 for JPY). */
export function minorDigits(currency: string): number {
  return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
}

export const toMajor = (minor: number, currency: string) => minor / 10 ** minorDigits(currency)
export const toMinor = (major: number, currency: string) => Math.round(major * 10 ** minorDigits(currency))

/**
 * Minor units as an exact decimal string ("-1234.56" for -123456 at two decimals): Intl formats
 * it without the amount ever becoming a float.
 */
export function minorToDecimal(minor: number, currency: string): `${number}` {
  const exp = currencyExponent(currency)
  const negative = minor < 0
  const digits = String(Math.abs(Math.trunc(minor))).padStart(exp + 1, '0')
  const whole = exp === 0 ? digits : digits.slice(0, -exp)
  const fraction = exp === 0 ? '' : `.${digits.slice(-exp)}`
  return `${negative ? '-' : ''}${whole}${fraction}` as `${number}`
}

/**
 * Intl writes a negative amount with a hyphen-minus in English and French; the design draws the
 * minus sign (U+2212), which is as wide as a plus and lines up in a column of figures.
 */
export const trueMinus = (formatted: string): string => formatted.replaceAll('-', '\u2212')

/** Formatting bound to the chosen language and display currency, not the browser's. */
export function useFormat() {
  const { t, i18n } = useTranslation()
  const { settings } = useSettings()
  const locale = i18n.language
  const currency = settings.displayCurrency

  return useMemo(() => {
    const exact = new Intl.NumberFormat(locale, { style: 'currency', currency })
    const digits = exact.resolvedOptions().maximumFractionDigits ?? 2
    const formats = new Map<string, Intl.NumberFormat>()
    const money = (n: number, opts: MoneyOptions = {}) => {
      const key = `${opts.round ? 1 : 0}${opts.sign ? 1 : 0}`
      let f = formats.get(key)
      if (!f) {
        f = new Intl.NumberFormat(locale, {
          style: 'currency',
          currency,
          minimumFractionDigits: opts.round ? 0 : digits,
          maximumFractionDigits: opts.round ? 0 : digits,
          signDisplay: opts.sign ? 'exceptZero' : 'auto',
        })
        formats.set(key, f)
      }
      return trueMinus(f.format(n))
    }
    /** An amount in minor units of any currency: "−CA$64.18", "1 150 €" with `round`. */
    const minor = (amountMinor: number, ccy: string, opts: MoneyOptions = {}) => {
      const key = `${ccy}|${opts.round ? 1 : 0}${opts.sign ? 1 : 0}`
      let f = formats.get(key)
      if (!f) {
        const places = currencyExponent(ccy)
        f = new Intl.NumberFormat(locale, {
          style: 'currency',
          currency: ccy,
          minimumFractionDigits: opts.round ? 0 : places,
          maximumFractionDigits: opts.round ? 0 : places,
          roundingMode: 'halfExpand',
          signDisplay: opts.sign ? 'exceptZero' : 'auto',
        })
        formats.set(key, f)
      }
      return trueMinus(f.format(minorToDecimal(amountMinor, ccy)))
    }
    /** Axis ticks: "€3K", "3 k€". */
    const compact = (amountMinor: number, ccy: string) => {
      const key = `${ccy}|compact`
      let f = formats.get(key)
      if (!f) {
        f = new Intl.NumberFormat(locale, { style: 'currency', currency: ccy, notation: 'compact', maximumFractionDigits: 1 })
        formats.set(key, f)
      }
      return trueMinus(f.format(minorToDecimal(amountMinor, ccy)))
    }
    const capitalise = (s: string) => s.charAt(0).toLocaleUpperCase(locale) + s.slice(1)

    /** "tomorrow", "in 3 days" … or a short date beyond a week. `inline` keeps the lower case for mid-sentence use. */
    const relative = (iso: string, { inline = false } = {}) => {
      const n = diffDays(parse(iso), startOfToday())
      let word: string
      if (n === 0) word = t('date.today')
      else if (n === 1) word = t('date.tomorrow')
      else if (n === -1) word = t('date.yesterday')
      else if (n > 1 && n < 7) word = t('date.inDays', { count: n })
      else if (n < -1 && n > -7) word = t('date.daysAgo', { count: -n })
      else return fmtShort(iso, locale)
      return inline ? word : capitalise(word)
    }

    const hoursAgo = (h: number) => {
      if (h < 1) return capitalise(t('date.justNow'))
      if (h < 24) return capitalise(t('date.hoursAgo', { count: Math.round(h) }))
      const d = Math.round(h / 24)
      return capitalise(d === 1 ? t('date.yesterday') : t('date.daysAgoShort', { count: d }))
    }

    return {
      money,
      minor,
      compact,
      capitalise,
      relative,
      hoursAgo,
      date: (iso: string) => fmtShort(iso, locale),
      longDate: (iso: string) => fmtLong(iso, locale),
    }
  }, [t, locale, currency])
}

export type Format = ReturnType<typeof useFormat>
