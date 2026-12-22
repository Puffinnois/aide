// What to do after a failure: which state it leads to, and when to try again.
import type { MailboxErrorCode } from '@aide/shared'

/** Sizes and delays (milliseconds) of the sync. Tests shorten the batch; nothing else sets them. */
export interface MailSyncTuning {
  /** Messages fetched, then stored in one transaction. */
  batchSize: number
  /** The longest time without asking the server for new and removed mail, whatever IDLE said. */
  pollMs: number
  /** IDLE is sent again after this: servers may drop a session at 30 minutes, routers much sooner. */
  idleMs: number
  /** The first retry; each failure in a row doubles it. */
  backoffMs: number
  backoffMaxMs: number
  /** A session that got up to date and lasted this long starts the backoff over. */
  steadyMs: number
  /** Retry of a refusal that something outside Aide has to lift, and that sends no refused password. */
  blockedMs: number
}

export const SYNC_TUNING: MailSyncTuning = {
  batchSize: 50,
  pollMs: 15 * 60_000,
  idleMs: 9 * 60_000,
  backoffMs: 10_000,
  backoffMaxMs: 15 * 60_000,
  steadyMs: 5 * 60_000,
  blockedMs: 6 * 60 * 60_000,
}

export interface RetryPlan {
  state: 'cannot-connect' | 'sign-in-needed'
  /** Null: never by itself. */
  delayMs: number | null
}

/**
 * Whether only the user can end this: the credential was refused. Aide never sends it again by
 * itself, not even after a restart, since repeated refusals get an account locked.
 */
export const isRefusedCredential = (code: MailboxErrorCode): boolean =>
  code === 'wrong-password' || code === 'app-password-required' || code === 'sign-in-expired'

/** `failures`: in a row, this one included. `random` gives a number from 0 to 1. */
export function planRetry(code: MailboxErrorCode, failures: number, random: () => number, tuning: MailSyncTuning): RetryPlan {
  if (isRefusedCredential(code)) return { state: 'sign-in-needed', delayMs: null }
  switch (code) {
    // The user has to switch it on at the provider; the password was not the problem.
    case 'imap-disabled':
      return { state: 'sign-in-needed', delayMs: tuning.blockedMs }
    // The server's own fault, found before anything was sent to it: a new sign-in would not help.
    case 'certificate-refused':
    case 'no-encryption':
      return { state: 'cannot-connect', delayMs: tuning.blockedMs }
    default: {
      const nominal = Math.min(tuning.backoffMaxMs, tuning.backoffMs * 2 ** Math.min(failures - 1, 30))
      // Up to a quarter sooner, so that mailboxes on one server do not all come back together.
      return { state: 'cannot-connect', delayMs: Math.round(nominal * (1 - random() / 4)) }
    }
  }
}
