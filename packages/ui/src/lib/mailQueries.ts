// Query and mutation hooks for the mail API. Unlike the money lists these run whenever a core is
// connected: Settings needs them before the first mailbox exists, and mail has its own data mode
// (MailOverview.dataMode). Core events keep them fresh (./events).
//
// A password is never given to a mutation: the mutation cache keeps the variables of each one for
// minutes. useAddMailbox and useNewMailboxPassword are plain functions for that reason.
import { useCallback } from 'react'
import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData, type QueryClient, type QueryKey } from '@tanstack/react-query'
import type {
  ContactPatch,
  ContactPut,
  EmailCorrection,
  EmailPage,
  EmailStatementImport,
  ImportanceSettings,
  ImportanceSettingsPatch,
  MailboxCreate,
  MailboxList,
  MailboxSummary,
  MailSettingsPatch,
} from '@aide/shared'
import { CoreError, type CoreClient, type EmailParams } from './core'
import { useCore } from './coreContext'
import { mailKeys, moneyKeys } from './queryKeys'

export { mailKeys }

function need(client: CoreClient | null): CoreClient {
  if (!client) throw new CoreError('unreachable', 'No core client')
  return client
}

function useMailClient(): { client: CoreClient | null; enabled: boolean } {
  const { client, connection } = useCore()
  return { client, enabled: client !== null && connection.kind === 'connected' }
}

const area = (name: 'emails' | 'email' | 'contacts'): QueryKey => [...mailKeys.all, name]

// ---------- queries ----------

/** What the Inbox header, its badge and Today show; `dataMode` is `sample` until the first mailbox. */
export function useMailOverview() {
  const { client, enabled } = useMailClient()
  return useQuery({ queryKey: mailKeys.overview(), queryFn: () => need(client).getMail(), enabled })
}

export function useMailboxes() {
  const { client, enabled } = useMailClient()
  return useQuery({ queryKey: mailKeys.mailboxes(), queryFn: () => need(client).listMailboxes(), enabled })
}

/** The providers a mailbox can be added from. They change only with the core. */
export function useMailPresets() {
  const { client, enabled } = useMailClient()
  return useQuery({ queryKey: mailKeys.presets(), queryFn: () => need(client).listMailPresets(), enabled })
}

export function useMailSettings() {
  const { client, enabled } = useMailClient()
  return useQuery({ queryKey: mailKeys.settings(), queryFn: () => need(client).getMailSettings(), enabled })
}

export function useImportanceSettings() {
  const { client, enabled } = useMailClient()
  return useQuery({ queryKey: mailKeys.importance(), queryFn: () => need(client).getImportance(), enabled })
}

/** The pages read so far of one list, as one list. */
export const emailsOf = (data: InfiniteData<EmailPage> | undefined) => data?.pages.flatMap((p) => p.items) ?? []

/**
 * One list of emails, newest first, a page at a time (`fetchNextPage`, `hasNextPage`). The
 * previous list stays on screen while another filter loads.
 */
export function useEmails(params: EmailParams = {}, { enabled: wanted = true }: { enabled?: boolean } = {}) {
  const { client, enabled } = useMailClient()
  return useInfiniteQuery({
    queryKey: mailKeys.emails(params),
    queryFn: ({ pageParam }) => need(client).listEmails({ ...params, ...(pageParam !== null && { cursor: pageParam }) }),
    initialPageParam: null as string | null,
    getNextPageParam: (last: EmailPage) => last.nextCursor,
    enabled: enabled && wanted,
    placeholderData: keepPreviousData,
  })
}

export function useEmail(emailId: string | null) {
  const { client, enabled } = useMailClient()
  return useQuery({ queryKey: mailKeys.email(emailId ?? ''), queryFn: () => need(client).getEmail(emailId ?? ''), enabled: enabled && emailId !== null })
}

/** The senders with a rule, or every contact with `all`. */
export function useContacts(all = false) {
  const { client, enabled } = useMailClient()
  return useQuery({ queryKey: mailKeys.contacts(all), queryFn: () => need(client).listContacts(all), enabled })
}

