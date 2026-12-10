import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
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
      return f.format(n)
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
      relative,
      hoursAgo,
      date: (iso: string) => fmtShort(iso, locale),
      longDate: (iso: string) => fmtLong(iso, locale),
    }
  }, [t, locale, currency])
}

export type Format = ReturnType<typeof useFormat>
