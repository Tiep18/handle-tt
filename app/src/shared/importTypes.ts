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
}
