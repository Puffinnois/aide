// Ties the watched folders to the settings and the money service: starts the watcher with the
// stored settings, restarts it when they change, retries waiting files when the service says
// they may now import, and announces the watcher's status.
import type { CoreEvent, CsvPreviewRequest, CsvPreviewResult, ImportAnswers, ImportSettings, ImportSettingsPatch, WatchStatus } from '@aide/shared'
import type { Clock } from '../../clock.js'
import type { Db } from '../../db/open.js'
import type { MoneyService } from '../service.js'
import { checkImportSettingsPatch, ImportSettingsStore, type FolderRefusal } from './settings.js'
import { FolderWatcher, type ResolveOutcome, type WatcherTiming } from './watcher.js'

export interface WatchControllerOptions {
  db: Db
  money: MoneyService
  clock: Clock
  /** Refused as a watched folder, with everything inside or around it. */
  dataDir: string
  /** The import folder while the user has not chosen one. */
  defaultFolder: string
  /** The user's Downloads folder, offered as the second folder. */
  downloadsFolder?: string | null
  /** False: never watch, whatever the settings say (tests, or a core without a file system to watch). */
  allowed: boolean
  timing?: WatcherTiming
  emit: (event: CoreEvent) => void
  log: (line: string) => void
}

export class WatchController {
  private readonly store: ImportSettingsStore
  private readonly watcher: FolderWatcher
  private readonly unsubscribe: () => void

  constructor(private readonly options: WatchControllerOptions) {
    const { money, clock } = options
    this.store = new ImportSettingsStore(options.db, options.defaultFolder, options.downloadsFolder ?? null)
    this.watcher = new FolderWatcher({
      importFile: (bytes, input) => money.importFile(bytes, input),
      alreadyImported: (hash) => money.alreadyImported(hash),
      wasUndone: (hash) => money.wasUndone(hash),
      stillNeedsProfile: (bytes, hash) => money.stillNeedsProfile(bytes, hash),
      profiles: () => money.stores.bankProfiles.list(),
      now: () => clock.now(),
      onStatus: (watch) => options.emit({ type: 'watch.changed', watch }),
      log: options.log,
      ...(options.timing === undefined ? {} : { timing: options.timing }),
    })
    this.unsubscribe = money.onResolvable((reason) => void this.watcher.retryWaiting(reason))
  }

  start(): void {
    this.apply(this.store.get())
  }

  settings(): ImportSettings {
    return this.store.get()
  }

  updateSettings(patch: ImportSettingsPatch): { ok: true; settings: ImportSettings } | FolderRefusal {
    const checked = checkImportSettingsPatch(patch, this.store.get(), this.options.defaultFolder, this.options.dataDir)
    if (!checked.ok) return checked
    const before = this.store.get()
    const settings = this.store.update(checked.patch, this.options.clock.now())
    if (JSON.stringify(before) !== JSON.stringify(settings)) {
      this.options.emit({ type: 'import-settings.changed', importSettings: settings })
      this.apply(settings)
    }
    return { ok: true, settings }
  }

  status(): WatchStatus {
    return this.watcher.status()
  }

  /** Scans the folders and imports every waiting file again. Resolves once that is done. */
  async retry(): Promise<WatchStatus> {
    await this.watcher.scanNow()
    await this.watcher.retryWaiting('all')
    return this.watcher.status()
  }

  resolve(id: string, answers: ImportAnswers): Promise<ResolveOutcome> {
    return this.watcher.resolveWaiting(id, answers)
  }

  /** A waiting file read with an edited profile, for the column check. Nothing is imported or moved. */
  async preview(id: string, request: CsvPreviewRequest): Promise<{ kind: 'result'; result: CsvPreviewResult } | { kind: 'not-found' } | { kind: 'changed' }> {
    const read = await this.watcher.waitingBytes(id)
    if (read.kind !== 'bytes') return read
    return { kind: 'result', result: this.options.money.previewCsv(read.bytes, request) }
  }

  /** For tests: resolves once queued files are handled. */
  idle(): Promise<void> {
    return this.watcher.idle()
  }

  async stop(): Promise<void> {
    this.unsubscribe()
    await this.watcher.stop()
  }

  private apply(settings: ImportSettings): void {
    this.watcher.configure({ enabled: this.options.allowed && settings.watch, importFolder: settings.folder, extraFolder: settings.extraFolder })
  }
}
