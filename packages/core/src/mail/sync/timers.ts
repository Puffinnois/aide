/** Every wait of the sync goes through this, so a test decides when time passes. */
export interface Timers {
  /** Returns what cancels it. */
  set(ms: number, then: () => void): () => void
}

export const systemTimers: Timers = {
  set: (ms, then) => {
    const timer = setTimeout(then, ms)
    // The server keeps the process alive, not the sync.
    timer.unref()
    return () => clearTimeout(timer)
  },
}
