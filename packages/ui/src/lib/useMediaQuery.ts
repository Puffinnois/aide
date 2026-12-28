import { useSyncExternalStore } from 'react'

/** Whether a media query matches now, updated when it changes (phone width, reduced motion). */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const mq = window.matchMedia(query)
      mq.addEventListener('change', onChange)
      return () => mq.removeEventListener('change', onChange)
    },
    () => window.matchMedia(query).matches,
    () => false,
  )
}

/** The width below which the sidebar becomes a bottom bar and tables become lists (design system: Layout). */
export const NARROW = '(max-width: 760px)'

/** The width below which two columns become one, and the Inbox shows its list and its reader one at a time. */
export const ONE_COLUMN = '(max-width: 1020px)'
