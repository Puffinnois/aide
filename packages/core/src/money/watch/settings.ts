// The watched folder's settings: kept in the settings table under their own keys (SettingsStore
// ignores keys it does not know, so the interface's Settings never carry them), and checked
// against the file system when changed.
import { mkdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, parse, relative, resolve } from 'node:path'
import type { FolderErrorCode, ImportSettings, ImportSettingsPatch } from '@aide/shared'
import type { Db } from '../../db/open.js'

const KEYS = { folder: 'importFolder', watch: 'importWatch', extraFolder: 'importExtraFolder' } as const

interface Stored {
  folder: string | null
  watch: boolean
  extraFolder: string | null
}

export class ImportSettingsStore {
  constructor(
    private readonly db: Db,
    /** The folder used while the user has not chosen one. */
    private readonly defaultFolder: string,
    /** The user's Downloads folder, offered as the second folder; null when there is none. */
    private readonly downloadsFolder: string | null = null,
  ) {}

  get(): ImportSettings {
    const s = this.stored()
    return {
      folder: s.folder ?? this.defaultFolder,
      folderIsDefault: s.folder === null,
      watch: s.watch,
      extraFolder: s.extraFolder,
      downloadsFolder: this.downloadsFolder !== null && isDirectory(this.downloadsFolder) ? this.downloadsFolder : null,
    }
  }

  /** Writes an already checked patch. */
  update(patch: { folder?: string | null; watch?: boolean; extraFolder?: string | null }, now: string): ImportSettings {
    const upsert = this.db.prepare(`
      INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
      ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
    `)
    this.db.transaction(() => {
      if (patch.folder !== undefined) upsert.run(KEYS.folder, JSON.stringify(patch.folder), now)
      if (patch.watch !== undefined) upsert.run(KEYS.watch, JSON.stringify(patch.watch), now)
      if (patch.extraFolder !== undefined) upsert.run(KEYS.extraFolder, JSON.stringify(patch.extraFolder), now)
    })()
    return this.get()
  }

