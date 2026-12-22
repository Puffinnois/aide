// The watched folders (spec §7.1 item 1). The import folder: a statement file dropped there is
// imported, then moved to `Imported/` (or `Failed/`, with `<name>.reason.txt` beside it). The
// optional second folder (Downloads): only files that are clearly statements are imported, and
// nothing there is ever moved, renamed or deleted.
//
// Neither folder touches a file that is not a statement: the user may point the import folder at
// a folder holding other things, and moving those would be an action nobody approved (spec §2,
// principle 4). Only names with a statement extension are looked at. In the import folder, .ofx,
// .qfx, .qbo and .qif are statements by name (a broken one goes to Failed/ with the reason); .csv,
// .txt and .xml only when their head reads as one (OFX, QIF, CAMT.053, or a table of dated
// amounts). In the second folder every file must read as one, and a CSV only when a saved or
// shipped profile has its exact header. Anything else is left where it is, read no further than
// that head, and counted as ignored in the status.
//
// A file goes through these steps:
//   seen       listed for the first time, or its size or modification time changed: noted.
//   stable     the same size and time at a later look, at least `settleMs` after it was noted
//              (browsers write under a temporary name and rename, but some write in place).
//   read       queued; files are read and imported one at a time, never through a symbolic link.
//   outcome    imported -> Imported/ (import folder) or remembered (second folder);
//              failed   -> Failed/ with the reason (import folder) or remembered (second folder);
//              needs-profile / needs-input -> waiting: left in place, listed in the status, not
//              read again until the user answers (POST /v1/watch/waiting/:id/import), a profile
//              is saved, the same bytes are uploaded, or the file changes.
//   settled    a file handled and left in place is skipped while its size and time stay the same.
//
// The folders are watched with fs.watch (not recursive) plus a full rescan every `rescanMs`,
// because fs.watch misses events on some platforms and network drives. A missing import folder
// is created (also when it is deleted or renamed while watched); a missing second folder is
// reported and looked for again at each rescan. Nothing here throws to its caller: problems are
// logged as one line and shown in the status.
//
// The second folder remembers what it imported through the import history (the file's SHA-256
// on a succeeded run), so a restart does not import those files again.
import { createHash, randomUUID } from 'node:crypto'
import { watch, type FSWatcher, type Stats } from 'node:fs'
import { lstat, mkdir, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import type { BankProfile, ImportAnswers, ImportResult, WatchFolderRole, WatchFolderStatus, WatchStatus } from '@aide/shared'
import { MAX_STATEMENT_BYTES } from '../parsers/common.js'
import type { ImportInput } from '../service.js'
import { HEAD_BYTES, looksLikeStatement } from './detect.js'
import {
  errorCode,
  FAILED_DIR,
  FileChangedError,
  hasStatementExtension,
  isStatementByName,
  IMPORTED_DIR,
  isIgnoredName,
  moveIntoSubfolder,
  readRegularFile,
} from './files.js'

export interface WatcherTiming {
  /** How long a file must keep its size and time before it is read. Default 2 s. */
  settleMs?: number
  /** The safety-net rescan interval. Default 60 s. */
  rescanMs?: number
  /** Delay between a file-system event and the scan it triggers, to group bursts. Default 100 ms. */
  debounceMs?: number
  /** First delay before retrying a file another program holds (Windows). Default 200 ms. */
  busyRetryMs?: number
}

export interface WatcherDeps {
  importFile(bytes: Uint8Array, input: ImportInput): ImportResult
  /** These bytes were imported before into an account that still exists. */
  alreadyImported(fileHash: string): boolean
  /** The user undid an import of these bytes. The second folder, whose files stay, must not bring it back. */
  wasUndone?(fileHash: string): boolean
  /**
   * These bytes already wait for a profile (a needs-profile run) and no profile was saved since:
   * the answer again, without writing another run. A restart lists such a file as waiting again.
   */
  stillNeedsProfile(bytes: Uint8Array, fileHash: string): Extract<ImportResult, { status: 'needs-profile' }> | undefined
  /** Saved and shipped profiles, for the second folder's CSV check. */
  profiles(): readonly BankProfile[]
  /** UTC ISO timestamp, for a waiting file's `since`. */
  now(): string
  onStatus(status: WatchStatus): void
  log(line: string): void
  maxBytes?: number
  timing?: WatcherTiming
}

export interface WatchConfig {
  enabled: boolean
  importFolder: string
  extraFolder: string | null
}

export type ResolveOutcome =
  | { kind: 'result'; result: ImportResult }
  | { kind: 'not-found' }
  /** The file is gone or changed since it was read: it will be looked at again as a new file. */
  | { kind: 'changed' }
  | { kind: 'error' }

export type WaitingBytes = { kind: 'bytes'; bytes: Uint8Array } | { kind: 'not-found' } | { kind: 'changed' }

type FileStats = Pick<Stats, 'size' | 'mtimeMs' | 'ino' | 'dev'>

interface Folder {
  role: WatchFolderRole
  path: string
  state: WatchFolderStatus['state']
  error: string | null
  handle: FSWatcher | undefined
  handleIno: number | undefined
  /** Files noted but not yet stable. */
  seen: Map<string, { size: number; mtimeMs: number; at: number }>
  /** Files handled and left in place. */
  settled: Map<string, { size: number; mtimeMs: number; ignored: boolean }>
  /** Files queued or being read. */
  busy: Set<string>
  timers: NodeJS.Timeout[]
  settleTimer: NodeJS.Timeout | undefined
  debounceTimer: NodeJS.Timeout | undefined
  retryTimer: NodeJS.Timeout | undefined
  scanning: boolean
  again: boolean
  closed: boolean
}

interface Waiting {
  id: string
  folder: Folder
  name: string
  stats: FileStats
  hash: string
  since: string
  result: Extract<ImportResult, { status: 'needs-profile' | 'needs-input' }>
}

const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

export class FolderWatcher {
  private folders: Folder[] = []
  private readonly waiting = new Map<string, Waiting>()
  private queue: Promise<void> = Promise.resolve()
  private enabled = false
  private stopped = false
  private lastStatus = ''
  private readonly settleMs: number
  private readonly rescanMs: number
  private readonly debounceMs: number
  private readonly busyRetryMs: number
  private readonly maxBytes: number

  constructor(private readonly deps: WatcherDeps) {
    const t = deps.timing ?? {}
    this.settleMs = t.settleMs ?? 2000
    this.rescanMs = t.rescanMs ?? 60_000
    this.debounceMs = t.debounceMs ?? 100
    this.busyRetryMs = t.busyRetryMs ?? 200
    this.maxBytes = deps.maxBytes ?? MAX_STATEMENT_BYTES
  }

  /** Starts, restarts or stops watching per the settings. Waiting files of the old folders are forgotten. */
  configure(config: WatchConfig): void {
    if (this.stopped) return
    this.closeFolders()
    this.waiting.clear()
    this.enabled = config.enabled
    if (config.enabled) {
      this.folders.push(this.open('import', config.importFolder))
      if (config.extraFolder !== null) this.folders.push(this.open('extra', config.extraFolder))
    }
    this.publish()
  }

  /** Stops watching and waits for the file being imported, if any. Nothing touches the database after. */
  async stop(): Promise<void> {
    this.stopped = true
    this.closeFolders()
    await this.queue
  }

  /** Resolves once every queued file has been handled. For tests and the retry route. */
  async idle(): Promise<void> {
    let current: Promise<void>
    do {
      current = this.queue
      await current
    } while (current !== this.queue)
  }

  /** Scans every folder now, as a file-system event would. */
  async scanNow(): Promise<void> {
    await Promise.all(this.folders.map((f) => this.scan(f)))
  }

  status(): WatchStatus {
    if (!this.enabled) return { state: 'off', folders: [], waiting: [] }
    const folders = this.folders.map((f) => ({
      role: f.role,
      path: f.path,
      state: f.state,
      error: f.error,
      ignored: [...f.settled.values()].filter((e) => e.ignored).length,
    }))
    return {
      state: folders.some((f) => f.state !== 'watching') ? 'error' : 'watching',
      folders,
      waiting: [...this.waiting.values()].map((w) => ({ id: w.id, role: w.folder.role, name: w.name, size: w.stats.size, since: w.since, result: w.result })),
    }
  }

  /**
   * Looks at the waiting files again. `imported`: only those whose bytes were since imported
   * some other way (they are then moved or remembered). `profiles`: also imports again the
   * files that needed a profile, now that one was saved. `all`: every waiting file is imported again.
   */
  retryWaiting(reason: 'imported' | 'profiles' | 'all'): Promise<void> {
    const entries = [...this.waiting.values()]
    for (const w of entries) {
      void this.enqueue(async () => {
        if (this.waiting.get(w.id) !== w || w.folder.closed) return
        if (!(await this.unchanged(w))) return
        if (this.deps.alreadyImported(w.hash)) {
          this.waiting.delete(w.id)
          await this.done(w.folder, w.name, w.stats, IMPORTED_DIR)
          this.publish()
          return
        }
        if (reason === 'imported' || (reason === 'profiles' && w.result.status !== 'needs-profile')) return
        const bytes = await this.readWaiting(w)
        if (bytes !== undefined) await this.importBytes(w.folder, w.name, w.stats, bytes, w.hash, {}, w.id)
      })
    }
    return this.idle()
  }

  /** Imports a waiting file with the user's answers. */
  async resolveWaiting(id: string, answers: ImportAnswers): Promise<ResolveOutcome> {
    let outcome: ResolveOutcome = { kind: 'not-found' }
    await this.enqueue(async () => {
      const w = this.waiting.get(id)
      if (w === undefined || w.folder.closed) return
      const bytes = (await this.unchanged(w)) ? await this.readWaiting(w) : undefined
      if (bytes === undefined) {
        outcome = { kind: 'changed' }
        return
      }
      const result = await this.importBytes(w.folder, w.name, w.stats, bytes, w.hash, answers, w.id)
      outcome = result === undefined ? { kind: 'error' } : { kind: 'result', result }
    })
    return outcome
  }

  /**
   * A waiting file's bytes, to preview it with an edited profile; nothing is imported. Read in
   * the queue, so never while the same file is being imported or moved.
   */
  async waitingBytes(id: string): Promise<WaitingBytes> {
    let outcome: WaitingBytes = { kind: 'not-found' }
    await this.enqueue(async () => {
      const w = this.waiting.get(id)
      if (w === undefined || w.folder.closed) return
      const bytes = (await this.unchanged(w)) ? await this.readWaiting(w) : undefined
      outcome = bytes === undefined ? { kind: 'changed' } : { kind: 'bytes', bytes }
    })
    return outcome
  }

  // Folders

  private open(role: WatchFolderRole, path: string): Folder {
    const folder: Folder = {
      role,
      path,
      state: 'watching',
      error: null,
      handle: undefined,
      handleIno: undefined,
      seen: new Map(),
      settled: new Map(),
      busy: new Set(),
      timers: [],
      settleTimer: undefined,
      debounceTimer: undefined,
      retryTimer: undefined,
      scanning: false,
      again: false,
      closed: false,
    }
    const rescan = setInterval(() => void this.scan(folder), this.rescanMs)
    rescan.unref()
    folder.timers.push(rescan)
    void this.scan(folder)
    return folder
  }

  private closeFolders(): void {
    for (const f of this.folders) {
      f.closed = true
      for (const t of f.timers) clearInterval(t)
      clearTimeout(f.settleTimer)
      clearTimeout(f.debounceTimer)
      clearTimeout(f.retryTimer)
      this.closeHandle(f)
    }
    this.folders = []
  }

  private closeHandle(f: Folder): void {
    f.handle?.close()
    f.handle = undefined
    f.handleIno = undefined
  }

  private watchFolder(f: Folder, ino: number): void {
    this.closeHandle(f)
    try {
      const handle = watch(f.path, { persistent: false }, () => this.soon(f))
      handle.on('error', () => {
        // The folder was deleted, renamed or unmounted: the next scan finds out which.
        if (f.handle === handle) this.closeHandle(f)
        this.soon(f)
      })
      f.handle = handle
      f.handleIno = ino
      if (f.error === 'watch-unavailable') f.error = null
    } catch {
      // No events here (inotify limit, some network drives): the rescan still finds the files.
      f.error = 'watch-unavailable'
    }
  }

  /** A scan shortly, grouping a burst of events into one. */
  private soon(f: Folder): void {
    if (f.closed || f.debounceTimer !== undefined) return
    f.debounceTimer = setTimeout(() => {
      f.debounceTimer = undefined
      void this.scan(f)
    }, this.debounceMs)
    f.debounceTimer.unref()
  }

  private scan(f: Folder): Promise<void> {
    if (f.closed || this.stopped) return Promise.resolve()
    if (f.scanning) {
      f.again = true
      return Promise.resolve()
    }
    f.scanning = true
    return this.scanOnce(f)
      .catch((e: unknown) => {
        // Let go of the folder: on Windows a folder deleted while watched stays "delete pending"
        // (listed, but every open fails with EPERM) until the last handle on it closes, ours
        // included. The next look then finds it gone and recreates it, or finds it readable again.
        this.closeHandle(f)
        if (f.error !== 'unreadable') this.deps.log(`watch: scan failed (${errorCode(e) || 'error'})`)
        this.setState(f, 'error', 'unreadable')
        this.retryLater(f)
      })
      .finally(() => {
        f.scanning = false
        if (f.again && !f.closed) {
          f.again = false
          void this.scan(f)
        }
        this.publish()
      })
  }

  private async scanOnce(f: Folder): Promise<void> {
    let dir: Stats
    try {
      dir = await stat(f.path)
    } catch (e) {
      if (errorCode(e) !== 'ENOENT') {
        this.closeHandle(f)
        this.setState(f, 'error', 'unreadable')
        this.retryLater(f)
        return
      }
      if (f.role === 'extra') {
        this.closeHandle(f)
        this.setState(f, 'missing', 'folder-missing')
        return
      }
      // The import folder is Aide's own: created on first use, and again if it disappears.
      await mkdir(f.path, { recursive: true })
      dir = await stat(f.path)
    }
    if (f.closed) return
    if (!dir.isDirectory()) {
      this.closeHandle(f)
      this.setState(f, 'error', 'not-a-directory')
      return
    }
    if (f.handle === undefined || f.handleIno !== dir.ino) this.watchFolder(f, dir.ino)
    const entries = await readdir(f.path, { withFileTypes: true })
    if (f.closed) return
    // Readable again: a past folder problem is over. A failed move stays reported until a move works.
    const error = f.handle === undefined ? 'watch-unavailable' : f.error === 'move-failed' ? 'move-failed' : null
    this.setState(f, 'watching', error)

    const present = new Set<string>()
    const at = performance.now()
    let unstable = false
    for (const entry of entries) {
      // Directories (Imported/, Failed/ among them) and symbolic links are skipped: isFile() is
      // false for a link, whatever it points to.
      if (!entry.isFile() || isIgnoredName(entry.name)) continue
      const name = entry.name
      present.add(name)
      if (f.busy.has(name)) continue
      let st: Stats
      try {
        st = await lstat(join(f.path, name))
      } catch {
        continue
      }
      if (f.closed) return
      if (!st.isFile()) continue
      const settled = f.settled.get(name)
      if (settled !== undefined) {
        if (settled.size === st.size && settled.mtimeMs === st.mtimeMs) continue
        f.settled.delete(name)
        this.dropWaiting(f, name)
      }
      const seen = f.seen.get(name)
      if (seen === undefined || seen.size !== st.size || seen.mtimeMs !== st.mtimeMs) {
        f.seen.set(name, { size: st.size, mtimeMs: st.mtimeMs, at })
        unstable = true
        continue
      }
      if (at - seen.at < this.settleMs) {
        unstable = true
        continue
      }
      f.seen.delete(name)
      if (st.size === 0) {
        // Nothing to read yet; a placeholder that later fills is looked at again.
        this.settle(f, name, st)
        continue
      }
      f.busy.add(name)
      void this.enqueue(async () => {
        try {
          await this.handleFile(f, name, st)
        } finally {
          f.busy.delete(name)
        }
      })
    }
    for (const name of [...f.seen.keys()]) if (!present.has(name)) f.seen.delete(name)
    for (const name of [...f.settled.keys()]) {
      if (!present.has(name)) {
        f.settled.delete(name)
        this.dropWaiting(f, name)
      }
    }
    if (unstable) this.settleLater(f)
  }

  /** Looks again soon after a failed scan, without waiting for the full rescan interval. */
  private retryLater(f: Folder): void {
    if (f.closed || f.retryTimer !== undefined) return
    f.retryTimer = setTimeout(() => {
      f.retryTimer = undefined
      void this.scan(f)
    }, Math.min(this.rescanMs, 1000))
    f.retryTimer.unref()
  }

  /** Looks again once the newest noted file could be stable. */
  private settleLater(f: Folder): void {
    clearTimeout(f.settleTimer)
    f.settleTimer = setTimeout(() => {
      f.settleTimer = undefined
      void this.scan(f)
    }, this.settleMs + 10)
    f.settleTimer.unref()
  }

  private setState(f: Folder, state: WatchFolderStatus['state'], error: string | null): void {
    f.state = state
    f.error = error
  }

  // Files

  private enqueue(job: () => Promise<void>): Promise<void> {
    const next = this.queue.then(async () => {
      if (this.stopped) return
      try {
        await job()
      } catch (e) {
        this.deps.log(`watch: a file could not be handled (${errorCode(e) || (e instanceof Error ? e.name : 'error')})`)
      }
    })
    this.queue = next
    return next
  }

  private async handleFile(f: Folder, name: string, listed: Stats): Promise<void> {
    if (f.closed || this.stopped) return
    const path = join(f.path, name)
    let st: Stats
    try {
      st = await lstat(path)
    } catch {
      return
    }
    // Changed while queued: the next scan notes it again.
    if (!st.isFile() || st.size !== listed.size || st.mtimeMs !== listed.mtimeMs) return

    // Not a statement by name: left alone, never opened.
    if (!hasStatementExtension(name)) return this.ignore(f, name, st)
    const byName = f.role === 'import' && isStatementByName(name)
    if (!byName) {
      // Read no further than the head to decide; a file that does not read as a statement stays put.
      const head = await this.read(f, name, st, HEAD_BYTES)
      if (head === undefined) return
      const strict = f.role === 'extra'
      if (!looksLikeStatement(head, st.size <= HEAD_BYTES, this.deps.profiles(), strict ? 'exact-profile' : 'any-table')) return this.ignore(f, name, st)
    }
    if (st.size > this.maxBytes) {
      if (f.role === 'extra') return this.ignore(f, name, st)
      this.deps.log('watch: file over the size limit, moved to Failed')
      return this.done(f, name, st, FAILED_DIR, 'file-too-large')
    }

    const bytes = await this.read(f, name, st, this.maxBytes)
    if (bytes === undefined || f.closed || this.stopped) return
    const hash = sha256(bytes)
    if (f.role === 'extra' && (this.deps.alreadyImported(hash) || this.deps.wasUndone?.(hash) === true)) return this.settle(f, name, st)
    const pending = this.deps.stillNeedsProfile(bytes, hash)
    if (pending !== undefined) {
      this.wait(f, name, st, hash, pending, randomUUID())
      this.publish()
      return
    }
    await this.importBytes(f, name, st, bytes, hash, {})
  }

  private async read(f: Folder, name: string, st: FileStats, limit: number): Promise<Uint8Array | undefined> {
    try {
      return await readRegularFile(join(f.path, name), st, limit)
    } catch (e) {
      if (!(e instanceof FileChangedError) && errorCode(e) !== 'ENOENT') {
        // Unreadable (permissions, a link swapped in): left alone until it changes.
        this.settle(f, name, st)
        this.deps.log(`watch: file unreadable (${errorCode(e) || 'error'})`)
      }
      return undefined
    }
  }

  private async importBytes(
    f: Folder,
    name: string,
    st: FileStats,
    bytes: Uint8Array,
    hash: string,
    answers: ImportAnswers,
    waitingId?: string,
  ): Promise<ImportResult | undefined> {
    if (f.closed || this.stopped) return undefined
    const id = waitingId ?? randomUUID()
    let result: ImportResult
    try {
      result = this.deps.importFile(bytes, { source: 'watched-folder', filename: name, answers })
    } catch (e) {
      // The database failed, not the file: leave it where it is until it changes.
      this.settle(f, name, st)
      this.deps.log(`watch: import failed (${e instanceof Error ? e.name : 'error'})`)
      return undefined
    }
    if (result.status === 'needs-profile' || result.status === 'needs-input') {
      this.wait(f, name, st, hash, result, id)
    } else {
      this.waiting.delete(id)
      if (result.status === 'imported') {
        this.deps.log(`watch: file imported (${result.run.newCount} new)`)
        await this.done(f, name, st, IMPORTED_DIR)
      } else {
        this.deps.log(`watch: file failed (${result.error.code})`)
        await this.done(f, name, st, FAILED_DIR, result.error.code)
      }
    }
    this.publish()
    return result
  }

  /** Moves a handled file out of the import folder; in the second folder, only remembers it. */
  private async done(f: Folder, name: string, st: FileStats, sub: string, reason?: string): Promise<void> {
    if (f.role === 'extra') return this.settle(f, name, st)
    try {
      await moveIntoSubfolder(f.path, name, sub, { delayMs: this.busyRetryMs, ...(reason === undefined ? {} : { reason }) })
      f.settled.delete(name)
      f.seen.delete(name)
      if (f.error === 'move-failed') f.error = null
    } catch (e) {
      // Left in place and not imported again until it changes; the status says so.
      this.settle(f, name, st)
      f.error = 'move-failed'
      this.deps.log(`watch: file could not be moved (${errorCode(e) || 'error'})`)
    }
  }

  private settle(f: Folder, name: string, st: FileStats): void {
    f.seen.delete(name)
    f.settled.set(name, { size: st.size, mtimeMs: st.mtimeMs, ignored: false })
  }

  /** Not a statement: left exactly where it is, and counted in the status. */
  private ignore(f: Folder, name: string, st: FileStats): void {
    f.seen.delete(name)
    f.settled.set(name, { size: st.size, mtimeMs: st.mtimeMs, ignored: true })
    this.publish()
  }

  private wait(f: Folder, name: string, st: FileStats, hash: string, result: Waiting['result'], id: string): void {
    this.waiting.set(id, { id, folder: f, name, stats: st, hash, since: this.waiting.get(id)?.since ?? this.deps.now(), result })
    this.settle(f, name, st)
    this.deps.log(`watch: file waiting (${result.status})`)
  }

  private dropWaiting(f: Folder, name: string): void {
    for (const [id, w] of this.waiting) if (w.folder === f && w.name === name) this.waiting.delete(id)
  }

  /** The waiting file is still the one that was read; if not, it is forgotten and noted again as new. */
  private async unchanged(w: Waiting): Promise<boolean> {
    try {
      const st = await lstat(join(w.folder.path, w.name))
      if (st.isFile() && st.size === w.stats.size && st.mtimeMs === w.stats.mtimeMs) return true
    } catch {
      // gone
    }
    this.forget(w)
    return false
  }

  private async readWaiting(w: Waiting): Promise<Uint8Array | undefined> {
    try {
      const bytes = await readRegularFile(join(w.folder.path, w.name), w.stats, this.maxBytes)
      if (sha256(bytes) === w.hash) return bytes
    } catch {
      // gone or changed
    }
    this.forget(w)
    return undefined
  }

  private forget(w: Waiting): void {
    this.waiting.delete(w.id)
    w.folder.settled.delete(w.name)
    this.publish()
    this.soon(w.folder)
  }

  private publish(): void {
    const status = this.status()
    const text = JSON.stringify(status)
    if (text === this.lastStatus) return
    this.lastStatus = text
    if (this.stopped) return
    try {
      this.deps.onStatus(status)
    } catch {
      // A listener's failure is not the watcher's.
    }
  }
}
