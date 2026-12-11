// Sandboxed preload: compiled to CommonJS and may only require 'electron'.
import type { AideBridge, AideBridgeInfo } from '@aide/shared'
import electron = require('electron')

const { contextBridge, ipcRenderer } = electron

// Also spelled out in main-window.ts and import-folder.ts, which this file cannot import.
const info = ipcRenderer.sendSync('aide:bridge') as AideBridgeInfo | null
if (info) {
  const bridge: AideBridge = {
    ...info,
    // No argument: the shell opens the folder the core is set to, never one the page names.
    openImportFolder: () => ipcRenderer.invoke('aide:open-import-folder') as Promise<boolean>,
  }
  contextBridge.exposeInMainWorld('aide', bridge)
}
