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
  retryComment(id: number): Promise<void>
  channelSchedule(id: string): Promise<ChannelSchedule>
  setChannelSchedule(id: string, settings: ChannelSchedule): Promise<ChannelSchedule>
  moveScheduled(id: number, scheduledAt: string): Promise<void>
  cancelScheduled(id: number): Promise<void>
}