// ---------- mailboxes ----------

/** Puts a mailbox the core just answered with into the list, so it shows without a wait. */
export function putMailbox(qc: QueryClient, mailbox: MailboxSummary): void {
  qc.setQueryData<MailboxList>(mailKeys.mailboxes(), (list) => {
    if (!list) return list
    const known = list.items.some((m) => m.id === mailbox.id)
    return { ...list, items: known ? list.items.map((m) => (m.id === mailbox.id ? mailbox : m)) : [...list.items, mailbox] }
  })
  // The sync has started meanwhile: what it says since then is newer than this answer.
  void qc.invalidateQueries({ queryKey: mailKeys.mailboxes() })
  void qc.invalidateQueries({ queryKey: mailKeys.overview() })
}

/**
 * Adds a mailbox read with a password. Rejects with a CoreError: a MAIL_* code, `CONFLICT` when
 * the address is already added, `aborted` when the signal ended it. Nothing keeps the password.
 */
export function useAddMailbox(): (body: MailboxCreate, signal: AbortSignal) => Promise<MailboxSummary> {
  const qc = useQueryClient()
  const { client } = useCore()
  return useCallback(
    async (body, signal) => {
      const mailbox = await need(client).addMailbox(body, signal)
      putMailbox(qc, mailbox)
      return mailbox
    },
    [qc, client],
  )
}

/** "Enter a new app password": tried on the server before it is saved, as when adding. */
export function useNewMailboxPassword(): (mailboxId: string, password: string, signal: AbortSignal) => Promise<MailboxSummary> {
  const qc = useQueryClient()
  const { client } = useCore()
  return useCallback(
    async (mailboxId, password, signal) => {
      const mailbox = await need(client).patchMailbox(mailboxId, { password }, signal)
      putMailbox(qc, mailbox)
      return mailbox
    },
    [qc, client],
  )
}

/** Removes a mailbox and the mail kept from it. The core has no undo: the interface confirms first. */
export function useRemoveMailbox() {
  const qc = useQueryClient()
  const { client } = useCore()
  return useMutation({
    meta: { inline: true },
    mutationFn: (mailboxId: string) => need(client).deleteMailbox(mailboxId),
    onSuccess: ({ mailboxId }) => {
      qc.setQueryData<MailboxList>(mailKeys.mailboxes(), (list) => list && { ...list, items: list.items.filter((m) => m.id !== mailboxId) })
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: mailKeys.all })
      void qc.invalidateQueries({ queryKey: [...moneyKeys.all, 'imports'] })
    },
  })
}

/** "Sync now" and "Try now": one mailbox, or every one with null. The status event says what comes of it. */
export function useSyncNow() {
  const { client } = useCore()
  return useMutation({
    mutationFn: (mailboxId: string | null) => (mailboxId === null ? need(client).syncMail() : need(client).syncMailbox(mailboxId)),
  })
}

// ---------- settings ----------

/** No event tells of these: the answer is the new state. */
export function usePatchMailSettings() {
  const qc = useQueryClient()
  const { client } = useCore()
  return useMutation({
    meta: { inline: true },
    mutationFn: (patch: MailSettingsPatch) => need(client).patchMailSettings(patch),
    onSuccess: (settings) => qc.setQueryData(mailKeys.settings(), settings),
  })
}

/** The category switches, at once on screen. The emails they move come with `mail.changed`. */
export function usePatchImportance() {
  const qc = useQueryClient()
  const { client } = useCore()
  const key = mailKeys.importance()
  return useMutation({
    mutationFn: (patch: ImportanceSettingsPatch) => need(client).patchImportance(patch),
    onMutate: async (patch) => {
      await qc.cancelQueries({ queryKey: key })
      const before = qc.getQueryData<ImportanceSettings>(key)
      if (before) qc.setQueryData<ImportanceSettings>(key, { show: { ...before.show, ...patch.show } })
      return { before }
    },
    onError: (_err, _vars, ctx) => qc.setQueryData(key, ctx?.before),
    onSuccess: (settings) => qc.setQueryData(key, settings),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: mailKeys.overview() })
      void qc.invalidateQueries({ queryKey: area('emails') })
    },
  })
}

