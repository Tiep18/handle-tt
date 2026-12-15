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
  setKeepInTray: (enabled) => ipcRenderer.invoke('import:setKeepInTray', enabled),
  setOpenAtLogin: (enabled) => ipcRenderer.invoke('import:setOpenAtLogin', enabled),
  setNotifications: (enabled) => ipcRenderer.invoke('import:setNotifications', enabled),
  retryComment: (id) => ipcRenderer.invoke('import:retryComment', id),
  resumeInstagram: (id) => ipcRenderer.invoke('import:resumeInstagram', id),
  channelSchedule: (id) => ipcRenderer.invoke('import:channelSchedule', id),
  setChannelSchedule: (id, settings) =>
    ipcRenderer.invoke('import:setChannelSchedule', { id, settings }),
  moveScheduled: (id, scheduledAt) =>
    ipcRenderer.invoke('import:moveScheduled', { id, scheduledAt }),
  cancelScheduled: (id) => ipcRenderer.invoke('import:cancelScheduled', id)
}

contextBridge.exposeInMainWorld('api', api)
