// Sandboxed preload for the unlock window: compiled to CommonJS and may only require 'electron'.
import electron = require('electron')

const { contextBridge, ipcRenderer } = electron

contextBridge.exposeInMainWorld('aideUnlock', {
  mode: ipcRenderer.sendSync('aide:unlock-mode') as 'create' | 'enter',
  submit: (passphrase: string) => ipcRenderer.invoke('aide:unlock-submit', passphrase) as Promise<string | null>,
})
