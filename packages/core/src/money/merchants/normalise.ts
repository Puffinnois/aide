// Merchant normalisation (spec §7.6 step 1): a raw bank description to a stable merchant key, a
// display name and the kind of movement. Pure, deterministic, never throws, and its cost is
// bounded by MAX_DESCRIPTION_LENGTH. When unsure whether a word names the payee, it is kept:
// two payees merged under one key is worse than one payee under two keys, which the user can
// merge.
import { BRANDS, GENERIC_MERCHANTS, type Brand } from './brands.js'
import type { MovementKind, NormalisedDescription } from './types.js'
import {
  CHANNEL_NOISE,
  CITIES,
  CITY_PREFIXES,
  CIVILITIES,
  COUNTRIES,
  FACILITATOR,
  FEE_START,
  GLUED_COUNTRIES,
  INTEREST_START,
  LEGAL_PREFIXES,
  LEGAL_SUFFIXES,
  LINKING_WORDS,
  MONTHS,
  PERIOD_WORDS,
  PROVINCES,
  PURPOSE_WORDS,
  RAIL_PHRASES,
  RAIL_PREFIXES,
  RAIL_SUFFIXES,
  SHORT_WORDS,
  SMALL_WORDS,
  TAIL_MARKERS,
  TRAILING_NOISE,
} from './vocabulary.js'

/** Longer input is cut first. Real descriptions are well under it; it bounds every step after. */
export const MAX_DESCRIPTION_LENGTH = 400
const MAX_KEY_WORDS = 8
const MAX_KEY_LENGTH = 64
const MAX_TEXT_LENGTH = 200

/** Kinds whose payee is a person or an employer: civilities and purpose words go, cities stay. */
const TRANSFER_KINDS: ReadonlySet<MovementKind> = new Set(['transfer', 'transfer-in', 'transfer-out', 'deposit'])
/** Kinds that name no payee: every such movement is one generic merchant. */
const PAYEELESS_KINDS: ReadonlySet<MovementKind> = new Set(['withdrawal', 'cheque', 'cheque-deposit'])

const GENERIC_BY_KEY: ReadonlyMap<string, { key: string; name: string; kind: MovementKind }> = new Map(
  (Object.entries(GENERIC_MERCHANTS) as [MovementKind, { key: string; name: string }][])
    .reverse() // 'transfer' is listed before its directed forms, so it is the one kept
    .map(([kind, g]) => [g.key, { ...g, kind }]),
)
/** Longest first, so "amazon prime" is tried before "amazon". */
const BRANDS_BY_LENGTH: readonly Brand[] = [...BRANDS].sort((a, b) => b.match.length - a.match.length)

const FX_AMOUNT =
  /-?\b\d{1,3}(?:[ .]?\d{3})*[.,]\d{2} ?(?:EUR|USD|GBP|CHF|CAD|JPY|SEK|NOK|DKK|PLN|CZK|HUF|AUD|NZD|MAD|TND|XOF|XPF|CNY|HKD|SGD|AED|TRY|RON)\b/gi
