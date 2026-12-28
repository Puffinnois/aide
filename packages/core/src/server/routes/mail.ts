// The mail itself: the overview, the lists, one email with what the user can do about it, the
// sender rules, the category switches, and the statements attached to emails.
import {
  ContactListSchema,
  ContactPatchSchema,
  ContactPutSchema,
  ContactQuerySchema,
  ContactSchema,
  CsvPreviewResultSchema,
  EmailCorrectionSchema,
  EmailDetailSchema,
  EmailPageSchema,
  EmailPatchSchema,
  EmailQuerySchema,
  EmailStatementImportSchema,
  EmailStatementPreviewSchema,
  EmailSummarySchema,
  ImportanceSettingsPatchSchema,
  ImportanceSettingsSchema,
  ImportResultSchema,
  MailOverviewSchema,
  ROUTES,
  type EmailSummary,
} from '@aide/shared'
import type { Context, Hono } from 'hono'
import type { MailService } from '../../mail/service.js'
import type { StatementRefusal } from '../../mail/statements/index.js'
import type { Outcome } from '../../money/service.js'
import { apiError, badRequest, notFound, outcomeError, readId, readJson, readQuery, type Reply } from '../http.js'
import { mailError } from './mailboxes.js'

function statementError(c: Context, refusal: StatementRefusal) {
  switch (refusal.reason) {
    case 'not-found':
    case 'not-allowed':
      return outcomeError(c, refusal)
    case 'gone':
      return apiError(c, 409, 'STATEMENT_GONE', 'The email is no longer in the inbox')
    case 'unavailable':
      return mailError(c, refusal.code)
    case 'refused':
      return apiError(c, 409, 'STATEMENT_REFUSED', `The attachment cannot be used: ${refusal.error}`)
  }
}

/** The email and the attachment a statement route names. */
function readAttachment(c: Context): { ok: true; id: string; index: number } | { ok: false; response: Response } {
  const id = readId(c)
  if (!id.ok) return id
  const index = c.req.param('index') ?? ''
  return /^\d{1,4}$/.test(index) ? { ok: true, id: id.data, index: Number(index) } : { ok: false, response: badRequest(c, 'index: must be the index of an attachment') }
}

export function mailRoutes(app: Hono, mail: MailService, reply: Reply): void {
  const { queries, stores } = mail

  app.get(ROUTES.mail, (c) => reply(c, MailOverviewSchema, queries.overview()))

  // Emails

  /** What an action leaves, as the lists show it. */
  const replyEmail = (c: Context, outcome: Outcome<EmailSummary>) => (outcome.ok ? reply(c, EmailSummarySchema, queries.summary(outcome.value.id) ?? outcome.value) : outcomeError(c, outcome))

  app.get(ROUTES.emails, (c) => {
    const query = readQuery(c, EmailQuerySchema)
    return query.ok ? reply(c, EmailPageSchema, queries.emails(query.data)) : query.response
  })

  app.get(ROUTES.email, (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const email = queries.email(id.data)
    return email === undefined ? notFound(c) : reply(c, EmailDetailSchema, email)
  })

  app.patch(ROUTES.email, async (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const body = await readJson(c, EmailPatchSchema)
    return body.ok ? replyEmail(c, mail.setHandled(id.data, body.data.handled)) : body.response
  })

  app.post(ROUTES.emailCorrection, async (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const body = await readJson(c, EmailCorrectionSchema)
    return body.ok ? replyEmail(c, mail.correct(id.data, body.data.action)) : body.response
  })

  // Statements

  app.post(ROUTES.emailStatementImport, async (c) => {
    const at = readAttachment(c)
    if (!at.ok) return at.response
    const body = await readJson(c, EmailStatementImportSchema)
    if (!body.ok) return body.response
    const result = await mail.importStatement(at.id, at.index, body.data)
    return result.ok ? reply(c, ImportResultSchema, result.value) : statementError(c, result)
  })

  app.post(ROUTES.emailStatementPreview, async (c) => {
    const at = readAttachment(c)
    if (!at.ok) return at.response
    const body = await readJson(c, EmailStatementPreviewSchema)
    if (!body.ok) return body.response
    const result = await mail.previewStatement(at.id, at.index, body.data)
    return result.ok ? reply(c, CsvPreviewResultSchema, result.value) : statementError(c, result)
  })

  app.post(ROUTES.emailStatementDismiss, (c) => {
    const at = readAttachment(c)
    return at.ok ? replyEmail(c, mail.dismissStatement(at.id, at.index)) : at.response
  })

  // Senders

  app.get(ROUTES.contacts, (c) => {
    const query = readQuery(c, ContactQuerySchema)
    return query.ok ? reply(c, ContactListSchema, { items: stores.contacts.list({ rules: query.data.all !== true }) }) : query.response
  })

  app.post(ROUTES.contacts, async (c) => {
    const body = await readJson(c, ContactPutSchema)
    if (!body.ok) return body.response
    const outcome = mail.setRule(body.data)
    return outcome.ok ? reply(c, ContactSchema, outcome.value) : outcomeError(c, outcome)
  })

  app.patch(ROUTES.contact, async (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const body = await readJson(c, ContactPatchSchema)
    if (!body.ok) return body.response
    const outcome = mail.updateContact(id.data, body.data)
    return outcome.ok ? reply(c, ContactSchema, outcome.value) : outcomeError(c, outcome)
  })

  app.delete(ROUTES.contact, (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const outcome = mail.removeContact(id.data)
    return outcome.ok ? c.body(null, 204) : outcomeError(c, outcome)
  })

  // The category switches

  app.get(ROUTES.importanceSettings, (c) => reply(c, ImportanceSettingsSchema, stores.settings.importance()))

  app.patch(ROUTES.importanceSettings, async (c) => {
    const body = await readJson(c, ImportanceSettingsPatchSchema)
    return body.ok ? reply(c, ImportanceSettingsSchema, mail.updateImportance(body.data)) : body.response
  })
}
