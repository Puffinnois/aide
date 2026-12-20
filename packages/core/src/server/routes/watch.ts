// The watched folders: their settings, their status, and the files waiting for the user.
// No route here takes a path to read: a waiting file is named by the id the watcher gave it.
import {
  CsvPreviewRequestSchema,
  CsvPreviewResultSchema,
  ImportAnswersSchema,
  ImportResultSchema,
  ImportSettingsPatchSchema,
  ImportSettingsSchema,
  ROUTES,
  WatchStatusSchema,
} from '@aide/shared'
import type { Hono } from 'hono'
import type { WatchController } from '../../money/watch/controller.js'
import { apiError, notFound, readId, readJson, type Reply } from '../http.js'

export function watchRoutes(app: Hono, watch: WatchController, reply: Reply): void {
  app.get(ROUTES.importSettings, (c) => reply(c, ImportSettingsSchema, watch.settings()))

  app.patch(ROUTES.importSettings, async (c) => {
    const body = await readJson(c, ImportSettingsPatchSchema)
    if (!body.ok) return body.response
    const result = watch.updateSettings(body.data)
    return result.ok ? reply(c, ImportSettingsSchema, result.settings) : apiError(c, 400, result.code, result.message)
  })

  app.get(ROUTES.watch, (c) => reply(c, WatchStatusSchema, watch.status()))

  app.post(ROUTES.watchRetry, async (c) => reply(c, WatchStatusSchema, await watch.retry()))

  app.post(ROUTES.watchWaitingImport, async (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const body = await readJson(c, ImportAnswersSchema)
    if (!body.ok) return body.response
    const outcome = await watch.resolve(id.data, body.data)
    if (outcome.kind === 'not-found') return notFound(c, 'No waiting file with this id')
    if (outcome.kind === 'changed') return apiError(c, 409, 'CONFLICT', 'The file changed or is gone; it will be looked at again')
    if (outcome.kind === 'error') return apiError(c, 500, 'INTERNAL', 'Internal error')
    return reply(c, ImportResultSchema, outcome.result)
  })

  // The column check's preview of an edited profile for a waiting file. Reads, never imports or moves.
  app.post(ROUTES.watchWaitingPreview, async (c) => {
    const id = readId(c)
    if (!id.ok) return id.response
    const body = await readJson(c, CsvPreviewRequestSchema)
    if (!body.ok) return body.response
    const outcome = await watch.preview(id.data, body.data)
    if (outcome.kind === 'not-found') return notFound(c, 'No waiting file with this id')
    if (outcome.kind === 'changed') return apiError(c, 409, 'CONFLICT', 'The file changed or is gone; it will be looked at again')
    return reply(c, CsvPreviewResultSchema, outcome.result)
  })
}
