// Sandboxed preload: compiled to CommonJS and may only require 'electron'.
import type { AideBridge, AideBridgeInfo } from '@aide/shared'
import electron = require('electron')

const { contextBridge, ipcRenderer } = electron

// Also spelled out in main-window.ts, import-folder.ts, updates.ts and mail-sign-in.ts, which this file cannot import.
const info = ipcRenderer.sendSync('aide:bridge') as AideBridgeInfo | null
if (info) {
  const bridge: AideBridge = {
    ...info,
    // No argument: the shell opens the folder the core is set to, never one the page names.
    openImportFolder: () => ipcRenderer.invoke('aide:open-import-folder') as Promise<boolean>,
    // The update state as the shell sends it; the page validates it (UpdateStatusSchema).
    updateStatus: () => ipcRenderer.invoke('aide:update-status') as Promise<unknown>,
    onUpdateStatus: (listener: (status: unknown) => void) => {
      const forward = (_event: unknown, status: unknown) => listener(status)
      ipcRenderer.on('aide:update-status-changed', forward)
      return () => {
        ipcRenderer.removeListener('aide:update-status-changed', forward)
      }
    },
    // No argument: the shell installs the update it downloaded and checked, nothing the page names.
    installUpdate: () => ipcRenderer.invoke('aide:install-update') as Promise<boolean>,
    // An id, never an address: the shell asks the core for the page and checks it.
    openMailSignIn: (signInId: string) => ipcRenderer.invoke('aide:open-mail-sign-in', signInId) as Promise<boolean>,
  }
  contextBridge.exposeInMainWorld('aide', bridge)
}
