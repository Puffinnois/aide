import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import type { CsvProfile, ImportAnswers, WaitingFile } from '@aide/shared'
import '../../styles/import.css'
import { CoreError } from '../../lib/core'
import { useCore } from '../../lib/coreContext'
import { ImporterContext, type Importer } from '../../lib/importer'
import {
  bankNameAnswer,
  checkFileBeforeUpload,
  importProblem,
  mergeAnswers,
  stepFromResult,
  waitingKey,
  waitingViews,
  type ImportStep,
  type ProfileChoices,
  type WaitingView,
} from '../../lib/importFlow'
import { moneyKeys, useImportSettings, useWatch } from '../../lib/queries'
import { showToast } from '../ui/toastStore'
import { DropTarget } from './DropTarget'
import { ImportDialog, type ImportFlow } from './ImportDialog'

const LEFT_KEY = 'aide.import.left'
/** What the picker offers first; any file can still be chosen, and the core says what it is. */
const ACCEPT = '.csv,.ofx,.qfx,.qif,.xml,.txt,.tsv'

function loadLeft(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(LEFT_KEY) ?? '[]')
    return new Set(Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : [])
  } catch {
    return new Set()
  }
}

function saveLeft(left: ReadonlySet<string>): void {
  try {
    localStorage.setItem(LEFT_KEY, JSON.stringify([...left]))
  } catch {
    // Storage full or refused: the choice lasts until the window reloads.
  }
}

const hasFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false

/**
 * The import flow for the whole window (design: stage-2/Import.dc.html): the drop target, the
 * file picker, the dialog that walks a file through the core's questions, and the files waiting
 * in the import folder. Each file is read in the renderer and sent to the core's upload route;
 * a waiting file, or a statement attached to an email, is answered through its own route. Nothing is written until the core imports.
 */
