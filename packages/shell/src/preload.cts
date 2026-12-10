// Sandboxed preload: compiled to CommonJS and may only require 'electron'.
import type { AideBridge } from '@aide/shared'
import electron = require('electron')

const { contextBridge, ipcRenderer } = electron

const bridge = ipcRenderer.sendSync('aide:bridge') as AideBridge | null
if (bridge) contextBridge.exposeInMainWorld('aide', bridge)
