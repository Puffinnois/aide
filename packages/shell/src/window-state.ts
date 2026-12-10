import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { screen, type BrowserWindow, type Rectangle } from 'electron'

export interface WindowState {
  bounds: Rectangle
  maximized: boolean
}

const FILE_NAME = 'window-state.json'
const DEFAULT_SIZE = { width: 1280, height: 820 }

/** The saved state, or default size when nothing was saved or the saved window would be off every screen. */
export function loadWindowState(dataDir: string): WindowState {
  try {
    const saved = JSON.parse(readFileSync(join(dataDir, FILE_NAME), 'utf8')) as WindowState
    const area = screen.getDisplayMatching(saved.bounds).workArea
    const visible =
      saved.bounds.x < area.x + area.width &&
      saved.bounds.x + saved.bounds.width > area.x &&
      saved.bounds.y < area.y + area.height &&
      saved.bounds.y + saved.bounds.height > area.y
    if (visible) return saved
  } catch {
    // Missing or unreadable state: fall through to the default.
  }
  const { workArea } = screen.getPrimaryDisplay()
  const width = Math.min(DEFAULT_SIZE.width, workArea.width)
  const height = Math.min(DEFAULT_SIZE.height, workArea.height)
  return {
    bounds: {
      width,
      height,
      x: workArea.x + Math.round((workArea.width - width) / 2),
      y: workArea.y + Math.round((workArea.height - height) / 2),
    },
    maximized: false,
  }
}

export function trackWindowState(window: BrowserWindow, dataDir: string): void {
  let timer: NodeJS.Timeout | undefined
  const save = () => {
    if (window.isDestroyed() || window.isMinimized()) return
    const state: WindowState = { bounds: window.getNormalBounds(), maximized: window.isMaximized() }
    writeFileSync(join(dataDir, FILE_NAME), JSON.stringify(state))
  }
  const saveSoon = () => {
    clearTimeout(timer)
    timer = setTimeout(save, 500)
  }
  window.on('resize', saveSoon)
  window.on('move', saveSoon)
  window.on('close', () => {
    clearTimeout(timer)
    save()
  })
}
