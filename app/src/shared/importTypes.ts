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
}
