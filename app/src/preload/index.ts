import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { ImportApi, UpdateScheduledInput } from '../shared/importTypes'

const api: ImportApi = {
  channels: () => ipcRenderer.invoke('import:channels'),
  connections: () => ipcRenderer.invoke('import:connections'),
  connect: () => ipcRenderer.invoke('import:connect'),
  connectAccount: (config) => ipcRenderer.invoke('import:connectAccount', config),
  connectYoutubeAccount: (config) => ipcRenderer.invoke('import:connectYoutubeAccount', config),
  reconnectConnection: (connectionId) =>
    ipcRenderer.invoke('import:reconnectConnection', connectionId),
  disconnectConnection: (connectionId) =>
    ipcRenderer.invoke('import:disconnectConnection', connectionId),
  setChannelEnabled: (channelId, enabled) =>
    ipcRenderer.invoke('import:setChannelEnabled', { channelId, enabled }),
  setChannelYoutubeOptions: (channelId, options) =>
    ipcRenderer.invoke('import:setChannelYoutubeOptions', { channelId, options }),
  appSettings: () => ipcRenderer.invoke('import:appSettings'),
  updateAppSettings: (patch) => ipcRenderer.invoke('import:updateAppSettings', patch),
  auditEvents: (filter) => ipcRenderer.invoke('import:auditEvents', filter),
  preview: (preferredChannelId) => ipcRenderer.invoke('import:preview', preferredChannelId),
  previewFile: (file, preferredChannelId) =>
    ipcRenderer.invoke('import:previewPath', {
      filePath: webUtils.getPathForFile(file as Parameters<typeof webUtils.getPathForFile>[0]),
      preferredChannelId
    }),
  save: (input) => ipcRenderer.invoke('import:save', input),
  queue: () => ipcRenderer.invoke('import:queue'),
  updateScheduled: (id, input: UpdateScheduledInput) =>
    ipcRenderer.invoke('import:updateScheduled', {
      id,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.tags !== undefined ? { tags: input.tags } : {}),
      ...(input.caption !== undefined ? { caption: input.caption } : {}),
      comment: input.comment
    }),
  unlockScheduled: (id) => ipcRenderer.invoke('import:unlockScheduled', id),
  requeueReview: (id) => ipcRenderer.invoke('import:requeueReview', id),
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
  applyScheduleBulk: (input) => ipcRenderer.invoke('import:applyScheduleBulk', input),
  moveScheduled: (id, scheduledAt) =>
    ipcRenderer.invoke('import:moveScheduled', { id, scheduledAt }),
  cancelScheduled: (id) => ipcRenderer.invoke('import:cancelScheduled', id),
  cancelBulk: (ids) => ipcRenderer.invoke('import:cancelBulk', ids),
  requeueReviewBulk: (ids) => ipcRenderer.invoke('import:requeueReviewBulk', ids),
  reorderChannelItem: (id, direction) =>
    ipcRenderer.invoke('import:reorderChannelItem', { id, direction }),
  shuffleChannelQueue: (channelId) => ipcRenderer.invoke('import:shuffleChannelQueue', channelId)
}

contextBridge.exposeInMainWorld('api', api)