// ---------- emails ----------

function refreshEmails(qc: QueryClient) {
  void qc.invalidateQueries({ queryKey: mailKeys.overview() })
  void qc.invalidateQueries({ queryKey: area('emails') })
  void qc.invalidateQueries({ queryKey: area('email') })
}

/** "Mark as handled", and its undo. At once on screen, in every list that holds the email. */
export function useSetEmailHandled() {
  const qc = useQueryClient()
  const { client } = useCore()
  return useMutation({
    mutationFn: ({ id, handled }: { id: string; handled: boolean }) => need(client).setEmailHandled(id, handled),
    onMutate: async ({ id, handled }) => {
      await qc.cancelQueries({ queryKey: area('emails') })
      const before = qc.getQueriesData<InfiniteData<EmailPage>>({ queryKey: area('emails') })
      const status = handled ? ('handled' as const) : ('open' as const)
      for (const [key, data] of before) {
        if (!data) continue
        const pages = data.pages.map((p) => ({ ...p, items: p.items.map((e) => (e.id === id ? { ...e, status } : e)) }))
        qc.setQueryData(key, { ...data, pages })
      }
      return { before }
    },
    onError: (_err, _vars, ctx) => {
      for (const [key, data] of ctx?.before ?? []) qc.setQueryData(key, data)
    },
    onSettled: () => refreshEmails(qc),
  })
}

/** "Show it anyway", "This was not important", and `reset`, which withdraws either. */
export function useCorrectEmail() {
  const qc = useQueryClient()
  const { client } = useCore()
  return useMutation({
    mutationFn: ({ id, action }: { id: string; action: EmailCorrection['action'] }) => need(client).correctEmail(id, action),
    onSettled: () => refreshEmails(qc),
  })
}

/** Imports a statement attached to an email. The refusal is shown beside the attachment (meta.inline). */
export function useImportStatement() {
  const qc = useQueryClient()
  const { client } = useCore()
  return useMutation({
    meta: { inline: true },
    mutationFn: ({ id, index, ...body }: { id: string; index: number } & EmailStatementImport) => need(client).importStatement(id, index, body),
    onSettled: () => {
      refreshEmails(qc)
      void qc.invalidateQueries({ queryKey: area('contacts') })
      void qc.invalidateQueries({ queryKey: moneyKeys.all })
    },
  })
}

/** "Not now", "Skip this file". */
export function useDismissStatement() {
  const qc = useQueryClient()
  const { client } = useCore()
  return useMutation({
    mutationFn: ({ id, index }: { id: string; index: number }) => need(client).dismissStatement(id, index),
    onSettled: () => refreshEmails(qc),
  })
}

/** Deletes what an import added. The email it came from offers its statement again. */
export function useUndoImport() {
  const qc = useQueryClient()
  const { client } = useCore()
  return useMutation({
    meta: { inline: true },
    mutationFn: (runId: string) => need(client).undoImport(runId),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: moneyKeys.all })
      refreshEmails(qc)
    },
  })
}

// ---------- senders ----------

function useContactMutation<V, R>(fn: (client: CoreClient, vars: V) => Promise<R>) {
  const qc = useQueryClient()
  const { client } = useCore()
  return useMutation({
    mutationFn: (vars: V) => fn(need(client), vars),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: area('contacts') })
      refreshEmails(qc)
    },
  })
}

/** Sets a rule for a sender: "always show", "never show", "bank". */
export const usePutContact = () => useContactMutation((c, body: ContactPut) => c.putContact(body))
export const usePatchContact = () => useContactMutation((c, { id, patch }: { id: string; patch: ContactPatch }) => c.patchContact(id, patch))
export const useDeleteContact = () => useContactMutation((c, id: string) => c.deleteContact(id))
