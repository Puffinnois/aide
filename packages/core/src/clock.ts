import { localIsoDate } from '@aide/shared'

/**
 * The one place the core reads the time. Route handlers, the watcher and the day timer call it
 * at the edge and pass the values down; nothing below reads the clock (tests inject a fixed one).
 */
export interface Clock {
  /** The user's local calendar date, YYYY-MM-DD. */
  today(): string
  /** The current instant as a UTC ISO timestamp. */
  now(): string
}

export const systemClock: Clock = {
  today: () => localIsoDate(new Date()),
  now: () => new Date().toISOString(),
}
