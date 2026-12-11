// The interface's one reading of the clock (stage 1 rule 4: no function reads the clock on its
// own). A small external store checks the time once a minute and hands components the local day
// and hour, so rendering never calls Date and every view agrees on what "today" is.
import { useSyncExternalStore } from 'react'
import { iso } from './dates'

export interface ClockReading {
  /** The local date, YYYY-MM-DD. */
  today: string
  /** The local hour, 0–23, for the greeting. */
  hour: number
}

export function readClock(now: Date): ClockReading {
  return { today: iso(now), hour: now.getHours() }
}

const TICK = 60_000

let current: ClockReading = readClock(new Date())
const listeners = new Set<() => void>()
let timer: ReturnType<typeof setInterval> | undefined

function tick() {
  const next = readClock(new Date())
  if (next.today === current.today && next.hour === current.hour) return
  current = next
  for (const l of listeners) l()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  if (timer === undefined) timer = setInterval(tick, TICK)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0 && timer !== undefined) {
      clearInterval(timer)
      timer = undefined
    }
  }
}

const get = () => current

/** The local day and hour, updated within a minute of either changing. */
export function useClock(): ClockReading {
  return useSyncExternalStore(subscribe, get, get)
}

/** The local date, YYYY-MM-DD. On live data the core's date (MoneySource.today) is the one to use. */
export function useToday(): string {
  return useClock().today
}
