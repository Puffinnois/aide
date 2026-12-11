// Small helpers shared by the money stores.

/** Omit that distributes over a union, so each alert kind keeps its own fields. */
export type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/** A JSON column. The table's CHECK guarantees it parses; the record schema checks the shape. */
export function json(text: string | null): unknown {
  return text === null ? null : JSON.parse(text)
}

/** Clamps paging input to something SQLite will take. */
export function page(options: { limit?: number; offset?: number } = {}): { limit: number; offset: number } {
  const limit = Math.max(0, Math.min(Math.trunc(options.limit ?? 1000), 10_000))
  const offset = Math.max(0, Math.trunc(options.offset ?? 0))
  return { limit, offset }
}