  private stored(): Stored {
    const rows = this.db
      .prepare('SELECT key, value FROM settings WHERE key IN (?, ?, ?)')
      .all(KEYS.folder, KEYS.watch, KEYS.extraFolder) as { key: string; value: string }[]
    const out: Stored = { folder: null, watch: true, extraFolder: null }
    for (const { key, value } of rows) {
      const v: unknown = JSON.parse(value)
      if (key === KEYS.folder && (typeof v === 'string' || v === null)) out.folder = v
      if (key === KEYS.watch && typeof v === 'boolean') out.watch = v
      if (key === KEYS.extraFolder && (typeof v === 'string' || v === null)) out.extraFolder = v
    }
    return out
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** A refused folder: a stable code for the interface, and a sentence for the log that names the field, never the path. */
export interface FolderRefusal {
  ok: false
  code: FolderErrorCode
  message: string
}

export type FolderCheck = { ok: true; path: string } | FolderRefusal

function refuse(code: FolderErrorCode, field: string, reason: string): FolderRefusal {
  return { ok: false, code, message: `${field}: ${reason}` }
}

/**
 * One spelling per folder, so the refusals below cannot be bypassed by an alias: `..` and trailing
 * separators resolved, then symbolic links, junctions and Windows short names ("RUNNER~1")
 * resolved by the file system for the longest part of the path that exists (macOS's /var is
 * /private/var), the rest appended as written. Compared without case on Windows and macOS,
 * whose file systems ignore it by default.
 */
export function canonicalPath(path: string, platform: NodeJS.Platform = process.platform): string {
  let head = resolve(path)
  const rest: string[] = []
  for (;;) {
    try {
      head = realpathSync.native(head)
      break
    } catch {
      const parent = dirname(head)
      if (parent === head) break
      rest.unshift(basename(head))
      head = parent
    }
  }
  const full = rest.length === 0 ? head : join(head, ...rest)
  return platform === 'win32' || platform === 'darwin' ? full.toLowerCase() : full
}

function within(child: string, parent: string): boolean {
  const rel = relative(parent, child)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/**
 * Checks a folder the user chose. The import folder is created when missing (its first use);
 * the second folder must already exist. Messages name the field, never the path.
 */
export function checkFolder(
  field: string,
  raw: string,
  context: { role: 'import' | 'extra'; dataDir: string; other: string | null },
): FolderCheck {
  if (!isAbsolute(raw)) return refuse('FOLDER_NOT_ABSOLUTE', field, 'must be an absolute path')
  const path = resolve(raw)
  if (path === parse(path).root) return refuse('FOLDER_IS_ROOT', field, 'cannot be the root of a drive')
  const resolved = canonicalPath(path)
  // Also a link to a root.
  if (resolved === parse(resolved).root) return refuse('FOLDER_IS_ROOT', field, 'cannot be the root of a drive')
  if (resolved === canonicalPath(homedir())) return refuse('FOLDER_IS_HOME', field, 'cannot be the home folder itself')
  const dataDir = canonicalPath(context.dataDir)
  if (within(resolved, dataDir) || within(dataDir, resolved)) {
    return refuse('FOLDER_IS_DATA', field, "cannot be Aide's data folder, or a folder inside or around it")
  }
  if (context.other !== null) {
    const other = canonicalPath(context.other)
    if (resolved === other) return refuse('FOLDER_SAME', field, 'the import folder and the second folder must differ')
    if (context.role === 'extra' && within(resolved, other)) return refuse('FOLDER_INSIDE_IMPORT', field, 'cannot be inside the import folder')
    if (context.role === 'import' && within(other, resolved)) return refuse('FOLDER_CONTAINS_EXTRA', field, 'the second folder cannot be inside it')
  }
  try {
    const st = statSync(path)
    if (!st.isDirectory()) return refuse('FOLDER_NOT_A_FOLDER', field, 'is not a folder')
  } catch {
    if (context.role === 'extra') return refuse('FOLDER_MISSING', field, 'does not exist')
    try {
      mkdirSync(path, { recursive: true })
    } catch {
      return refuse('FOLDER_CANNOT_CREATE', field, 'cannot be created')
    }
  }
  return { ok: true, path }
}

/** Checks every folder a patch sets, against each other and the current settings. */
export function checkImportSettingsPatch(
  patch: ImportSettingsPatch,
  current: ImportSettings,
  defaultFolder: string,
  dataDir: string,
): { ok: true; patch: { folder?: string | null; watch?: boolean; extraFolder?: string | null } } | FolderRefusal {
  const out: { folder?: string | null; watch?: boolean; extraFolder?: string | null } = {}
  const nextFolder = patch.folder === undefined ? current.folder : (patch.folder ?? defaultFolder)
  const nextExtra = patch.extraFolder === undefined ? current.extraFolder : patch.extraFolder
  if (patch.folder !== undefined) {
    if (patch.folder === null) out.folder = null
    else {
      const checked = checkFolder('folder', patch.folder, { role: 'import', dataDir, other: nextExtra })
      if (!checked.ok) return checked
      out.folder = checked.path
    }
  }
  if (patch.extraFolder !== undefined) {
    if (patch.extraFolder === null) out.extraFolder = null
    else {
      const checked = checkFolder('extraFolder', patch.extraFolder, { role: 'extra', dataDir, other: nextFolder })
      if (!checked.ok) return checked
      out.extraFolder = checked.path
    }
  } else if (patch.folder !== undefined && nextExtra !== null) {
    // The import folder moved: it must still not collide with the second folder.
    const checked = checkFolder('folder', nextFolder, { role: 'import', dataDir, other: nextExtra })
    if (!checked.ok) return checked
  }
  if (patch.watch !== undefined) out.watch = patch.watch
  return { ok: true, patch: out }
}
