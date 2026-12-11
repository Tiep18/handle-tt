import { contextBridge, ipcRenderer } from 'electron'
import type { ImportApi } from '../shared/importTypes'

const api: ImportApi = {
  channels: () => ipcRenderer.invoke('import:channels'),
  connect: () => ipcRenderer.invoke('import:connect'),
  preview: () => ipcRenderer.invoke('import:preview'),
  save: (input) => ipcRenderer.invoke('import:save', input),
  queue: () => ipcRenderer.invoke('import:queue'),
  scheduler: () => ipcRenderer.invoke('import:scheduler'),
  setScheduler: (enabled) => ipcRenderer.invoke('import:setScheduler', enabled),
  retryComment: (id) => ipcRenderer.invoke('import:retryComment', id)
}

contextBridge.exposeInMainWorld('api', api)
