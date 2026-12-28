import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, SlidersHorizontal, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Tab, TabList, TabPanel, Tabs } from 'react-aria-components'
import type { EmailSummary, MailboxSummary } from '@aide/shared'
import '../styles/money.css'
import '../styles/mail.css'
import { useNow } from '../lib/clock'
import { useCore } from '../lib/coreContext'
import { useEmailDetail, useEmailList, useImportance, useMailActions, useMailboxList, useMailSummary, type EmailListData } from '../lib/mailData'
import { formatCount, progressPercent } from '../lib/mailboxModel'
import { useMailMode } from '../lib/mailMode'
import { filteredLede, inboxLede, mailboxesLine, PAGE, rowId, shorten, subjectOf, withHandled } from '../lib/mailModel'
import { useSyncNow } from '../lib/mailQueries'
import type { Go, Intent } from '../lib/navigation'
import { ONE_COLUMN, useMediaQuery } from '../lib/useMediaQuery'
import { ImportanceCard } from '../components/mail/ImportanceCard'
import { MailRows, MailRowsKeyboard, MailRowShapes, ShowMore } from '../components/mail/MailList'
import { Reader } from '../components/mail/Reader'
import { Button } from '../components/ui/Button'
import { ProgressBar } from '../components/ui/ProgressBar'
import { Skeleton, SkeletonGroup } from '../components/ui/Skeleton'
import { showToast } from '../components/ui/toastStore'

type List = 'to-read' | 'filtered'

/**
 * The Inbox (design: stage-3/Main, Filtered, Empty and Narrow.dc.html): what to read, in two
 * groups, what was filtered out and why, one email, and the importance settings. Real mail once a
 * mailbox exists; before, the empty state, or the sample mailbox under its label.
 */
export function Inbox({ go, intent }: { go: Go; intent: Intent | null }) {
  const { mode } = useMailMode()
  return mode === 'empty' ? <EmptyInbox go={go} /> : <InboxView go={go} intent={intent} />
}

function EmptyInbox({ go }: { go: Go }) {
  const { t } = useTranslation()
  const { exploreSample } = useMailMode()
  return (
    <div className="view inbox-view">
      <header className="page-head">
        <div>
          <h1>{t('inbox.title')}</h1>
          <p className="lede">{t('inbox.empty.lede')}</p>
        </div>
      </header>
      <section className="card mail-empty" aria-labelledby="inbox-empty">
        <h2 id="inbox-empty" className="title-heading">{t('inbox.empty.title')}</h2>
        <p>{t('inbox.empty.body')}</p>
        <div className="mail-empty-actions">
          <Button variant="primary" onPress={() => go('settings', { addMailbox: true })}>
            {t('inbox.empty.add')}
          </Button>
          <Button variant="ghost" onPress={exploreSample}>
            {t('inbox.empty.sample')}
          </Button>
        </div>
      </section>
    </div>
  )
}

/** The element the views scroll in (App.tsx). */
const scroller = () => document.querySelector('.main')

