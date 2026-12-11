// The app's one toast queue. Kept apart from the component so any module (a mutation's onSuccess,
// a store action) can show a toast without importing React components.
import { UNSTABLE_ToastQueue as ToastQueue } from 'react-aria-components'

export interface ToastContent {
  /** What just happened, as a sentence: "Monoprix is now Groceries, with its 14 past transactions." */
  message: string
  /** Puts things back. The toast offers an Undo button while it is shown. */
  undo?: () => void
}

/** Long enough to read the sentence and reach Undo from the keyboard (WCAG asks for at least 5 s). */
export const TOAST_TIMEOUT = 8000

export const toastQueue = new ToastQueue<ToastContent>({ maxVisibleToasts: 3 })

export function showToast(content: ToastContent): string {
  return toastQueue.add(content, { timeout: TOAST_TIMEOUT })
}
