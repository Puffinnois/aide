// Statement upload and the import history.
//
// An upload is the file's raw bytes as the request body: no multipart parsing, so no parser of
// our own to get wrong, and the body limit (MAX_UPLOAD_BYTES, applied in app.ts before anything
// is buffered) bounds it. The options travel as percent-encoded JSON in IMPORT_OPTIONS_HEADER.
// The filename in them is a label for the history; nothing builds a path from it. The preview
// route takes the bytes the same way, with a CsvPreviewRequest in that header.
import {
  CsvPreviewRequestSchema,
  CsvPreviewResultSchema,
  IMPORT_OPTIONS_HEADER,
  ImportHistoryItemSchema,
  ImportUploadOptionsSchema,
  ImportResultSchema,
  ImportRunPageSchema,
  PagingQuerySchema,
  ROUTES,
  type ImportUploadOptions,
} from '@aide/shared'
import type { Hono } from 'hono'
import type { z } from 'zod'
import type { MailQueries } from '../../mail/queries.js'
import type { MoneyService } from '../../money/service.js'
import type { ImportInput } from '../../money/service.js'
import { badRequest, notFound, outcomeError, readId, readQuery, type Reply } from '../http.js'

function headerJson<S extends z.ZodType>(header: string | undefined, schema: S): { ok: true; options: z.infer<S> } | { ok: false; message: string } {
  let json: unknown
  try {
    json = JSON.parse(decodeURIComponent(header ?? ''))
  } catch {
    return { ok: false, message: `${IMPORT_OPTIONS_HEADER}: must be percent-encoded JSON` }
  }
  const parsed = schema.safeParse(json)
  if (!parsed.success) {
    const message = parsed.error.issues
      .slice(0, 5)
      .map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`)
      .join('; ')
    return { ok: false, message }
  }
  return { ok: true, options: parsed.data }
}

function uploadOptions(header: string | undefined): { ok: true; options: ImportUploadOptions } | { ok: false; message: string } {
  if (header === undefined || header === '') return { ok: true, options: {} }
  return headerJson(header, ImportUploadOptionsSchema)
}

export function importRoutes(app: Hono, money: MoneyService, mail: Pick<MailQueries, 'withEmails'>, reply: Reply): void {
  // The column check's preview of an edited profile: the same bytes again, with the profile in
  // the options header (required). Nothing is written and no event is sent.
  app.post(ROUTES.importPreview, async (c) => {
    const header = c.req.header(IMPORT_OPTIONS_HEADER)
    if (header === undefined || header === '') return badRequest(c, `${IMPORT_OPTIONS_HEADER}: the profile to read the file with is required`)
    const request = headerJson(header, CsvPreviewRequestSchema)
    if (!request.ok) return badRequest(c, request.message)
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    if (bytes.length === 0) return badRequest(c, 'The body must be the statement file')
    return reply(c, CsvPreviewResultSchema, money.previewCsv(bytes, request.options))
  })

  app.post(ROUTES.imports, async (c) => {
    const options = uploadOptions(c.req.header(IMPORT_OPTIONS_HEADER))
    if (!options.ok) return badRequest(c, options.message)
    const bytes = new Uint8Array(await c.req.arrayBuffer())
    if (bytes.length === 0) return badRequest(c, 'The body must be the statement file')
    const input: ImportInput = { source: 'upload' }
    if (options.options.filename !== undefined) input.filename = options.options.filename
    if (options.options.answers !== undefined) input.answers = options.options.answers
    return reply(c, ImportResultSchema, money.importFile(bytes, input))
  })

  app.get(ROUTES.imports, (c) => {
    const query = readQuery(c, PagingQuerySchema)
    if (!query.ok) return query.response
    const limit = query.data.limit ?? 100
    const offset = query.data.offset ?? 0
    const items = mail.withEmails(money.stores.importRuns.list({ limit, offset }))
    return reply(c, ImportRunPageSchema, { items, total: money.queries.importRunCount(), limit, offset })
  })

  app.get(ROUTES.importRun, (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const run = money.stores.importRuns.get(id.data)
    return run === undefined ? notFound(c) : reply(c, ImportHistoryItemSchema, mail.withEmails([run])[0] ?? run)
  })

  // Deletes what the import added. The run stays in the history, as undone.
  app.post(ROUTES.importUndo, (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const outcome = money.undoImport(id.data)
    // Its email offers the file again, and no longer names this run.
    return outcome.ok ? reply(c, ImportHistoryItemSchema, { ...outcome.value, email: null }) : outcomeError(c, outcome)
  })
}
