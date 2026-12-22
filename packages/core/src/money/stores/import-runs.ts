import { randomUUID } from 'node:crypto'
import {
  ImportRunSchema,
  type ImportError,
  type ImportFormat,
  type ImportRun,
  type ImportSource,
  type ImportStatus,
  type ImportWarning,
} from '@aide/shared'
import type { Db } from '../../db/open.js'
import { json, page } from './rows.js'

export interface NewImportRun {
  source: ImportSource
  filename?: string | null
  fileHash?: string | null
  format?: ImportFormat | null
  bankProfileId?: string | null
}

export interface ImportOutcome {
  status: Exclude<ImportStatus, 'running'>
  newCount?: number
  knownCount?: number
  conflictCount?: number
  warnings?: ImportWarning[]
  /** Required when status is `failed`, absent otherwise. */
  error?: ImportError | null
  /** Known only once the file has been read. */
  format?: ImportFormat | null
  bankProfileId?: string | null
}

const SELECT = `
  SELECT r.id, r.source, r.filename, r.file_hash AS fileHash, r.format, r.bank_profile_id AS bankProfileId, r.status,
         r.new_count AS newCount, r.known_count AS knownCount, r.conflict_count AS conflictCount, r.warnings, r.error,
         (SELECT json_group_array(account_id) FROM (
            SELECT account_id FROM transactions WHERE import_run_id = r.id
            UNION SELECT account_id FROM balance_anchors WHERE import_run_id = r.id
            ORDER BY account_id)) AS accountIds,
         r.started_at AS startedAt, r.finished_at AS finishedAt, r.undone_at AS undoneAt
  FROM import_runs r`

function toRun(row: unknown): ImportRun {
  const r = row as Record<string, string | null>
  return ImportRunSchema.parse({
    ...r,
    warnings: json(r['warnings'] ?? null),
    error: json(r['error'] ?? null),
    accountIds: json(r['accountIds'] ?? null),
  })
}

/**
 * One row per imported file. The importer starts a run inside its database transaction, so the
 * transactions can point at it, and finishes it at the end. A failure rolls the run back with
 * everything else; `record` then writes the failed run on its own.
 */
export class ImportRunStore {
  constructor(private readonly db: Db) {}

  start(input: NewImportRun, now: string): ImportRun {
    const id = randomUUID()
    this.db
      .prepare(`
        INSERT INTO import_runs (id, source, filename, file_hash, format, bank_profile_id, status, started_at)
        VALUES (?, ?, ?, ?, ?, ?, 'running', ?)
      `)
      .run(id, input.source, input.filename ?? null, input.fileHash ?? null, input.format ?? null, input.bankProfileId ?? null, now)
    return this.get(id) as ImportRun
  }

  finish(id: string, outcome: ImportOutcome, now: string): ImportRun | undefined {
    this.db
      .prepare(`
        UPDATE import_runs SET status = ?, new_count = ?, known_count = ?, conflict_count = ?, warnings = ?, error = ?,
               format = coalesce(?, format), bank_profile_id = coalesce(?, bank_profile_id), finished_at = ?
        WHERE id = ? AND status = 'running'
      `)
      .run(
        outcome.status,
        outcome.newCount ?? 0,
        outcome.knownCount ?? 0,
        outcome.conflictCount ?? 0,
        JSON.stringify(outcome.warnings ?? []),
        outcome.error ? JSON.stringify(outcome.error) : null,
        outcome.format ?? null,
        outcome.bankProfileId ?? null,
        now,
        id,
      )
    return this.get(id)
  }

  /** A run that is over as soon as it is written, such as a file that could not be read. */
  record(input: NewImportRun, outcome: ImportOutcome, startedAt: string, finishedAt: string): ImportRun {
    return this.db.transaction(() => {
      const run = this.start(input, startedAt)
      return this.finish(run.id, outcome, finishedAt) as ImportRun
    })()
  }

  /** Marks a succeeded run as undone and deletes the transactions and balances it wrote. */
  undo(id: string, now: string): void {
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM transactions WHERE import_run_id = ?').run(id)
      this.db.prepare('DELETE FROM balance_anchors WHERE import_run_id = ?').run(id)
      this.db.prepare('UPDATE import_runs SET undone_at = ? WHERE id = ?').run(now, id)
    })()
  }

  get(id: string): ImportRun | undefined {
    const row = this.db.prepare(`${SELECT} WHERE r.id = ?`).get(id)
    return row === undefined ? undefined : toRun(row)
  }

  /** Newest first. */
  list(paging: { limit?: number; offset?: number } = {}): ImportRun[] {
    const { limit, offset } = page(paging)
    return this.db
      .prepare(`${SELECT} ORDER BY r.started_at DESC, r.rowid DESC LIMIT ? OFFSET ?`)
      .all(limit, offset)
      .map(toRun)
  }

  /** Every successful import of a file with these exact bytes, newest first. */
  succeededByHash(fileHash: string): ImportRun[] {
    return this.db
      .prepare(`${SELECT} WHERE r.file_hash = ? AND r.status = 'succeeded' ORDER BY r.started_at DESC, r.rowid DESC`)
      .all(fileHash)
      .map(toRun)
  }

  /** The latest successful import of a file with these exact bytes, if any. */
  findSucceededByHash(fileHash: string): ImportRun | undefined {
    const row = this.db
      .prepare(`${SELECT} WHERE r.file_hash = ? AND r.status = 'succeeded' ORDER BY r.started_at DESC LIMIT 1`)
      .get(fileHash)
    return row === undefined ? undefined : toRun(row)
  }
}
