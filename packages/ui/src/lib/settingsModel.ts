// The Settings view's checks, without React. The core has the last word on a folder (it checks
// the file system); these catch what can be told from the text alone, and turn the core's
// refusal into a sentence the interface can translate.
import { parseMinor, type ImportSettings } from '@aide/shared'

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

// The core's messages (core/src/money/watch/settings.ts), most specific first. They are plain
// English for a log; only their meaning reaches the screen.
const CORE_MESSAGES: [RegExp, FolderProblem][] = [
  [/absolute path/, 'notAbsolute'],
  [/root of a drive/, 'root'],
  [/home folder/, 'home'],
  [/data folder/, 'dataFolder'],
  [/must differ/, 'same'],
  [/inside the import folder/, 'insideImport'],
  [/second folder cannot be inside/, 'containsExtra'],
  [/not a folder/, 'notFolder'],
  [/does not exist/, 'missing'],
  [/cannot be created/, 'cannotCreate'],
]

export function folderProblemFromCore(message: string): FolderProblem {
  return CORE_MESSAGES.find(([re]) => re.test(message))?.[1] ?? 'unknown'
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