function InboxView({ go, intent }: { go: Go; intent: Intent | null }) {
  const { t, i18n } = useTranslation()
  const now = useNow()
  const { mode, leaveSample } = useMailMode()
  const { client } = useCore()
  const overview = useMailSummary()
  const mailboxes = useMailboxList()
  const actions = useMailActions()
  const sync = useSyncNow()
  const oneColumn = useMediaQuery(ONE_COLUMN)

  const [selected, setSelected] = useState<string | null>(intent?.emailId ?? null)
  // An email opened from elsewhere is in whichever list it is in: known once it is read.
  const [chosen, setChosen] = useState<List | null>(intent?.emailId ? null : 'to-read')
  const [settings, setSettings] = useState(intent?.importance === true)
  const [mailboxId, setMailboxId] = useState(intent?.mailboxId)
  /** Handled since the Inbox was opened: they stay in their place, dimmed. One put back is here until the list has it again. */
  const [handled, setHandled] = useState<EmailSummary[]>([])
  const [focused, setFocused] = useState<string | null>(null)

  const detail = useEmailDetail(selected)
  const email = detail.data?.email
  if (chosen === null && email) setChosen(email.triage.group === 'filtered' ? 'filtered' : 'to-read')
  const list = chosen ?? 'to-read'

  // ---------- the lists ----------
  const mailbox = mailboxes.find((m) => m.id === mailboxId)
  const onlyId = mailboxId !== undefined && mailboxes.some((m) => m.id === mailboxId) ? mailboxId : undefined
  const only = useMemo(() => ({ limit: PAGE, ...(onlyId !== undefined && { mailboxId: onlyId }) }), [onlyId])
  const important = useEmailList(useMemo(() => ({ group: 'important', status: 'open', ...only }), [only]))
  const unsorted = useEmailList(useMemo(() => ({ group: 'unsorted', status: 'open', ...only }), [only]))
  const since = overview?.filteredSince
  const wantsFiltered = list === 'filtered' || mailbox !== undefined
  const filtered = useEmailList(useMemo(() => (since !== undefined && wantsFiltered ? { group: 'filtered', since, ...only } : null), [since, wantsFiltered, only]))
  const counts = mailbox
    ? { important: important.total, unsorted: unsorted.total, filtered: filtered.total }
    : { important: overview?.toRead.important ?? 0, unsorted: overview?.toRead.unsorted ?? 0, filtered: overview?.filtered ?? 0 }

  // The one being read may have moved since it was handled: its own answer is the newer.
  const kept = useMemo(() => handled.map((e) => (e.id === email?.id ? { ...e, triage: email.triage, status: email.status } : e)), [handled, email])
  // One that was put back is the list's again as soon as the list has it.
  const isListed = (id: string) => [important, unsorted].some((l) => l.items?.some((e) => e.id === id))
  if (handled.some((e) => e.status === 'open' && isListed(e.id))) setHandled(handled.filter((e) => e.status !== 'open' || !isListed(e.id)))
  const importantRows = useMemo(() => important.items && withHandled(important.items, kept, 'important'), [important.items, kept])
  const unsortedRows = useMemo(() => unsorted.items && withHandled(unsorted.items, kept, 'unsorted'), [unsorted.items, kept])
  const rows = list === 'filtered' ? (filtered.items ?? []) : [...(importantRows ?? []), ...(unsortedRows ?? [])]
  const tabStop = [focused, selected].find((id) => id !== null && rows.some((e) => e.id === id)) ?? rows[0]?.id ?? null

  // ---------- moving between the list and the reader ----------
  const focusRef = useRef<string | null>(intent?.emailId ?? null)
  const scrolled = useRef(0)
  /** The row to go back to, once the list is on screen again. */
  const backTo = useRef<string | null>(null)
  const aside = useRef<HTMLDivElement>(null)

  const open = (e: EmailSummary, byKeyboard: boolean) => {
    if (oneColumn) scrolled.current = scroller()?.scrollTop ?? 0
    if (byKeyboard || oneColumn) focusRef.current = e.id
    setSelected(e.id)
  }
  const close = useCallback(() => {
    backTo.current = selected
    setSelected(null)
  }, [selected])
  const screen = !oneColumn ? 'both' : settings ? 'settings' : selected !== null ? 'reader' : 'list'
  useLayoutEffect(() => {
    if (screen === 'reader' || screen === 'settings') scroller()?.scrollTo({ top: 0 })
    if (screen !== 'list' || backTo.current === null) return
    scroller()?.scrollTo({ top: scrolled.current })
    document.getElementById(rowId(backTo.current))?.focus({ preventScroll: true })
    backTo.current = null
  }, [screen])
  // Another email starts at its top.
  useEffect(() => {
    aside.current?.scrollTo({ top: 0 })
  }, [selected])

  const markHandled = (e: EmailSummary, isHandled: boolean) => {
    const set = (on: boolean) => {
      const { id, mailboxId: from, from: sender, subject, receivedAt, snippet, attachments, triage } = e
      const kept: EmailSummary = { id, mailboxId: from, from: sender, subject, receivedAt, snippet, attachments, triage, status: on ? 'handled' : 'open' }
      setHandled((all) => [...all.filter((x) => x.id !== id), kept])
      actions.setHandled(id, on)
    }
    set(isHandled)
    if (isHandled) showToast({ message: t('inbox.reader.handledToast', { subject: shorten(subjectOf(t, e.subject)) }), undo: () => set(false) })
  }

  const listProps = { selected, tabStop, onOpen: open, onFocusRow: setFocused }
  const reading = mailboxes.filter((m) => m.status.state === 'syncing' && m.status.lastSyncedAt === null && (mailbox === undefined || m === mailbox))
  const id = useId()

  return (
    <div className="view inbox-view">
      {(screen === 'both' || screen === 'list') && (
        <header className="page-head">
          <div>
            <h1 className="title-with-pill">
              {t('inbox.title')}
              {mode === 'sample' && <span className="pill sample-pill">{t('inbox.sample.pill')}</span>}
            </h1>
            {overview ? (
              <>
                <p className="lede">{list === 'filtered' ? filteredLede(t, overview) : inboxLede(t, overview)}</p>
                <p className="caption inbox-line">
                  {mode === 'sample' ? t('inbox.sample.note') : mailboxes.length > 0 ? mailboxesLine(t, mailboxes, overview.lastEmailAt, now, i18n.language) : null}
                </p>
              </>
            ) : (
              <SkeletonGroup label={t('ui.loading')}>
                <span className="inbox-lede-shape">
                  <Skeleton />
                  <Skeleton width="60%" />
                </span>
              </SkeletonGroup>
            )}
          </div>
          <div className="inbox-head-actions">
            {mode === 'live' && (
              <Button isDisabled={sync.isPending} onPress={() => sync.mutate(null, { onSuccess: () => showToast({ message: t('inbox.syncToast') }) })}>
                {t('inbox.sync')}
              </Button>
            )}
            {mode === 'sample' && client && (
              <>
                <Button variant="primary" onPress={() => go('settings', { addMailbox: true })}>
                  {t('inbox.empty.add')}
                </Button>
                <Button variant="ghost" onPress={leaveSample}>
                  {t('inbox.sample.leave')}
                </Button>
              </>
            )}
            <Button aria-pressed={settings} className={settings ? 'is-on' : undefined} onPress={() => setSettings((v) => !v)}>
              <SlidersHorizontal size={15} aria-hidden /> {t('inbox.importanceButton')}
            </Button>
          </div>
        </header>
      )}
      {screen !== 'both' && screen !== 'list' && <h1 className="visually-hidden">{t('inbox.title')}</h1>}

      <div className={screen === 'both' ? 'inbox-grid panes' : 'inbox-grid'}>
        {(screen === 'both' || screen === 'list') && (
          <section className="card flush mail-list" aria-label={t('inbox.emails')}>
            <Tabs selectedKey={list} onSelectionChange={(key) => setChosen(key === 'filtered' ? 'filtered' : 'to-read')}>
              <TabList className="mail-tabs" aria-label={t('inbox.lists')}>
                <ListTab id="to-read" label={t('inbox.toRead')} count={overview && counts.important + counts.unsorted} />
                <ListTab id="filtered" label={t('inbox.filteredOut')} count={overview && counts.filtered} />
              </TabList>
              {mailbox && (
                <div className="mail-only">
                  <span>{t('inbox.onlyMailbox', { address: mailbox.address })}</span>
                  <Button variant="ghost" size="small" onPress={() => setMailboxId(undefined)}>
                    <X size={14} aria-hidden /> {t('inbox.everyMailbox')}
                  </Button>
                </div>
              )}
              <TabPanel id="to-read" className="mail-panel-list">
                {reading.map((m) => (
                  <FirstSync key={m.id} mailbox={m} />
                ))}
                {important.failed || unsorted.failed ? (
                  <p className="muted-line mail-note">{t('money.unavailable')}</p>
                ) : !importantRows || !unsortedRows ? (
                  <MailRowShapes count={5} label={t('ui.loading')} />
                ) : (
                  <MailRowsKeyboard>
                    {importantRows.length > 0 ? (
                      <Group id={`${id}-important`} title={t('inbox.important')} count={counts.important} list={important}>
                        <MailRows {...listProps} items={importantRows} labelledBy={`${id}-important`} />
                      </Group>
                    ) : (
                      reading.length === 0 && <NothingImportant unsorted={counts.unsorted} />
                    )}
                    {unsortedRows.length > 0 && (
                      <Group id={`${id}-unsorted`} title={t('inbox.unsorted')} count={counts.unsorted} note={t('inbox.unsortedNote')} list={unsorted}>
                        <MailRows {...listProps} items={unsortedRows} labelledBy={`${id}-unsorted`} />
                      </Group>
                    )}
                    {reading.length > 0 && <MailRowShapes count={rows.length === 0 ? 4 : 1} label={t('ui.loading')} />}
                  </MailRowsKeyboard>
                )}
              </TabPanel>
              <TabPanel id="filtered" className="mail-panel-list">
                {filtered.failed ? (
                  <p className="muted-line mail-note">{t('money.unavailable')}</p>
                ) : !filtered.items ? (
                  <MailRowShapes count={5} label={t('ui.loading')} />
                ) : filtered.items.length === 0 ? (
                  <div className="mail-none">
                    <h2>{t('inbox.noFiltered.title')}</h2>
                    <p>{t('inbox.noFiltered.body')}</p>
                  </div>
                ) : (
                  <MailRowsKeyboard>
                    <h2 className="visually-hidden" id={`${id}-filtered`}>{t('inbox.filteredOut')}</h2>
                    <MailRows {...listProps} items={filtered.items} labelledBy={`${id}-filtered`} />
                    <ShowMore list={filtered} />
                  </MailRowsKeyboard>
                )}
              </TabPanel>
            </Tabs>
          </section>
        )}

        {screen !== 'list' && (
          <div
            className="inbox-aside"
            ref={aside}
            onKeyDown={(e) => {
              // Back to the row. A menu or a dialog opened from here takes its own Escape first.
              if (e.key !== 'Escape' || e.defaultPrevented || selected === null || !(e.target instanceof Element) || e.target.closest('.reader') === null) return
              if (screen === 'reader') close()
              else document.getElementById(rowId(selected))?.focus()
            }}
          >
            {screen !== 'both' && (
              <Button variant="ghost" className="back-link" onPress={screen === 'settings' ? () => setSettings(false) : close}>
                <ArrowLeft size={15} aria-hidden /> {t(screen === 'settings' && selected !== null ? 'inbox.reader.label' : 'inbox.reader.back')}
              </Button>
            )}
            {screen !== 'settings' &&
              (selected === null ? (
                // The settings take the place of "Select an email".
                !settings && (
                  <section className="card reader-none">
                    <p>{t('inbox.reader.select')}</p>
                  </section>
                )
              ) : detail.data ? (
                <Reader
                  key={detail.data.email.id}
                  detail={detail.data}
                  go={go}
                  focusRef={focusRef}
                  onHandled={(on) => detail.data && markHandled(detail.data.email, on)}
                  onSettings={() => setSettings(true)}
                />
              ) : (
                <section className="card reader">
                  {detail.failed ? (
                    <p className="muted-line">{t('inbox.reader.failed')}</p>
                  ) : (
                    <SkeletonGroup label={t('ui.loading')}>
                      <Skeleton width="50%" />
                      <Skeleton width="35%" />
                      <Skeleton shape="block" />
                    </SkeletonGroup>
                  )}
                </section>
              ))}
            {settings && <ImportanceCard overview={overview} onClose={() => setSettings(false)} />}
          </div>
        )}
      </div>
    </div>
  )
}

