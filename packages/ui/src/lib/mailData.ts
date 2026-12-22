// The Inbox's and Today's data, from one place whatever the mail mode (./mailMode): the core's
// answers, or the sample mailbox (./sampleMail) in the same shapes. Components read these hooks
// and never ask which mode they are in, except to show the "Sample data" label. As ./moneyData.
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { Contact, ContactPut, EmailCorrection, EmailDetail, EmailSummary, ImportanceSettings, MailboxSummary, MailOverview } from '@aide/shared'
import { showToast } from '../components/ui/toastStore'
import type { EmailParams } from './core'
import { useMailMode } from './mailMode'
import { ruleFields, shorten, subjectOf, type RuleChoice } from './mailModel'
import {
  emailsOf,
  useContacts,
  useCorrectEmail,
  useDeleteContact,
  useEmail,
  useEmails,
  useImportanceSettings,
  useMailboxes,
  useMailOverview,
  usePatchImportance,
  usePutContact,
  useSetEmailHandled,
} from './mailQueries'
import {
  correctSample,
  patchSampleSwitches,
  putSampleContact,
  removeSampleContact,
  sampleDetail,
  sampleEmails,
  sampleOverview,
  sampleRules,
  setSampleHandled,
} from './sampleMail'

/** The header's counts, the badge and Today's mail. Undefined while loading, and with no mailbox. */
export function useMailSummary(): MailOverview | undefined {
  const { mode, sample } = useMailMode()
  const live = useMailOverview().data
  const fromSample = useMemo(() => (mode === 'sample' ? sampleOverview(sample) : undefined), [mode, sample])
  return mode === 'live' ? live : fromSample
}

const NO_MAILBOX: readonly MailboxSummary[] = []

export function useMailboxList(): readonly MailboxSummary[] {
  const { mode } = useMailMode()
  const { data } = useMailboxes()
  return (mode === 'live' ? data?.items : undefined) ?? NO_MAILBOX
}

export interface EmailListData {
  items: EmailSummary[] | undefined
  total: number
  /** The request failed, and there is nothing to show. */
  failed: boolean
  loadMore: () => void
  loadingMore: boolean
}

/** One of the lists. Null: not wanted yet. */
export function useEmailList(params: EmailParams | null): EmailListData {
  const { mode, sample } = useMailMode()
  const live = useEmails(params ?? {}, { enabled: mode === 'live' && params !== null })
  const { fetchNextPage } = live
  const loadMore = useCallback(() => void fetchNextPage(), [fetchNextPage])
  return useMemo(() => {
    if (mode === 'sample') {
      const items = params === null ? [] : sampleEmails(sample, params)
      return { items, total: items.length, failed: false, loadMore, loadingMore: false }
    }
    return {
      items: live.data && emailsOf(live.data),
      // The newest page's word: mail came since the first ones were read.
      total: live.data?.pages.at(-1)?.total ?? 0,
      failed: live.isError && live.data === undefined,
      loadMore,
      loadingMore: live.isFetchingNextPage,
    }
  }, [mode, params, sample, live.data, live.isError, live.isFetchingNextPage, loadMore])
}

export function useEmailDetail(id: string | null): { data: EmailDetail | undefined; failed: boolean } {
  const { mode, sample } = useMailMode()
  const live = useEmail(mode === 'live' ? id : null)
  return useMemo(
    () => (mode === 'sample' ? { data: id === null ? undefined : sampleDetail(sample, id), failed: false } : { data: live.data, failed: live.isError && live.data === undefined }),
    [mode, sample, id, live.data, live.isError],
  )
}

/** The senders with a rule, and the category switches. */
export function useImportance(): { rules: readonly Contact[] | undefined; show: ImportanceSettings['show'] | undefined } {
  const { mode, sample } = useMailMode()
  const rules = useContacts().data?.items
  const show = useImportanceSettings().data?.show
  return useMemo(() => (mode === 'sample' ? { rules: sampleRules(sample), show: sample.show } : { rules, show }), [mode, sample, rules, show])
}

// ---------- actions ----------

type Named = Pick<EmailSummary, 'id' | 'subject'>
/** Puts back what an action changed. */
type Undo = () => void

export interface MailActions {
  setHandled: (id: string, handled: boolean) => void
  correct: (email: Named, action: EmailCorrection['action'], before?: EmailCorrection['action']) => void
  /** Sets or takes back one rule of a sender. `known`: its contact, if it has one. */
  setRule: (rule: { sender: string; label: string; choice: RuleChoice; on: boolean; known: Contact | null; emailId?: string }) => void
  removeRule: (contact: Contact) => void
  setSwitch: (show: Partial<ImportanceSettings['show']>) => void
}

/** What the user can do, on real or sample mail. Each says what it did, with Undo; the switches show it themselves. */
export function useMailActions(): MailActions {
  const { t } = useTranslation()
  const { mode, setSample } = useMailMode()
  const live = mode === 'live'
  const { mutate: handle } = useSetEmailHandled()
  const { mutateAsync: correct } = useCorrectEmail()
  const { mutateAsync: put } = usePutContact()
  const { mutateAsync: drop } = useDeleteContact()
  const { mutate: patch } = usePatchImportance()

  return useMemo<MailActions>(() => {
    const done = (message: string, undo: Undo) => showToast({ message, undo })
    // A refusal is reported once for every action (queryClient.ts).
    const after = (request: Promise<unknown>, then: Undo) => void request.then(then, () => {})

    const setHandled = (id: string, handled: boolean) => (live ? handle({ id, handled }) : setSample((m) => setSampleHandled(m, id, handled)))
    const sendCorrection = (id: string, action: EmailCorrection['action'], then: Undo = () => {}) => {
      if (live) return after(correct({ id, action }), then)
      setSample((m) => correctSample(m, id, action))
      then()
    }
    const sendRule = (body: ContactPut, then: Undo = () => {}) => {
      if (live) return after(put(body), then)
      setSample((m) => putSampleContact(m, body, new Date().toISOString()))
      then()
    }

    return {
      setHandled,
      correct: (email, action, before = 'reset') => {
        const subject = shorten(subjectOf(t, email.subject))
        const message = t(action === 'show' ? 'inbox.reader.shownToast' : action === 'hide' ? 'inbox.reader.hiddenToast' : 'inbox.reader.resetToast', { subject })
        sendCorrection(email.id, action, () => done(message, () => sendCorrection(email.id, before)))
      },
      setRule: ({ sender, label, choice, on, known, emailId }) => {
        const from = { ...(emailId !== undefined && { emailId }) }
        const field = ruleFields(choice)
        const before = 'role' in field ? { role: known?.role ?? null } : { override: known?.override ?? null }
        const next = on ? field : 'role' in field ? { role: null } : { override: null }
        const message = t(on ? `inbox.importance.toast.${choice}` : 'inbox.importance.toast.cleared', { sender: shorten(label) })
        sendRule({ sender, ...next, ...from }, () => done(message, () => sendRule({ sender, ...before })))
      },
      removeRule: (contact) => {
        const { value: sender, name, override, role } = contact
        const then = () => done(t('inbox.importance.toast.cleared', { sender: name ?? sender }), () => sendRule({ sender, override, role, name }))
        if (live) return after(drop(contact.id), then)
        setSample((m) => removeSampleContact(m, contact.id))
        then()
      },
      setSwitch: (show) => (live ? patch({ show }) : setSample((m) => patchSampleSwitches(m, show))),
    }
  }, [t, live, setSample, handle, correct, put, drop, patch])
}