export function ImportProvider({ onSeeMoney, children }: { onSeeMoney: () => void; children: ReactNode }) {
  const { t } = useTranslation()
  const { client, connection } = useCore()
  const qc = useQueryClient()
  const watch = useWatch()
  const importSettings = useImportSettings()
  const [flow, setFlow] = useState<ImportFlow | null>(null)
  const [queue, setQueue] = useState<File[]>([])
  const [left, setLeft] = useState(loadLeft)
  const [dragCount, setDragCount] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  // Bumped whenever the dialog closes or another file starts: a late answer for an earlier one is dropped.
  const runId = useRef(0)

  const send = useCallback(
    async (current: ImportFlow, answers: ImportAnswers, back: ImportStep | null) => {
      const id = ++runId.current
      setFlow({ ...current, answers, step: { kind: 'working' }, back })
      let step: ImportStep
      try {
        if (!client || connection.kind !== 'connected') throw new CoreError('unreachable', 'No core connection')
        const hasAnswers = Object.keys(answers).length > 0
        const name = current.name.trim().slice(0, 255)
        const result =
          current.source.kind === 'upload'
            ? await client.uploadImport(current.source.file, { ...(name !== '' && { filename: name }), ...(hasAnswers && { answers }) })
            : current.source.kind === 'waiting'
              ? await client.importWaiting(current.source.id, answers)
              : await client.importStatement(current.source.emailId, current.source.index, { answers })
        step = stepFromResult(result)
        if (result.status === 'imported') void qc.invalidateQueries({ queryKey: moneyKeys.all })
      } catch (err) {
        const code = err instanceof CoreError ? err.code : 'unknown'
        step = { kind: 'failed', problem: importProblem(code), code }
      }
      if (runId.current !== id) return
      setFlow((f) => f && { ...f, step })
    },
    [client, connection.kind, qc],
  )

  const begin = useCallback(
    (file: File) => {
      const fresh: ImportFlow = { name: file.name, source: { kind: 'upload', file }, answers: {}, step: { kind: 'working' }, back: null }
      const id = ++runId.current
      const refused = checkFileBeforeUpload(file.size)
      if (refused) {
        setFlow({ ...fresh, step: refused })
        return
      }
      setFlow(fresh)
      // Read once: every answer re-sends these bytes, even if the file on disk changes meanwhile.
      file.arrayBuffer().then(
        (bytes) => {
          if (runId.current === id) void send({ ...fresh, source: { kind: 'upload', file: new Blob([bytes]) } }, {}, null)
        },
        () => {
          if (runId.current === id) setFlow({ ...fresh, step: { kind: 'failed', problem: 'failed', code: 'file-unreadable' } })
        },
      )
    },
    [send],
  )

  const importFiles = useCallback(
    (files: readonly File[]) => {
      if (files.length === 0) return
      const busy = flow !== null && flow.step.kind !== 'done' && flow.step.kind !== 'failed'
      if (busy) {
        setQueue((q) => [...q, ...files])
        return
      }
      const [first, ...rest] = files
      setQueue(rest)
      if (first) begin(first)
    },
    [flow, begin],
  )

  const start = useCallback(() => input.current?.click(), [])

  const openWaiting = useCallback((file: WaitingFile) => {
    runId.current++
    setFlow({ name: file.name, source: { kind: 'waiting', id: file.id }, answers: {}, step: stepFromResult(file.result), back: null })
  }, [])

  const openStatement = useCallback<Importer['openStatement']>(({ emailId, index, name, result }) => {
    runId.current++
    setFlow({ name, source: { kind: 'email', emailId, index }, answers: {}, step: stepFromResult(result), back: null })
  }, [])

  const close = useCallback(() => {
    runId.current++
    setFlow(null)
    setQueue([])
  }, [])

  // The whole window is a drop target while files are dragged over it. Dropped files are always
  // taken here, so the window never navigates to them.
  const latestImport = useRef(importFiles)
  useEffect(() => {
    latestImport.current = importFiles
  })
  useEffect(() => {
    let depth = 0
    const enter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth++
      const items = e.dataTransfer ? [...e.dataTransfer.items].filter((i) => i.kind === 'file').length : 0
      setDragCount(Math.max(1, items))
    }
    const over = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    }
    const leave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth = Math.max(0, depth - 1)
      if (depth === 0) setDragCount(0)
    }
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setDragCount(0)
      latestImport.current([...(e.dataTransfer?.files ?? [])])
    }
    window.addEventListener('dragenter', enter)
    window.addEventListener('dragover', over)
    window.addEventListener('dragleave', leave)
    window.addEventListener('drop', drop)
    return () => {
      window.removeEventListener('dragenter', enter)
      window.removeEventListener('dragover', over)
      window.removeEventListener('dragleave', leave)
      window.removeEventListener('drop', drop)
    }
  }, [])

  const waitingFiles = useMemo(() => watch.data?.waiting ?? [], [watch.data])
  const waiting = useMemo(() => waitingViews(waitingFiles, left), [waitingFiles, left])

  // Saving "Leave it" also forgets the files no longer waiting, so the stored list does not grow.
  const present = useRef<Set<string>>(new Set())
  useEffect(() => {
    present.current = new Set(waitingFiles.map(waitingKey))
  }, [waitingFiles])
  const setLeftAndSave = useCallback((fn: (s: Set<string>) => Set<string>) => {
    setLeft((current) => {
      const next = new Set([...fn(new Set(current))].filter((k) => present.current.has(k)))
      saveLeft(next)
      return next
    })
  }, [])

  const leave = useCallback(
    (file: WaitingView) => {
      setLeftAndSave((s) => s.add(file.key))
      showToast({
        message: t('import.waiting.left', { name: file.name }),
        undo: () =>
          setLeftAndSave((s) => {
            s.delete(file.key)
            return s
          }),
      })
    },
    [setLeftAndSave, t],
  )

  const bridge = typeof window === 'undefined' ? undefined : window.aide
  const openFolder = useMemo(() => {
    const open = bridge?.openImportFolder
    if (!open) return null
    return () => {
      void open().then((ok) => {
        if (!ok) showToast({ message: t('import.folderFailed') })
      })
    }
  }, [bridge, t])

  const value = useMemo<Importer>(
    () => ({ start, importFiles, openWaiting, openStatement, waiting, waitingFiles, leave, folder: importSettings.data?.folder ?? null, openFolder }),
    [start, importFiles, openWaiting, openStatement, waiting, waitingFiles, leave, importSettings.data?.folder, openFolder],
  )

  const next = queue[0] ?? null
  return (
    <ImporterContext.Provider value={value}>
      {children}
      <input
        ref={input}
        type="file"
        multiple
        accept={ACCEPT}
        className="visually-hidden"
        tabIndex={-1}
        aria-label={t('import.fileLabel')}
        onChange={(e) => {
          const files = [...(e.currentTarget.files ?? [])]
          e.currentTarget.value = ''
          importFiles(files)
        }}
      />
      <DropTarget count={dragCount} />
      <ImportDialog
        flow={flow}
        nextName={next?.name ?? null}
        onClose={close}
        onConfirmProfile={(profile: CsvProfile, choices: ProfileChoices) => {
          if (!flow || flow.step.kind !== 'profile') return
          // Coming back to the columns from a later question shows what was chosen, not the proposal.
          const bank = bankNameAnswer(choices.bankName)
          void send(flow, { profile: { profile, ...bank } }, { ...flow.step, choices })
        }}
        onUseProfile={(profileId: string) => {
          if (!flow || flow.step.kind !== 'profile') return
          // A later question (the currency) can still go back to the columns.
          void send(flow, { profileId }, flow.step)
        }}
        onAnswer={(answers: ImportAnswers) => {
          if (!flow) return
          void send(flow, mergeAnswers(flow.answers, answers), flow.back)
        }}
        onBack={() => {
          if (!flow?.back) return
          runId.current++
          setFlow({ ...flow, step: flow.back, answers: {}, back: null })
        }}
        onAnother={() => {
          close()
          start()
        }}
        onNext={() => {
          if (!next) return
          setQueue((q) => q.slice(1))
          begin(next)
        }}
        onSeeMoney={() => {
          close()
          onSeeMoney()
        }}
      />
    </ImporterContext.Provider>
  )
}
