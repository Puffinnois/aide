// The Settings view's checks, without React. The core has the last word on a folder (it checks
// the file system); these catch what can be told from the text alone, and turn the core's
// refusal into a sentence the interface can translate.
import { FOLDER_ERROR_CODES, parseMinor, type FolderErrorCode, type ImportSettings } from '@aide/shared'
import { CoreError } from './core'

export type FolderProblem =
  | 'empty'
  | 'notAbsolute'
  | 'root'
  | 'home'
  | 'dataFolder'
  | 'same'
  | 'insideImport'
  | 'containsExtra'
  | 'notFolder'
  | 'missing'
  | 'cannotCreate'
  | 'unknown'

/** An absolute path on Linux and macOS ("/…"), or on Windows ("C:\…", "\\server\share"). */
export function isAbsolutePath(path: string): boolean {
  return path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path) || path.startsWith('\\\\')
}

/** What is wrong with a typed folder before asking the core, or null. */
export function checkFolderInput(text: string): FolderProblem | null {
  const path = text.trim()
  if (path === '') return 'empty'
  if (!isAbsolutePath(path)) return 'notAbsolute'
  return null
}

// The core's refusal codes (FOLDER_ERROR_CODES in shared), each with the sentence the interface
// shows. The core's message is English for a log and is never read.
const CORE_CODES: Record<FolderErrorCode, FolderProblem> = {
  FOLDER_NOT_ABSOLUTE: 'notAbsolute',
  FOLDER_IS_ROOT: 'root',
  FOLDER_IS_HOME: 'home',
  FOLDER_IS_DATA: 'dataFolder',
  FOLDER_SAME: 'same',
  FOLDER_INSIDE_IMPORT: 'insideImport',
  FOLDER_CONTAINS_EXTRA: 'containsExtra',
  FOLDER_NOT_A_FOLDER: 'notFolder',
  FOLDER_MISSING: 'missing',
  FOLDER_CANNOT_CREATE: 'cannotCreate',
}

/** The problem behind a failed folder change: a refusal code from the core, or 'unknown'. */
export function folderProblemFromCore(err: unknown): FolderProblem {
  if (!(err instanceof CoreError)) return 'unknown'
  return (FOLDER_ERROR_CODES as readonly string[]).includes(err.code) ? CORE_CODES[err.code as FolderErrorCode] : 'unknown'
}

/**
 * "Also watch Downloads": on when the second folder is the Downloads folder. Another second folder
 * (set through the API) is named, and switching on replaces it.
 */
export function downloadsSwitch(s: Pick<ImportSettings, 'extraFolder' | 'downloadsFolder'>): { available: boolean; on: boolean; other: string | null } {
  const available = s.downloadsFolder !== null
  const on = available && s.extraFolder === s.downloadsFolder
  return { available, on, other: s.extraFolder !== null && !on ? s.extraFolder : null }
}

export type BufferCheck = { ok: true; minor: number } | { ok: false; problem: 'invalid' | 'negative' }

/** The safety buffer as typed ("500", "1 250,50 €") in minor units of the display currency. */
export function parseBuffer(text: string, currency: string): BufferCheck {
  const parsed = parseMinor(text, currency)
  if (!parsed.ok) return { ok: false, problem: 'invalid' }
  if (parsed.minor < 0) return { ok: false, problem: 'negative' }
  return { ok: true, minor: parsed.minor }
}

/** The display currencies offered: the common ones, plus the current one if it is not among them. */
export const DISPLAY_CURRENCIES = ['EUR', 'CAD', 'USD', 'GBP', 'CHF'] as const

export function currencyChoices(current: string): string[] {
  return (DISPLAY_CURRENCIES as readonly string[]).includes(current) ? [...DISPLAY_CURRENCIES] : [...DISPLAY_CURRENCIES, current]
}
