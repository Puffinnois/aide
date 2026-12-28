// Fetching the messages of one batch so that no single message can stop the sync: neither one the
// server refuses to give, nor one that ends the connection each time it is asked for.
import type { NewEmail } from '../stores/index.js'
import { MailConnectorError, type MailConnection, type MessageHead } from '../connector/index.js'
import { parseFetched, textParts, type FetchedPart, type ParsedMessage } from '../parse/index.js'

/** Failures of a request for several messages before each is asked for alone. */
const TOGETHER = 2
/** Failures of a request for one message before Aide does without it. */
const ALONE = 3
/** Text held in memory at once, as it travels. */
const TEXT_BYTES = 8 * 1024 * 1024

export type Parts = ReadonlyMap<string, FetchedPart>
const NO_PARTS: Parts = new Map()

/** Remembers, from one connection to the next, which messages went badly. */
export class BatchFetcher {
  private readonly together = new Map<number, number>()
  private readonly alone = new Map<number, number>()

  /** In the order asked. `refused` counts those the server has but does not give. */
  async heads(connection: MailConnection, uids: readonly number[], signal: AbortSignal): Promise<{ heads: MessageHead[]; refused: number }> {
    const { got, refused } = await this.careful(connection, signal, uids, (some) => connection.fetchHeads(some, { signal }))
    const byUid = new Map(got.map((h) => [h.uid, h]))
    // Not in the answer: removed meanwhile, or passed over in silence. Then a new connection may
    // give it, and the cursor must not move past it before a few tries.
    const absent = uids.filter((uid) => !byUid.has(uid) && !refused.includes(uid))
    if (absent.length > 0) {
      const gone = new Set(await connection.findMissing(absent, { signal }))
      const kept = absent.filter((uid) => !gone.has(uid))
      for (const uid of kept) this.alone.set(uid, (this.alone.get(uid) ?? 0) + 1)
      if (kept.length > 0) throw new MailConnectorError('server-error', 'bad-answer')
    }
    return { heads: uids.flatMap((uid) => byUid.get(uid) ?? []), refused: refused.length }
  }

  /** By UID. A message without an entry was refused, or is gone: its headers are all there is. */
  async texts(connection: MailConnection, heads: readonly MessageHead[], signal: AbortSignal): Promise<Map<number, Parts>> {
    const byUid = new Map(heads.map((h) => [h.uid, h]))
    const { got } = await this.careful(connection, signal, [...byUid.keys()], async (uids) => [
      ...(await connection.fetchTexts(uids.flatMap((uid) => byUid.get(uid) ?? []), { signal })),
    ])
    return new Map(got)
  }

  /** These are stored, or given up: nothing more to remember. */
  forget(uids: readonly number[]): void {
    for (const uid of uids) {
      this.together.delete(uid)
      this.alone.delete(uid)
    }
  }

  private async careful<T>(
    connection: MailConnection,
    signal: AbortSignal,
    uids: readonly number[],
    ask: (uids: readonly number[]) => Promise<T[]>,
  ): Promise<{ got: T[]; refused: number[] }> {
    const got: T[] = []
    const refused: number[] = []
    const count = (map: Map<number, number>, uid: number) => map.get(uid) ?? 0
    const isSuspect = (uid: number) => count(this.together, uid) >= TOGETHER || count(this.alone, uid) >= ALONE
    const single = uids.filter(isSuspect)
    const group = uids.filter((uid) => !isSuspect(uid))

    /** Only a refusal of the command itself is about the messages: throttling, say, is not. */
    const isRefusal = (error: unknown): error is MailConnectorError =>
      !signal.aborted && !connection.closed && error instanceof MailConnectorError && error.reason !== 'busy'
    const blame = (map: Map<number, number>, whom: readonly number[], error: unknown, enough: number) => {
      if (signal.aborted || !(error instanceof MailConnectorError) || error.reason === 'busy') return
      // An answer that cannot be read will not be better next time; a lost connection may be chance.
      for (const uid of whom) map.set(uid, error.reason === 'bad-answer' ? enough : count(map, uid) + 1)
    }

    if (group.length > 0) {
      try {
        got.push(...(await ask(group)))
      } catch (error) {
        if (!isRefusal(error)) {
          blame(this.together, group, error, TOGETHER)
          throw error
        }
        single.push(...group)
      }
    }
    let last: MailConnectorError | undefined
    for (const uid of single) {
      if (count(this.alone, uid) >= ALONE) {
        refused.push(uid)
        continue
      }
      try {
        got.push(...(await ask([uid])))
      } catch (error) {
        if (!isRefusal(error)) {
          blame(this.alone, [uid], error, ALONE)
          throw error
        }
        last = error
        refused.push(uid)
      }
    }
    // Everything refused is a server in trouble more than bad messages: tried again a few times first.
    if (last !== undefined && got.length === 0) {
      blame(this.alone, refused, last, ALONE)
      if (refused.some((uid) => count(this.alone, uid) < ALONE)) throw last
    }
    return { got, refused }
  }
}

/** Splits a batch so that the texts of a group fit in memory, whatever the senders wrote. */
export function byTextSize(heads: readonly MessageHead[]): MessageHead[][] {
  const groups: MessageHead[][] = []
  let bytes = Infinity
  for (const head of heads) {
    const size = head.structure === null ? 0 : textParts(head.structure).reduce((sum, p) => sum + p.size, 0)
    if (bytes + size > TEXT_BYTES) {
      groups.push([])
      bytes = 0
    }
    groups.at(-1)?.push(head)
    bytes += size
  }
  return groups
}

/** What a message the parser refuses is stored as: it is in the inbox, and the user can look there. */
const BLANK: Pick<ParsedMessage, 'messageId' | 'from' | 'subject' | 'sentAt' | 'text' | 'textTruncated'> = {
  messageId: null,
  from: { name: null, address: null, domain: null },
  subject: '',
  sentAt: null,
  text: '',
  textTruncated: true,
}

export type ReadEmail = Omit<NewEmail, 'mailboxId' | 'uidValidity' | 'triage'>

/** Never rejects. `problem` is a code of the parser. Without `parts`, the headers alone. */
export async function readEmail(head: MessageHead, parts: Parts | undefined, now: string): Promise<{ email: ReadEmail; problem: string | undefined }> {
  const { uid, header, structure } = head
  const result = await parseFetched({ header, structure, parts: parts ?? NO_PARTS })
  const message = result.ok ? result.message : BLANK
  // Without the server's date, the sender's, unless it claims to come from the future.
  const receivedAt = head.receivedAt ?? (message.sentAt !== null && message.sentAt < now ? message.sentAt : now)
  return { email: { ...message, uid, receivedAt }, problem: result.ok ? undefined : result.error.code }
}

/** The headers alone, to recognise a message already stored. */
export const readHeaders = async (head: MessageHead, now: string): Promise<ReadEmail> =>
  (await readEmail({ ...head, structure: null }, undefined, now)).email
