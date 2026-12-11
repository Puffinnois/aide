// The watched folder's settings: kept in the settings table under their own keys (SettingsStore
// ignores keys it does not know, so the interface's Settings never carry them), and checked
// against the file system when changed.
import { mkdirSync, realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, parse, relative, resolve } from 'node:path'
import type { ImportSettings, ImportSettingsPatch } from '@aide/shared'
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
  ) {}

  get(): ImportSettings {
    const s = this.stored()
    return { folder: s.folder ?? this.defaultFolder, folderIsDefault: s.folder === null, watch: s.watch, extraFolder: s.extraFolder }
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

export type FolderCheck = { ok: true; path: string } | { ok: false; message: string }

/** The path with symbolic links resolved where it exists, so two spellings of one folder compare equal. */
function real(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return path
  }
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
  if (!isAbsolute(raw)) return { ok: false, message: `${field}: must be an absolute path` }
  const path = resolve(raw)
  if (path === parse(path).root) return { ok: false, message: `${field}: cannot be the root of a drive` }
  const resolved = real(path)
  if (resolved === real(homedir())) return { ok: false, message: `${field}: cannot be the home folder itself` }
  const dataDir = real(resolve(context.dataDir))
  if (within(resolved, dataDir) || within(dataDir, resolved)) {
    return { ok: false, message: `${field}: cannot be Aide's data folder, or a folder inside or around it` }
  }
  if (context.other !== null) {
    const other = real(resolve(context.other))
    if (resolved === other) return { ok: false, message: `${field}: the import folder and the second folder must differ` }
    if (context.role === 'extra' && within(resolved, other)) return { ok: false, message: `${field}: cannot be inside the import folder` }
    if (context.role === 'import' && within(other, resolved)) return { ok: false, message: `${field}: the second folder cannot be inside it` }
  }
  try {
    const st = statSync(path)
    if (!st.isDirectory()) return { ok: false, message: `${field}: is not a folder` }
  } catch {
    if (context.role === 'extra') return { ok: false, message: `${field}: does not exist` }
    try {
      mkdirSync(path, { recursive: true })
    } catch {
      return { ok: false, message: `${field}: cannot be created` }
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
): { ok: true; patch: { folder?: string | null; watch?: boolean; extraFolder?: string | null } } | { ok: false; message: string } {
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
