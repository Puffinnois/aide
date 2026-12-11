// Integer arithmetic for amounts in minor units: no floating-point result ever reaches an amount.
// Products go through BigInt so that a large total times a day count cannot lose precision.
import { currencyExponent } from '@aide/shared'

/** round(a * b / d), half away from zero. `d` must be positive. */
export function mulDivRound(a: number, b: number, d: number): number {
  const n = BigInt(a) * BigInt(b)
  const den = BigInt(d)
  const negative = n < 0n
  const abs = negative ? -n : n
  const q = (2n * abs + den) / (2n * den)
  return Number(negative ? -q : q)
}

/** round(n / d), half away from zero. */
export const divRound = (n: number, d: number): number => mulDivRound(n, 1, d)

const ascending = (a: number, b: number): number => a - b

/** Median of integers, the two middle values averaged and rounded half away from zero. */
export function median(values: readonly number[]): number {
  if (values.length === 0) return 0
  const s = [...values].sort(ascending)
  const m = s.length >> 1
  return s.length % 2 === 1 ? (s[m] as number) : divRound((s[m - 1] as number) + (s[m] as number), 2)
}

/** Nearest-rank percentile of integers already sorted ascending; 0 for none. */
export function percentileSorted(sorted: readonly number[], percent: number): number {
  if (sorted.length === 0) return 0
  const rank = Math.max(1, Math.floor((percent * sorted.length + 99) / 100))
  return sorted[Math.min(rank, sorted.length) - 1] as number
}

export function percentile(values: readonly number[], percent: number): number {
  return percentileSorted([...values].sort(ascending), percent)
}

/** `major` major units of the currency in minor units, times a fraction: (1, 2) is half a unit. */
export function majorUnits(currency: string, major: number, fraction: readonly [number, number] = [1, 1]): number {
  return Math.max(1, mulDivRound(major * fraction[0], 10 ** currencyExponent(currency), fraction[1]))
}
