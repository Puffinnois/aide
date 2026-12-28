// The sync of the mailboxes (spec §8.2). `MailSync` is all the rest of the core uses.
export { MailSync, type MailSyncOptions } from './service.js'
export { SYNC_TUNING, type MailSyncTuning } from './retry.js'
export { systemTimers, type Timers } from './timers.js'
export type { ConnectToMailbox, LentConnection } from './worker.js'
