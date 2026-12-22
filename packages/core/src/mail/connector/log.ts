// imapflow logs whole commands and answers. Of all that, this keeps how often each command was
// sent: no argument, no literal, no text of the server, no error object.
import type { ImapFlowOptions } from 'imapflow'

type Logger = Exclude<ImapFlowOptions['logger'], false | undefined>

/**
 * Every command the connector may send, all of them reading. The tests check what the scripted
 * server received against this list. LIST and LSUB are imapflow's, before it opens a mailbox.
 */
export const READ_COMMANDS: ReadonlySet<string> = new Set([
  'CAPABILITY', 'STARTTLS', 'ID', 'LOGIN', 'AUTHENTICATE', 'NAMESPACE', 'LIST', 'LSUB',
  'EXAMINE', 'UID SEARCH', 'UID FETCH', 'IDLE', 'NOOP', 'LOGOUT',
])

export class CommandLog {
  private readonly counts = new Map<string, number>()

  readonly logger: Logger = {
    debug: (entry: { src?: unknown; msg?: unknown }) => {
      if (entry.src !== 'c' || typeof entry.msg !== 'string') return
      const sent = /^[0-9A-F]+ ((?:UID )?[A-Z]+)(?: |$)/.exec(entry.msg)?.[1]
      if (sent !== undefined && READ_COMMANDS.has(sent)) this.counts.set(sent, (this.counts.get(sent) ?? 0) + 1)
    },
    // Present and silent: imapflow writes an error to the console when its logger has no method for one.
    info: () => {},
    warn: () => {},
    error: () => {},
    fatal: () => {},
  }

  /** "EXAMINE 1, UID FETCH 12". */
  toString(): string {
    return [...this.counts].map(([name, n]) => `${name} ${n}`).join(', ')
  }
}
