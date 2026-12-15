export interface Channel {
  id: string
  name: string
  platform: 'facebook' | 'instagram'
}

export interface ImportRow {
  rowNumber: number
  filename: string
  videoPath: string | null
  caption: string
  comment: string
  error: string | null
  warning: string | null
}

export interface ImportPreview {
  id: string
  rows: ImportRow[]
}

export interface QueueItem {
  id: number
  channelId: string
  videoPath: string
  caption: string
  comment: string
  scheduledAt: string
  locked: boolean
  state: QueueState
  remotePostId: string | null
  remoteCommentId: string | null
  error: string | null
}

export type QueueState =
  | 'scheduled'
  | 'publishing'
  | 'comment_pending'
  | 'commenting'
  | 'completed'
  | 'comment_failed'
  | 'review'
  | 'comment_review'
  | 'cancelled'

export interface ChannelSchedule {
  weekdays: number[]
  times: string[]
  paused: boolean
}

export interface SchedulerSettings {
  enabled: boolean
  connectedChannels: number
  trayAvailable: boolean
  keepInTray: boolean
  loginAvailable: boolean
  openAtLogin: boolean
  notifications: boolean
}

export interface ImportApi {
  channels(): Promise<Channel[]>
  connect(): Promise<Channel[]>
  preview(): Promise<ImportPreview | null>
  save(input: {
    id: string
    acceptWarnings: boolean
    rows: { rowNumber: number; channelIds: string[] }[]
  }): Promise<number>
  queue(): Promise<QueueItem[]>
  scheduler(): Promise<SchedulerSettings>
  setScheduler(enabled: boolean): Promise<SchedulerSettings>
  setKeepInTray(enabled: boolean): Promise<SchedulerSettings>
  setOpenAtLogin(enabled: boolean): Promise<SchedulerSettings>
  setNotifications(enabled: boolean): Promise<SchedulerSettings>
  retryComment(id: number): Promise<void>
  resumeInstagram(id: number): Promise<string>
  channelSchedule(id: string): Promise<ChannelSchedule>
  setChannelSchedule(id: string, settings: ChannelSchedule): Promise<ChannelSchedule>
  moveScheduled(id: number, scheduledAt: string): Promise<void>
  cancelScheduled(id: number): Promise<void>
}

export function instagramUploadContainer(error: string | null): string | undefined {
  return error?.match(
    /https:\/\/rupload\.facebook\.com\/ig-api-upload\/v\d+\.\d+\/(\d+)(?=[:\s]|$)/
  )?.[1]
}
