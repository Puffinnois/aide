// Exchange rates (spec §7.8): the European Central Bank's daily reference rates, and converting
// amounts with them. Both the core (combined totals) and the interface (a preview of a balance
// being typed in) convert with the same function, so they always agree.
//
// A rate is a decimal string as the ECB writes it ("1.4565": units of that currency for one
// euro). Conversion never uses floating point: the amount and the two rates become BigInt
// integers, the cross rate goes through the euro, and the result is divided once at the end,
// rounded half away from zero (1.5 cents becomes 2, -1.5 becomes -2), as the analysis rounds.
import { z } from 'zod'
import { IsoDateSchema } from './dates.js'
import { CurrencySchema, currencyExponent } from './money.js'

export const RateSourceSchema = z.enum(['ecb'])
export type RateSource = z.infer<typeof RateSourceSchema>

/** A positive decimal: up to 6 digits before the point and 10 after. */
export const RateSchema = z
  .string()
  .regex(/^\d{1,6}(?:\.\d{1,10})?$/, 'Expected a decimal rate')
  .refine((r) => /[1-9]/.test(r), 'A rate must be more than zero')

export const ExchangeRatesSchema = z.object({
  source: RateSourceSchema,
  /** The day the rates were set (the ECB's reference date), not the day they were fetched. */
  date: IsoDateSchema,
  /** Every rate is units of its currency for one unit of `base`. */
  base: z.literal('EUR'),
  /** The base itself is not listed: its rate is 1. */
  rates: z.record(CurrencySchema, RateSchema),
})
export type ExchangeRates = z.infer<typeof ExchangeRatesSchema>

interface Decimal {
  digits: bigint
  scale: bigint
}

function decimal(rate: string): Decimal | undefined {
  if (!RateSchema.safeParse(rate).success) return undefined
  const [whole = '', fraction = ''] = rate.split('.')
  return { digits: BigInt(whole + fraction), scale: 10n ** BigInt(fraction.length) }
}

function rateOf(rates: ExchangeRates, currency: string): Decimal | undefined {
  if (currency === rates.base) return { digits: 1n, scale: 1n }
  const rate = rates.rates[currency]
  return rate === undefined ? undefined : decimal(rate)
}

/** round(n / d) half away from zero; d > 0. */
function divRound(n: bigint, d: bigint): bigint {
  const negative = n < 0n
  const abs = negative ? -n : n
  const q = (2n * abs + d) / (2n * d)
  return negative ? -q : q
}

/** Whether these rates can convert between the two currencies. */
export function canConvert(from: string, to: string, rates: ExchangeRates | null): boolean {
  return from === to || (rates !== null && rateOf(rates, from) !== undefined && rateOf(rates, to) !== undefined)
}

/**
 * An amount in minor units of `from`, in minor units of `to`; undefined when a rate is missing
 * or the result is beyond what an integer holds exactly. Same currency: the amount unchanged.
 *
 *   to = amount / 10^exp(from) / rate(from) * rate(to) * 10^exp(to)
 *
 * computed as one fraction of integers and rounded once.
 */
export function convertMinor(amountMinor: number, from: string, to: string, rates: ExchangeRates | null): number | undefined {
  if (from === to) return amountMinor
  if (rates === null || !Number.isSafeInteger(amountMinor)) return undefined
  const f = rateOf(rates, from)
  const t = rateOf(rates, to)
  if (f === undefined || t === undefined) return undefined
  const numerator = BigInt(amountMinor) * f.scale * t.digits * 10n ** BigInt(currencyExponent(to))
  const denominator = f.digits * t.scale * 10n ** BigInt(currencyExponent(from))
  const result = divRound(numerator, denominator)
  if (result > BigInt(Number.MAX_SAFE_INTEGER) || result < BigInt(Number.MIN_SAFE_INTEGER)) return undefined
  return Number(result)
}

/** The rates for these currencies only (the base is never listed): what a response carries. */
export function ratesFor(rates: ExchangeRates, currencies: Iterable<string>): ExchangeRates {
  const out: Record<string, string> = {}
  for (const c of [...new Set(currencies)].sort()) {
    const rate = rates.rates[c]
    if (c !== rates.base && rate !== undefined) out[c] = rate
  }
  return { ...rates, rates: out }
}
