// The watched folders (spec §7.1 item 1): settings, the watcher, and its file-system steps.
export { HEAD_BYTES, looksLikeStatement } from './detect.js'
export { FAILED_DIR, hasStatementExtension, IMPORTED_DIR, isIgnoredName, moveIntoSubfolder, writeReason } from './files.js'
export { checkFolder, checkImportSettingsPatch, ImportSettingsStore, type FolderCheck } from './settings.js'
export { FolderWatcher, type ResolveOutcome, type WaitingBytes, type WatchConfig, type WatcherDeps, type WatcherTiming } from './watcher.js'
export { WatchController, type WatchControllerOptions } from './controller.js'