function ListTab({ id, label, count }: { id: List; label: string; count: number | undefined }) {
  const { i18n } = useTranslation()
  return (
    <Tab id={id} className="mail-tab">
      {label} {count !== undefined && <span>{formatCount(count, i18n.language)}</span>}
    </Tab>
  )
}

function Group({ id, title, count, note, list, children }: { id: string; title: string; count: number; note?: string; list: EmailListData; children: ReactNode }) {
  const { t, i18n } = useTranslation()
  return (
    <section aria-labelledby={id}>
      <h2 className="mail-group" id={id}>
        {t('inbox.groupCount', { group: title, n: formatCount(count, i18n.language) })}
      </h2>
      {note && <p className="mail-note">{note}</p>}
      {children}
      <ShowMore list={list} />
    </section>
  )
}

function NothingImportant({ unsorted }: { unsorted: number }) {
  const { t } = useTranslation()
  const { rules } = useImportance()
  return (
    <div className="mail-none">
      <h2>{t('inbox.noImportant.title')}</h2>
      <p>{unsorted > 0 ? t('inbox.noImportant.unsorted', { count: unsorted }) : t('inbox.noImportant.none')}</p>
      {unsorted > 0 && rules?.length === 0 && <p className="caption">{t('inbox.noImportant.hint')}</p>}
    </div>
  )
}

/** The first read of a mailbox, over the emails that are already there (design: stage-3/Empty.dc.html). */
function FirstSync({ mailbox: m }: { mailbox: MailboxSummary }) {
  const { t, i18n } = useTranslation()
  const percent = progressPercent(m.status)
  const progress = m.status.state === 'syncing' ? m.status.progress : null
  return (
    <div className="mail-first-sync">
      <h2>{t('inbox.firstSync.title', { days: m.backfillDays, address: m.address })}</h2>
      {percent === null || progress === null ? (
        <p>{t('inbox.firstSync.counting')}</p>
      ) : (
        <>
          <ProgressBar label={t('mailboxes.firstSync', { address: m.address })} percent={percent} />
          <p>{t('inbox.firstSync.progress', { done: formatCount(progress.done, i18n.language), total: formatCount(progress.total, i18n.language) })}</p>
        </>
      )}
    </div>
  )
}
