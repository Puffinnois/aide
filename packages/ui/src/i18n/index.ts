import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'
import { DEFAULT_SETTINGS, type Locale } from '@aide/shared'
import { en, type Messages } from './en'
import { fr } from './fr'

export const MESSAGES: Record<Locale, Messages> = { en, fr }
export const LOCALES = Object.keys(MESSAGES) as Locale[]

declare module 'i18next' {
  interface CustomTypeOptions {
    resources: { translation: typeof en }
  }
}

void i18n.use(initReactI18next).init({
  resources: Object.fromEntries(LOCALES.map((l) => [l, { translation: MESSAGES[l] }])),
  lng: DEFAULT_SETTINGS.locale,
  fallbackLng: 'en',
  // React escapes output; values are pre-formatted strings.
  interpolation: { escapeValue: false },
  initAsync: false,
})

export { i18n }