const FX_RATE = /\b1 ?EUROS? ?= ?\d+(?:[.,]\d+)?/gi
const PLAIN_AMOUNT = /(?:^| )[-+]?\d+[.,]\d{2}(?= |$)/g
const CARD_MASKS: readonly RegExp[] = [
  /\bCB ?\*+[\dX]*-?/gi,
  /\*{2,}[\dX]{1,4}/g,
  /\b[\dX]{4,}X{3,}[\dX]*\b/gi,
  /\bX{2,}\d{2,4}\b/gi,
  /\bX\d{4}\b/gi,
]
const DATES: readonly RegExp[] = [
  /\b\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?\b/g,
  /\b\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}\b/g,
  /\b(?:19|20)\d{2}[/-]\d{1,2}\b/g,
  /\b\d{1,2}[/-](?:19|20)\d{2}\b/g,
  /\b\d{1,2}[/.]\d{1,2}\b/g,
  /\b\d{1,2}[:H]\d{2}(?::\d{2})?\b/gi,
  new RegExp(`\\b(?:${MONTHS})\\.? ?(?:19|20)\\d{2}\\b`, 'gi'),
]
const PERIOD_MONTH = new RegExp(`\\b(${PERIOD_WORDS})(?: DE| DU| D'| D)? ?(?:${MONTHS})\\b\\.?`, 'gi')
const STORE_NUMBERS: readonly RegExp[] = [
  /#\s?\d+\b/g,
  /\bFACT(?:URE)?\.?(?: ?N[O°]?\.?)? ?:? ?[A-Z0-9-]*\d[A-Z0-9-]*/gi,
  /\b(?:NO|STORE|MAG|MAGASIN|SUCC|SUCCURSALE) ?[.:]? ?\d{2,}\b/gi,
  / - \d{1,6}\b/g,
]
const DOMAIN = /^(?:WWW\.|[A-Z0-9-]+\.)*?([A-Z0-9-]+)\.(?:COM|FR|CA|NET|ORG|IO|CO|UK|DE|EU|BE|CH|APP|TV|ME|AI|SHOP|STORE)(?:[/*.].*)?$/i
/** A French department glued to the city after a 15-character name: "69VILLEURBANNE". */
const DEPT_CITY = /^(?:\d{2}|2A|2B)[A-Z]{2,}/
/** The same, glued to a truncated name as well: "BORDEAUX30BORDEAUX", "GA44NANTES". */
const NAME_DEPT_CITY = /^([A-Z][A-Z'&.-]*?)(?:\d{2}|2A|2B)[A-Z]{3,}/

type Core = NormalisedDescription

/**
 * Normalises a raw bank description. Idempotent: normalising the returned name gives the same
 * key and name. A description that keeps nothing identifying (only a card number and a date,
 * say) gets the generic merchant of its kind, e.g. "card payment".
 */
export function normaliseDescription(raw: string): NormalisedDescription {
  const first = core(typeof raw === 'string' ? raw : '')
  // Each pass only removes words or maps a brand, so this settles in one or two passes; the
  // loop makes the name a fixed point, which is what idempotence needs.
  let result = first
  for (let i = 0; i < 4; i++) {
    const again = core(result.name)
    if (again.key === result.key && again.name === result.name) break
    result = again
  }
  return { key: result.key, name: result.name, kind: first.kind, text: first.text }
}

/** The merchant key alone. */
export function merchantKey(raw: string): string {
  return normaliseDescription(raw).key
}

/**
 * A description folded for comparison: no accents, lower case, punctuation as spaces. Unlike
 * the merchant key it removes nothing, so it does not change when the normaliser or the brand
 * table is improved: a deduplication fingerprint should use this, not the key.
 */
export function foldDescription(raw: string): string {
  return fold(prepare(typeof raw === 'string' ? raw : ''))
}

/** Accents off, ligatures spelt out, typographic marks to ASCII, anything else odd to a space. */
function prepare(raw: string): string {
  return (raw.length > MAX_DESCRIPTION_LENGTH ? raw.slice(0, MAX_DESCRIPTION_LENGTH) : raw)
    .replace(/œ/g, 'oe')
    .replace(/Œ/g, 'OE')
    .replace(/æ/g, 'ae')
    .replace(/Æ/g, 'AE')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .replace(/[‘’ʼ`´]/g, "'")
    .replace(/[‐-―]/g, '-')
    .replace(/[^\p{L}\p{N}\x21-\x7e]+/gu, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()
}

/** Lower case, English possessive joined ("mcdonald's" is one word), "&" dropped, the rest split. */
function fold(s: string): string {
  return words(s)
    .map((w) => w.toLowerCase())
    .join(' ')
}

function words(s: string): string[] {
  return s
    .replace(/'s\b/gi, (m) => m.slice(1))
    .replace(/&/g, '')
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w !== '')
}

function core(input: string): Core {
  let s = prepare(input)
    // "C & A", "A & W" are one name; "E.D.F.", "C.P.A.M." are one word.
    .replace(/\b([A-Za-z]) ?& ?([A-Za-z])\b/g, '$1&$2')
    .replace(/\b(?:[A-Za-z]\.){2,}[A-Za-z]?\.?(?= |$)/g, (m) => m.replace(/\./g, ''))
  const text = fold(s).slice(0, MAX_TEXT_LENGTH).trim()
  const generic = GENERIC_BY_KEY.get(text)
  if (generic) return { key: generic.key, name: generic.name, kind: generic.kind, text }

  // Widened on purpose: setKind assigns it from a closure, which narrowing does not see.
  let kind = 'unknown' as MovementKind
  let maskedCard = false
  const setKind = (k: MovementKind) => {
    // The first rail wins, except that a card prefix gives way to what follows it: some banks
    // write "CARTE X1234 RETRAIT DAB".
    if (kind === 'unknown' || (kind === 'card' && k !== 'card')) kind = k
  }

  // References and machine-written tails: CAMT batches, SG-style "DE:" fields, mandates, FX.
  s = s.replace(/ ; .*$/, '').replace(/;/g, ' ')
  let labelled: MovementKind | undefined
  s = s.replace(/\b(DE|FROM|TO|POUR) ?: ?/gi, (_m, label: string) => {
    labelled ??= /^(?:TO|POUR)$/i.test(label) ? 'transfer-out' : 'transfer-in'
    return ' '
  })
  s = s.replace(TAIL_MARKERS, '')
  for (const [re, k] of RAIL_PHRASES) {
    s = s.replace(re, (matched) => {
      setKind(direction(k, matched))
      return ' '
    })
  }
  s = s.replace(CHANNEL_NOISE, ' ')
  let fx = false
  s = s.replace(FX_AMOUNT, () => {
    fx = true
    return ' '
  })
  s = s.replace(FX_RATE, ' ')
  for (const re of CARD_MASKS) {
    s = s.replace(re, () => {
      maskedCard = true
      return ' '
    })
  }
  for (const re of DATES) s = s.replace(re, ' ')
  s = s.replace(PERIOD_MONTH, '$1').replace(PLAIN_AMOUNT, ' ').replace(/ {2,}/g, ' ').trim()

  // Payment-rail prefixes, with the dates and numbers banks put before or between them.
  for (let i = 0; i < 8; i++) {
    s = s.replace(/^[\s\-/*.:#,;+_()]+/, '')
    const number = /^\d{3,}(?= |$)/.exec(s)
    if (number) {
      s = s.slice(number[0].length)
      continue
    }
    const rail = RAIL_PREFIXES.find(([re]) => re.test(s))
    if (!rail) break
    const matched = rail[0].exec(s)?.[0] ?? ''
    if (matched === '') break
    setKind(direction(rail[1], matched))
    s = s.slice(matched.length)
  }
  // Rail words written at the end, with the numbers and dashes that follow them on some lines.
  for (let i = 0; i < 4; i++) {
    const end = s.replace(/(?:[\s\-/*.:#,;+_()][\s\-/*.:#,;+_()\d]*)?$/, '')
    const rail = RAIL_SUFFIXES.find(([re]) => re.test(end))
    if (!rail) break
    setKind(rail[1])
    s = end.replace(rail[0], '')
  }
  if (kind === 'transfer' && labelled) kind = labelled
  if (PAYEELESS_KINDS.has(kind)) return { ...GENERIC_MERCHANTS[kind], kind, text }
  for (let i = 0; i < 2; i++) s = s.replace(/^[\s\-/*.:#,;+_()]+/, '').replace(FACILITATOR, '')
  for (const re of STORE_NUMBERS) s = s.replace(re, ' ')

  let tokens = s
    .replace(/\/\d+\b/g, ' ')
    .split(/[ /]/)
    .filter((t) => t !== '')
  tokens = tokens.map((t) => DOMAIN.exec(t)?.[1] ?? t)
  tokens = cutGluedCity(tokens)
  tokens = cutCountry(tokens, fx)
  if (TRANSFER_KINDS.has(kind)) tokens = cutTransferMotive(tokens)
  tokens = tokens.filter((t) => !isReference(t))
  tokens = cutProvince(tokens)
  // Only on a card payment: a transfer's counterparty can be called Paris or Perpignan.
  if (kind === 'card' || (kind === 'unknown' && maskedCard)) tokens = cutCity(tokens)
  while (tokens.length > 0 && TRAILING_NOISE.has(tokens[tokens.length - 1]!.toLowerCase().replace(/[^a-z]/g, ''))) tokens.pop()

  let list = collapseRepeats(tokens.flatMap(words).filter((w) => !/^\d{3,}$/.test(w)))
  list = trimWords(list, kind)
  if (list.length > MAX_KEY_WORDS) list = list.slice(0, MAX_KEY_WORDS)
  while (list.length > 1 && list.join(' ').length > MAX_KEY_LENGTH) list.pop()
  if (list.length === 1 && list[0]!.length > MAX_KEY_LENGTH) list = [list[0]!.slice(0, MAX_KEY_LENGTH)]

  // The key is a merchant's identity: changing how it is built gives existing payees new keys,
  // so the next import creates a second merchant beside the old one. Aide is unreleased, so no
  // stored data depends on today's keys and nothing is migrated. Once released, a change here
  // (or in the vocabulary or brand tables) must ship with a migration that recomputes the keys
  // of past descriptions and records each old key as an alias of its merchant.
  const key = list.map((w) => w.toLowerCase()).join(' ')
  if (kind === 'unknown' || (kind === 'card' && maskedCard)) {
    if (FEE_START.test(key)) kind = 'fee'
    else if (INTEREST_START.test(key)) kind = 'interest'
  }
  if (kind === 'unknown' && maskedCard) kind = 'card'
  if (key === '') return { ...GENERIC_MERCHANTS[kind], kind, text }

  const brand = BRANDS_BY_LENGTH.find((b) => key === b.match || key.startsWith(`${b.match} `))
  if (brand) return { key: brand.key, name: brand.name, kind, text }
  const exact = GENERIC_BY_KEY.get(key)
  if (exact) return { key: exact.key, name: exact.name, kind, text }
  return { key, name: displayName(list), kind, text }
}

/**
 * A payee written twice is the payee field and the memo field saying the same thing, as many
 * OFX exports do ("PRLV SEPA TELECOM FICTIF Telecom Fictif"): an immediately repeated run of
 * words of any length is kept once. Words are already accent-free; case is ignored. When the
 * two copies differ only in their last word, one being a truncation of the other (a NAME field
 * cut short: "TELECOM FIC Telecom Fictif"), the longer is kept; this needs a run of at least two
 * words, so "JEAN JEANNE" stays two names.
 */
function collapseRepeats(list: string[]): string[] {
  let w = [...list]
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()
  for (let changed = true; changed; ) {
    changed = false
    for (let len = Math.floor(w.length / 2); len >= 1 && !changed; len--) {
      for (let i = 0; i + 2 * len <= w.length && !changed; i++) {
        let equal = true
        for (let j = 0; j < len - 1 && equal; j++) equal = same(w[i + j]!, w[i + len + j]!)
        if (!equal) continue
        const a = w[i + len - 1]!.toLowerCase()
        const b = w[i + 2 * len - 1]!.toLowerCase()
        if (a === b || (len >= 2 && b.startsWith(a) && a.length >= 2)) {
          w = [...w.slice(0, i), ...w.slice(i + len)]
          changed = true
        } else if (len >= 2 && a.startsWith(b) && b.length >= 2) {
          w = [...w.slice(0, i + len), ...w.slice(i + 2 * len)]
          changed = true
        }
      }
    }
  }
  return w
}

/** A plain "transfer" prefix often carries its direction in its own words. */
function direction(kind: MovementKind, matched: string): MovementKind {
  if (kind !== 'transfer') return kind
  if (/\b(?:SENT|TO|EMIS|POUR|VERS)\b/i.test(matched)) return 'transfer-out'
  if (/\b(?:RECEIVED|AUTODEPOSIT|FROM|RECU|DE)\b/i.test(matched)) return 'transfer-in'
  return kind
}

/** Everything from a department-and-city token on: the payee's name ends before it. */
function cutGluedCity(tokens: string[]): string[] {
  for (let i = 0; i < tokens.length; i++) {
    const up = tokens[i]!.toUpperCase()
    if (i >= 1 && DEPT_CITY.test(up)) return tokens.slice(0, i)
    const glued = NAME_DEPT_CITY.exec(up)
    if (glued && glued[1]!.length >= 2) return [...tokens.slice(0, i), tokens[i]!.slice(0, glued[1]!.length)]
  }
  return tokens
}

/**
 * The country a card network writes after the name, and the city after it. With an FX
 * annotation the layout is known, so any country code counts; without one only a standalone
 * "FR" does, since other codes are also words (DE, ES, IT, CA...).
 */
function cutCountry(tokens: string[], fx: boolean): string[] {
  for (let i = tokens.length - 1; i >= 1; i--) {
    const up = tokens[i]!.toUpperCase()
    if (fx ? COUNTRIES.has(up) : up === 'FR' && tokens.length - i <= 4) return tokens.slice(0, i)
  }
  if (!fx) return tokens
  for (let i = tokens.length - 2; i >= 1; i--) {
    const glued = GLUED_COUNTRIES.exec(tokens[i]!.toUpperCase())
    if (glued) {
      const name = tokens[i]!.slice(0, glued[1]!.length)
      return /^\d+$/.test(name) ? tokens.slice(0, i) : [...tokens.slice(0, i), name]
    }
  }
  return tokens
}

/**
 * On a transfer the counterparty comes first and the free-text motive after it, which changes
 * from one transfer to the next. The name ends at a reference number, at a repeated transfer
 * word ("... Virement de ..."), or where a name written in capitals meets lower-case text
 * ("DUPONT MARIE contribution mensuelle"). "DUPONT Marie" is not cut: a capitalised word can be
 * a first name.
 */
function cutTransferMotive(tokens: string[]): string[] {
  const hasLower = (t: string) => /\p{Ll}/u.test(t)
  let capitals = tokens.length > 0 && !hasLower(tokens[0]!)
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i]!
    if (isReference(t) || /^(?:VIR|VIREMENT|VIRT)$/i.test(t)) return tokens.slice(0, i)
    if (capitals && hasLower(t) && !/\p{Lu}/u.test(t)) return tokens.slice(0, i)
    if (hasLower(t)) capitals = false
  }
  return tokens
}

/** "TORONTO ON", "ST CATHARINES ON": a trailing province and the city before it. */
function cutProvince(tokens: string[]): string[] {
  const n = tokens.length
  if (n < 3 || !PROVINCES.has(tokens[n - 1]!.toUpperCase())) return tokens
  let end = n - 2
  if (end >= 2 && CITY_PREFIXES.has(tokens[end - 1]!.toUpperCase())) end--
  return tokens.slice(0, end)
}

/** A known city ending a card payment, with an arrondissement number: "SNCF INTERNET PARIS 10". */
function cutCity(tokens: string[]): string[] {
  let end = tokens.length
  if (end >= 3 && /^\d{1,2}(?:E|EME|ER)?$/i.test(tokens[end - 1]!)) end--
  const city = tokens[end - 1]?.toUpperCase()
  if (end < 2 || city === undefined || !CITIES.has(city)) return tokens
  if (LINKING_WORDS.has(tokens[end - 2]!.toUpperCase())) return tokens
  return tokens.slice(0, end - 1)
}

/** Reference numbers, mandate ids and leftover numbers: a payee's name is not mostly digits. */
function isReference(token: string): boolean {
  const digits = token.replace(/\D/g, '').length
  const letters = token.replace(/[^\p{L}]/gu, '').length
  if (letters === 0) return digits >= 3 || digits === 0
  if (digits >= 4) return true
  return digits >= 2 && letters + digits >= 6
}

/** Legal forms, civilities and purpose words around the name, never leaving it empty. */
function trimWords(list: string[], kind: MovementKind): string[] {
  const w = [...list]
  const low = (i: number) => w[i]!.toLowerCase()
  const transfer = TRANSFER_KINDS.has(kind)
  let changed = true
  while (changed && w.length > 1) {
    changed = false
    const last = low(w.length - 1)
    // A single letter ending a person's name is an initial ("JEAN D"), not a dangling "d'".
    const dangling = TRAILING_LINKS.has(last) && (!transfer || last === 'et' || last === 'ou')
    if (LEGAL_SUFFIXES.has(last) || (transfer && CIVILITIES.has(last)) || dangling) {
      w.pop()
      changed = true
    } else if (LEGAL_PREFIXES.has(low(0)) || (transfer && CIVILITIES.has(low(0)))) {
      w.shift()
      changed = true
    }
  }
  if (transfer) {
    const kept = w.filter((x) => !PURPOSE_WORDS.has(x.toLowerCase()))
    if (kept.length > 0) return kept
  }
  return w
}

const TRAILING_LINKS: ReadonlySet<string> = new Set(['de', 'du', 'des', 'd', 'l', 'et', 'ou', 'and', 'sur', 'a', 'au', 'aux', 'en', 'of'])

/** Title case for names a bank wrote in capitals, keeping acronyms; mixed case is kept as written. */
function displayName(list: string[]): string {
  return list
    .map((w, i) => {
      if (/\p{Lu}/u.test(w) && /\p{Ll}/u.test(w)) return w
      const lower = w.toLowerCase()
      const capitalised = lower.charAt(0).toUpperCase() + lower.slice(1)
      if (SMALL_WORDS.has(lower)) return i > 0 ? lower : capitalised
      const upper = w === w.toUpperCase() && /\p{L}/u.test(w)
      // EDF, CAF, KFC: short and with at most one vowel. ILE, EAU: words.
      const vowels = lower.replace(/[^aeiouy]/g, '').length
      if (upper && /^\p{L}{2,3}$/u.test(w) && vowels <= 1 && !SHORT_WORDS.has(lower)) return w
      if (upper && /^[b-df-hj-np-tv-xz]{2,5}$/i.test(w)) return w
      return capitalised
    })
    .join(' ')
}
