// The watched folder (spec §7.1 item 1): its settings and what it is doing. Statement files
// dropped in the import folder are imported with no clicks, then moved to its `Imported/` or
// `Failed/` subfolder. An optional second folder (Downloads) is read too, but only files that
// are clearly statements are taken there, and nothing in it is ever moved, renamed or deleted.
import { z } from 'zod'
import { TimestampSchema } from './dates.js'
import { IdSchema, ImportFormatSchema } from './finance.js'
import { ImportNeedSchema, ImportResultSchema } from './import.js'

const FolderPath = z.string().min(1).max(4096)

/**
 * Kept apart from the interface's Settings: the default folder depends on the machine (the core
 * resolves `~/Aide/Import`), and these are checked against the file system when changed.
 */
export const ImportSettingsSchema = z.object({
  /** The import folder, absolute. */
  folder: FolderPath,
  /** True while the user has not chosen a folder: `folder` is the core's default. */
  folderIsDefault: z.boolean(),
  /** Whether the folders are watched. */
  watch: z.boolean(),
  /** The optional second folder, absolute, or null. */
  extraFolder: FolderPath.nullable(),
  /**
   * The user's Downloads folder, absolute, when it exists: what "Also watch Downloads" sets as
   * `extraFolder` (the toggle is on when the two are equal). Null when there is none.
   */
  downloadsFolder: FolderPath.nullable(),
})
export type ImportSettings = z.infer<typeof ImportSettingsSchema>

/**
 * A folder must be an absolute path to a directory. The import folder is created if it does not
 * exist; the second folder must exist. Refused: a filesystem root, the home folder itself, the
 * core's data folder (or a folder inside or around it), and the same folder twice.
 */
export const ImportSettingsPatchSchema = z
  .strictObject({
    /** null goes back to the default folder. */
    folder: FolderPath.nullable().optional(),
    watch: z.boolean().optional(),
    extraFolder: FolderPath.nullable().optional(),
  })
  .refine((p) => Object.values(p).some((v) => v !== undefined), 'Nothing to change')
export type ImportSettingsPatch = z.infer<typeof ImportSettingsPatchSchema>

export const WatchFolderRoleSchema = z.enum(['import', 'extra'])
export type WatchFolderRole = z.infer<typeof WatchFolderRoleSchema>

/**
 * Codes for a folder's trouble: `folder-missing` (the second folder is gone; the import folder is
 * recreated instead), `not-a-directory`, `unreadable`, `watch-unavailable` (file-system events
 * do not work there; the folder is still checked every rescan interval), `move-failed` (a file
 * could not be moved to Imported/ or Failed/ and was left in place).
 */
export const WatchFolderStatusSchema = z.object({
  role: WatchFolderRoleSchema,
  path: FolderPath,
  state: z.enum(['watching', 'missing', 'error']),
  error: z.string().nullable(),
  /** Files here that are not statements: left exactly where they are ("3 files here are not statements"). */
  ignored: z.number().int().nonnegative(),
})
export type WatchFolderStatus = z.infer<typeof WatchFolderStatusSchema>

/**
 * A file the watcher read but could not import without the user: its result is `needs-profile`
 * (with the proposal and preview) or `needs-input`. It stays where it is, is not read again on
 * every rescan, and is imported by `POST /v1/watch/waiting/:id/import` with the answers, or by
 * itself once a saved profile reads it or the same bytes were imported through an upload.
 */
export const WaitingFileSchema = z.object({
  id: IdSchema,
  role: WatchFolderRoleSchema,
  /** The file's name, as a label. */
  name: z.string().min(1),
  size: z.number().int().nonnegative(),
  since: TimestampSchema,
  result: ImportResultSchema.refine((r) => r.status === 'needs-profile' || r.status === 'needs-input', 'A waiting file needs a profile or input'),
})
export type WaitingFile = z.infer<typeof WaitingFileSchema>

export const WatchStatusSchema = z.object({
  /** `off`: watching is disabled in the settings. `error`: at least one folder has trouble. */
  state: z.enum(['off', 'watching', 'error']),
  folders: z.array(WatchFolderStatusSchema),
  waiting: z.array(WaitingFileSchema),
})
export type WatchStatus = z.infer<typeof WatchStatusSchema>

/**
 * What one import did, as the `import.finished` event tells it. Small: the interface refetches
 * lists. A watched file that has to wait (needs-profile, needs-input) is not announced here but
 * in the watcher's status (`watch.changed`), which lists it with the id to answer it with.
 */
export const ImportSummarySchema = z.object({
  source: z.enum(['upload', 'watched-folder', 'email']),
  /** The file's name, as a label. */
  filename: z.string().nullable(),
  status: z.enum(['imported', 'needs-profile', 'needs-input', 'failed']),
  /** Null for `needs-input`, which writes no run. */
  runId: IdSchema.nullable(),
  format: ImportFormatSchema.nullable(),
  /** The accounts the file went to, including those it added nothing to. */
  accountIds: z.array(IdSchema),
  newCount: z.number().int().nonnegative(),
  knownCount: z.number().int().nonnegative(),
  conflictCount: z.number().int().nonnegative(),
  needs: z.array(ImportNeedSchema),
  errorCode: z.string().nullable(),
})
export type ImportSummary = z.infer<typeof ImportSummarySchema>
