// The import flow's entry points, for any part of the interface: the Money header, the gap alert,
// the command palette, the empty state (task 6). ImportProvider (components/import) fills it.
import { createContext, useContext } from 'react'
import type { ImportResult, WaitingFile } from '@aide/shared'
import type { WaitingView } from './importFlow'

export interface Importer {
  /** Opens the file picker; the chosen files go through the flow one by one. */
  start: () => void
  /** Imports files the interface already holds (a drop). */
  importFiles: (files: readonly File[]) => void
  /** Opens the flow at the question a file in the import folder is waiting on. */
  openWaiting: (file: WaitingFile) => void
  /** Opens the flow at what a statement attached to an email asks, as the core just answered. */
  openStatement: (statement: { emailId: string; index: number; name: string; result: ImportResult }) => void
  /** The waiting files to list, without those the user left until they change. */
  waiting: WaitingView[]
  /** Every waiting file, as the core lists it. */
  waitingFiles: WaitingFile[]
  /** "Leave it": hides a waiting file until it changes, with undo. */
  leave: (file: WaitingView) => void
  /** The import folder the core watches, once known. */
  folder: string | null
  /** Opens the import folder in the file manager; null outside the desktop app. */
  openFolder: (() => void) | null
}

export const ImporterContext = createContext<Importer | null>(null)

export function useImporter(): Importer {
  const v = useContext(ImporterContext)
  if (!v) throw new Error('useImporter outside ImportProvider')
  return v
}
