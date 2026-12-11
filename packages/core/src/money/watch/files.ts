// File-system steps of the watched folder: which names to leave alone, reading a file without
// following a symbolic link, and moving a file into a subfolder without ever overwriting.
import { constants, type Stats } from 'node:fs'
import { copyFile, lstat, mkdir, open, rename, unlink, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'

/** Subfolders of the import folder. They are never scanned (the watch is not recursive). */
export const IMPORTED_DIR = 'Imported'
export const FAILED_DIR = 'Failed'

// Browsers and editors write under a temporary name, then rename: such a file is not finished.
const TEMP_SUFFIXES = ['.crdownload', '.part', '.partial', '.download', '.opdownload', '.tmp', '.temp', '.swp', '~']
const SYSTEM_NAMES = new Set(['desktop.ini', 'thumbs.db', 'icon\r'])

/** Hidden, temporary and system files are not statements, whatever their content. */
export function isIgnoredName(name: string): boolean {
  const lower = name.toLowerCase()
  if (lower.startsWith('.') || lower.startsWith('~$')) return true
  if (SYSTEM_NAMES.has(lower)) return true
  return TEMP_SUFFIXES.some((s) => lower.endsWith(s))
}

/**
 * Extensions a statement export carries. Files with any other name are never opened. .txt and
 * .xml stay in the list (some banks name OFX or CAMT exports so), but such a file is only taken
 * when its head reads as a statement.
 */
const STATEMENT_EXTENSIONS = new Set(['.ofx', '.qfx', '.qbo', '.qif', '.xml', '.csv', '.txt'])

/** Names that are a statement format by themselves: in the import folder, a broken one is a failed import. */
const STATEMENT_BY_NAME = new Set(['.ofx', '.qfx', '.qbo', '.qif'])

export function hasStatementExtension(name: string): boolean {
  return STATEMENT_EXTENSIONS.has(extname(name).toLowerCase())
}

export function isStatementByName(name: string): boolean {
  return STATEMENT_BY_NAME.has(extname(name).toLowerCase())
}

/**
 * O_NOFOLLOW where the platform has it. Windows has none, and opening a symbolic link there opens
 * its target, whose own metadata then matches. What protects a read on Windows: the directory
 * listing and lstat skip links; the opened handle's fstat must match the listed file (device,
 * file index, size, time); and once the bytes are read, the path is looked at again without
 * following links (lstat) and must still be that same regular file, so a link in its place is
 * refused. The residual gap on Windows: a link swapped in after the listing and swapped back
 * before that last look, pointing at a file with identical metadata.
 */
const NO_FOLLOW = constants.O_NOFOLLOW ?? 0

export class FileChangedError extends Error {
  override readonly name = 'FileChangedError'
}

/**
 * Reads at most `limit` bytes of a regular file, refusing a symbolic link (also one swapped in
 * after the directory was listed) and a file that is not the one `expected` described.
 */
export async function readRegularFile(path: string, expected: Pick<Stats, 'size' | 'mtimeMs' | 'ino' | 'dev'>, limit: number): Promise<Uint8Array> {
  const handle = await open(path, constants.O_RDONLY | NO_FOLLOW)
  try {
    const st = await handle.stat()
    if (!st.isFile()) throw new FileChangedError('not a regular file')
    // Some file systems report no inode (0): compare only what both sides have.
    const sameFile = (st.ino === 0 || expected.ino === 0 || st.ino === expected.ino) && st.dev === expected.dev
    if (!sameFile || st.size !== expected.size || st.mtimeMs !== expected.mtimeMs) throw new FileChangedError('changed since listed')
    const length = Math.min(st.size, limit)
    const buffer = new Uint8Array(length)
    let offset = 0
    while (offset < length) {
      const { bytesRead } = await handle.read(buffer, offset, length - offset, offset)
      if (bytesRead === 0) break
      offset += bytesRead
    }
    // The path, not followed, must still be the same regular file (see above: the Windows check).
    const after = await lstat(path)
    const stillSame = after.isFile() && (after.ino === 0 || st.ino === 0 || after.ino === st.ino) && after.size === st.size && after.mtimeMs === st.mtimeMs
    if (!stillSame) throw new FileChangedError('changed while read')
    return offset === length ? buffer : buffer.subarray(0, offset)
  } finally {
    await handle.close()
  }
}

/** The file-system calls a move makes; tests inject failing ones (EXDEV, EBUSY). */
export interface MoveFs {
  rename: typeof rename
  copyFile: typeof copyFile
  unlink: typeof unlink
}

export interface MoveOptions {
  /** Attempts for a file another program holds open (Windows). */
  attempts?: number
  delayMs?: number
  fs?: Partial<MoveFs>
  /** An import error code: `<name>.reason.txt` is written beside the moved file, before it. */
  reason?: string
}

const BUSY = new Set(['EBUSY', 'EPERM', 'EACCES'])
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

async function retrying<T>(fn: () => Promise<T>, { attempts = 5, delayMs = 200 }: Pick<MoveOptions, 'attempts' | 'delayMs'>): Promise<T> {
  for (let i = 1; ; i++) {
    try {
      return await fn()
    } catch (e) {
      // A file in use on Windows answers EBUSY or EPERM until the other program lets go.
      if (i >= attempts || !BUSY.has(errorCode(e))) throw e
      await sleep(delayMs * i)
    }
  }
}

export function errorCode(e: unknown): string {
  return typeof e === 'object' && e !== null && 'code' in e && typeof e.code === 'string' ? e.code : ''
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path)
    return true
  } catch (e) {
    if (errorCode(e) === 'ENOENT') return false
    throw e
  }
}

