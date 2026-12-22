// What the API reads of the mail side: the overview, the lists and one email, put together from
// the stores and, for a statement that was imported, from its run in the import history.
import {
  addDays,
  MAIL_OVERVIEW_LATEST,
  type EmailDetail,
  type EmailPage,
  type EmailQuery,
  type EmailSummary,
  type ImportHistoryItem,
  type ImportRun,
  type MailOverview,
} from '@aide/shared'
import type { Clock } from '../clock.js'
import type { MoneyService } from '../money/service.js'
import type { EmailPosition, MailStores } from './stores/index.js'

/** The period of "Filtered out, last 30 days" and of the figures beside the switches. */
const FILTERED_DAYS = 30
const PAGE = 50

const cursorOf = ({ receivedAt, id }: EmailPosition): string => `${receivedAt}_${id}`

/** EmailCursorSchema has checked the shape. */
function positionOf(cursor: string): EmailPosition {
  const [receivedAt = '', id = ''] = cursor.split('_')
  return { receivedAt, id }
}

export class MailQueries {
  constructor(
    private readonly stores: MailStores,
    private readonly money: Pick<MoneyService, 'stores' | 'queries'>,
    private readonly clock: Clock,
  ) {}

  overview(): MailOverview {
    const { emails, mailboxes: store } = this.stores
    // From the start of a day, so that it is the same period until tomorrow.
    const filteredSince = `${addDays(this.clock.now().slice(0, 10), -FILTERED_DAYS)}T00:00:00.000Z`
    const mailboxes = store.list()
    const received = mailboxes.flatMap((m) => m.lastEmailAt ?? []).sort()
    return {
      dataMode: mailboxes.length > 0 ? 'live' : 'sample',
      mailboxes: { total: mailboxes.length, upToDate: mailboxes.filter((m) => m.status.state === 'up-to-date').length },
      needAttention: mailboxes.filter((m) => m.status.state === 'sign-in-needed' || m.status.state === 'cannot-connect'),
      lastEmailAt: received.at(-1) ?? null,
      ...emails.counts(filteredSince),
      latestImportant: this.withCounts(emails.list({ group: 'important', status: 'open' }, { limit: MAIL_OVERVIEW_LATEST })),
      filteredDays: FILTERED_DAYS,
      filteredSince,
    }
  }

  emails({ limit = PAGE, cursor, group, mailboxId, status, since }: EmailQuery): EmailPage {
    const { emails } = this.stores
    const filter = {
      ...(group !== undefined && { group }),
      ...(mailboxId !== undefined && { mailboxId }),
      ...(status !== undefined && { status }),
      ...(since !== undefined && { since }),
    }
    // One more than asked says whether there is another page.
    const found = emails.list(filter, { limit: limit + 1, after: cursor === undefined ? undefined : positionOf(cursor) })
    const items = found.slice(0, limit)
    const last = items.at(-1)
    return { items: this.withCounts(items), total: emails.count(filter), limit, nextCursor: found.length > limit && last !== undefined ? cursorOf(last) : null }
  }

  /** One email, still there when it left the inbox. */
  email(id: string): EmailDetail | undefined {
    const email = this.stores.emails.get(id)
    if (email === undefined) return undefined
    const imports = email.attachments.flatMap(({ index, statement }) => {
      const run = this.runOf(statement?.importRunId ?? null)
      return run === undefined ? [] : [{ index, run, ...this.money.queries.datesOfRun(run.id) }]
    })
    return { email: this.withCounts([email])[0] ?? email, contacts: this.stores.contacts.forAddress(email.from.address), imports }
  }

  summary(id: string): EmailSummary | undefined {
    const email = this.stores.emails.summary(id)
    return email && this.withCounts([email])[0]
  }

  /** Import runs with the email each came from. */
  withEmails(runs: readonly ImportRun[]): ImportHistoryItem[] {
    const sources = new Map(this.stores.emails.sourcesOf(runs.map((r) => r.id)).map((s) => [s.importRunId, { id: s.emailId, from: s.from }]))
    return runs.map((run) => ({ ...run, email: sources.get(run.id) ?? null }))
  }

  private runOf(id: string | null): ImportRun | undefined {
    return id === null ? undefined : this.money.stores.importRuns.get(id)
  }

  /** "Statement imported: 38 transactions": the figure of each imported statement. */
  private withCounts<E extends EmailSummary>(emails: readonly E[]): E[] {
    return emails.map((email) => ({
      ...email,
      attachments: email.attachments.map((a) => {
        const run = a.statement?.state === 'imported' ? this.runOf(a.statement.importRunId) : undefined
        return a.statement === null || run === undefined ? a : { ...a, statement: { ...a.statement, newCount: run.newCount } }
      }),
    }))
  }
}
