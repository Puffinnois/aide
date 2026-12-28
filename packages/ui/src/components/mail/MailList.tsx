import { useRef, type KeyboardEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { EmailSummary } from '@aide/shared'
import { useNow } from '../../lib/clock'
import type { EmailListData } from '../../lib/mailData'
import { moreText, rowDetail, rowId, rowTime, senderName, subjectOf } from '../../lib/mailModel'
import { Avatar } from '../bits'
import { Button } from '../ui/Button'
import { Skeleton, SkeletonGroup } from '../ui/Skeleton'

const ROW = '.mail-row'

/**
 * The rows of every group in it are one stop of the Tab key: the arrows, Home and End move among
 * them, and Enter opens one, as a button does.
 */
export function MailRowsKeyboard({ children }: { children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || !(e.target instanceof Element) || !e.target.matches(ROW)) return
    const rows = [...(root.current?.querySelectorAll<HTMLElement>(ROW) ?? [])]
    const at = rows.indexOf(e.target as HTMLElement)
    const to = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : e.key === 'Home' ? 0 : e.key === 'End' ? rows.length - 1 : null
    if (to === null) return
    e.preventDefault()
    rows[to]?.focus()
  }
  return (
    <div ref={root} onKeyDown={onKeyDown}>
      {children}
    </div>
  )
}

export interface RowsProps {
  items: readonly EmailSummary[]
  selected: string | null
  /** The row the Tab key reaches. */
  tabStop: string | null
  onOpen: (email: EmailSummary, byKeyboard: boolean) => void
  onFocusRow: (id: string) => void
  /** Names the list: its group's heading. */
  labelledBy: string
}

/** Emails as rows: who, when, the subject, and what there is to know (design: stage-3/Main.dc.html). */
export function MailRows({ items, selected, tabStop, onOpen, onFocusRow, labelledBy }: RowsProps) {
  const { t, i18n } = useTranslation()
  const now = useNow()
  return (
    <ul className="mail-rows" aria-labelledby={labelledBy}>
      {items.map((e) => {
        const name = senderName(t, e.from)
        return (
          <li key={e.id}>
            <button
              type="button"
              id={rowId(e.id)}
              className={['mail-row', selected === e.id && 'selected', e.status === 'handled' && 'handled'].filter(Boolean).join(' ')}
              aria-current={selected === e.id ? 'true' : undefined}
              tabIndex={tabStop === e.id ? 0 : -1}
              onFocus={() => onFocusRow(e.id)}
              // A click that no pointer made came from Enter or Space.
              onClick={(event) => onOpen(e, event.detail === 0)}
            >
              <Avatar name={name} />
              <span className="mail-main">
                <span className="mail-top">
                  <strong>{name}</strong>
                  <time dateTime={e.receivedAt}>{rowTime(t, e.receivedAt, now, i18n.language)}</time>
                </span>
                <span className="mail-subject">{subjectOf(t, e.subject)}</span>
                <span className={e.triage.group === 'filtered' ? 'mail-detail reason' : 'mail-detail'}>{rowDetail(t, e)}</span>
              </span>
            </button>
          </li>
        )
      })}
    </ul>
  )
}

/** "Show 11 more". */
export function ShowMore({ list }: { list: EmailListData }) {
  const { t, i18n } = useTranslation()
  const text = moreText(t, list.total, list.items?.length ?? 0, i18n.language)
  if (text === null || list.items === undefined) return null
  return (
    <div className="mail-more">
      <Button variant="ghost" size="small" onPress={list.loadMore} isDisabled={list.loadingMore}>
        {text}
      </Button>
    </div>
  )
}

/** The shape of rows that are loading. */
export function MailRowShapes({ count, label }: { count: number; label: string }) {
  return (
    <SkeletonGroup label={label}>
      {Array.from({ length: count }, (_, i) => (
        <div className="mail-row-shape" key={i}>
          <span className="avatar shape" aria-hidden />
          <span className="mail-main">
            <Skeleton width={`${[35, 45, 30][i % 3]}%`} />
            <Skeleton width={`${[80, 65, 70][i % 3]}%`} />
          </span>
        </div>
      ))}
    </SkeletonGroup>
  )
}