/** "statement.ofx", "statement (2).ofx", "statement (3).ofx"… */
function candidateName(name: string, n: number): string {
  if (n === 1) return name
  const ext = extname(name)
  const stem = ext === '' || ext === name ? name : name.slice(0, -ext.length)
  return `${stem} (${n})${ext}`
}

/** The subfolder, created if needed. A symbolic link or a file in its place is refused. */
export async function ensureSubfolder(folder: string, sub: string): Promise<string> {
  const dir = join(folder, sub)
  try {
    await mkdir(dir)
  } catch (e) {
    if (errorCode(e) !== 'EEXIST') throw e
  }
  const st = await lstat(dir)
  if (!st.isDirectory()) throw Object.assign(new Error(`${sub} is not a folder`), { code: 'ENOTDIR' })
  return dir
}

/**
 * Moves `name` from `folder` into `folder/sub`, adding " (2)", " (3)"… to the name rather than
 * overwriting a file already there. Across devices (EXDEV) it copies, then removes the original.
 * Returns the name the file now has.
 */
export async function moveIntoSubfolder(folder: string, name: string, sub: string, options: MoveOptions = {}): Promise<string> {
  const dir = await ensureSubfolder(folder, sub)
  const source = join(folder, name)
  const fs: MoveFs = { rename, copyFile, unlink, ...options.fs }
  for (let n = 1; n <= 1000; n++) {
    const target = candidateName(name, n)
    const dest = join(dir, target)
    if (await exists(dest)) continue
    // The reason is written first, so a failed file never shows in Failed/ without it.
    const reason = options.reason === undefined ? undefined : join(dir, `${target}.reason.txt`)
    if (reason !== undefined && !(await createReason(reason, options.reason as string))) continue
    const undo = async () => {
      if (reason !== undefined) await unlink(reason).catch(() => undefined)
    }
    try {
      await retrying(() => fs.rename(source, dest), options)
    } catch (e) {
      if (errorCode(e) !== 'EXDEV') {
        await undo()
        throw e
      }
      try {
        await fs.copyFile(source, dest, constants.COPYFILE_EXCL)
      } catch (copyError) {
        await undo()
        if (errorCode(copyError) === 'EEXIST') continue
        throw copyError
      }
      await retrying(() => fs.unlink(source), options)
    }
    return target
  }
  throw Object.assign(new Error('no free name'), { code: 'EEXIST' })
}

/** Sentences for the reason file, by import error code. Plain, and never quoting the file. */
const REASONS: Record<string, string> = {
  'format-unknown': 'This is not a statement format Aide reads (OFX, QFX, CAMT.053, QIF or CSV).',
  'format-unsupported': 'This is not a statement format Aide reads (OFX, QFX, CAMT.053, QIF or CSV).',
  'file-empty': 'The file is empty.',
  'file-too-large': 'The file is larger than the 16 MB Aide accepts for one statement.',
  'xml-declaration-refused': 'The file declares a document type or entities, which Aide refuses for safety.',
  'xml-malformed': 'The file is not well-formed XML.',
  'xml-truncated': 'The file ends too early: it may be incomplete.',
  'ofx-malformed': 'The file is not a well-formed OFX statement.',
  'currency-mismatch': 'The statement is in another currency than the account it matched.',
  'account-mismatch': 'The statement names another account than the one it was sent to.',
  'csv-no-valid-rows': 'No row of the file could be read as a dated amount.',
  'csv-header-not-found': 'The file has no header row Aide recognises.',
  'import-failed': 'Something went wrong while saving the transactions; nothing was imported.',
}

function reasonText(code: string): string {
  const sentence = REASONS[code] ?? 'Aide could not import this file.'
  return `Aide could not import this file.\r\nCode: ${code}\r\n${sentence}\r\n`
}

/** Creates the reason file; false when one of that name already exists (it is never overwritten). */
async function createReason(path: string, code: string): Promise<boolean> {
  try {
    await writeFile(path, reasonText(code), { flag: 'wx' })
    return true
  } catch (e) {
    if (errorCode(e) === 'EEXIST') return false
    throw e
  }
}

/** Writes `<name>.reason.txt` in `dir`: the error code and a sentence, nothing from the file. Never overwrites. */
export async function writeReason(dir: string, name: string, code: string): Promise<void> {
  await createReason(join(dir, `${name}.reason.txt`), code)
}
