export type PlatformProvider = 'meta' | 'youtube'

export type ChannelPlatform = 'facebook' | 'instagram' | 'youtube'

export type YouTubePrivacyStatus = 'public' | 'unlisted' | 'private'

export type PlatformConnectionStatus = 'active' | 'reconnect_required' | 'disconnected'

export type MetaConnectionStatus = PlatformConnectionStatus

export interface PlatformConnectionSummary {
  id: string
  provider?: PlatformProvider
  externalAccountId?: string
  metaUserId?: string
  name: string
  appId: string
  configId: string
  graphVersion: string
  status: PlatformConnectionStatus
  lastError: string | null
  grantedScopes: string[]
  declinedScopes: string[]
  connectedAt: string
  updatedAt: string
}

export type MetaConnectionSummary = PlatformConnectionSummary

export interface Channel {
  id: string
  name: string
  platform: ChannelPlatform
  connectionId: string | null
  enabled: boolean
  linkedPageId: string | null
  lastImportDir: string | null
  youtubePrivacy?: YouTubePrivacyStatus
  youtubeMadeForKids?: boolean
}

export type ChannelInput = Pick<Channel, 'id' | 'name' | 'platform'> &
  Partial<
    Pick<
      Channel,
      | 'connectionId'
      | 'enabled'
      | 'linkedPageId'
      | 'lastImportDir'
      | 'youtubePrivacy'
      | 'youtubeMadeForKids'
    >
  >

export interface SaveConnectionChannelInput {
  id: string
  name: string
  platform: ChannelPlatform
  linkedPageId?: string | null
  enabled?: boolean
  youtubePrivacy?: YouTubePrivacyStatus
  youtubeMadeForKids?: boolean
}

export interface SaveConnectionInput {
  id?: string
  provider?: PlatformProvider
  externalAccountId?: string
  metaUserId?: string
  name: string
  appId: string
  configId: string
  graphVersion: string
  grantedScopes: string[]
  declinedScopes: string[]
  channels: SaveConnectionChannelInput[]
}

export interface SaveConnectionResult {
  connection: PlatformConnectionSummary
  channels: Channel[]
  reassignedChannelIds: string[]
}

export interface AppSettings {
  defaultMetaAppId: string
  defaultMetaConfigId: string
  defaultMetaGraphVersion: string
  maxConcurrentUploads: number
  defaultYoutubeClientId?: string
  hasDefaultYoutubeClientSecret?: boolean
}

export interface AppSettingsPatch extends Partial<
  Omit<AppSettings, 'hasDefaultYoutubeClientSecret'>
> {
  defaultYoutubeClientSecret?: string
}

export type AuditLevel = 'info' | 'warning' | 'error'

export type AuditCategory = 'auth' | 'import' | 'schedule' | 'publish' | 'comment' | 'system'

export interface AuditEvent {
  id: number
  createdAt: string
  level: AuditLevel
  category: AuditCategory
  connectionId: string | null
  channelId: string | null
  queueItemId: number | null
  summary: string
  detail: string | null
}

export type AuditEventInput = Omit<
  AuditEvent,
  'id' | 'createdAt' | 'connectionId' | 'channelId' | 'queueItemId' | 'detail'
> &
  Partial<Pick<AuditEvent, 'connectionId' | 'channelId' | 'queueItemId' | 'detail'>>

export interface AuditFilter {
  connectionId?: string
  channelId?: string
  queueItemId?: number
  level?: AuditLevel | 'warning_or_error'
  category?: AuditCategory
  limit?: number
}

export interface PausedRange {
  startDate: string
  endDate: string
}

export interface ImportRow {
  rowNumber: number
  filename: string
  videoPath: string | null
  title?: string
  description?: string
  tags?: string[]
  caption: string
  comment: string
  legacyFormat?: boolean
  error: string | null
  warning: string | null
  existingByChannel?: Record<string, QueueState>
}

export interface ImportPreview {
  id: string
  rows: ImportRow[]
}

export interface QueueItem {
  id: number
  channelId: string
  videoPath: string
  title?: string
  description?: string
  tags?: string[]
  caption: string
  comment: string
  scheduledAt: string
  locked: boolean
  state: QueueState
  remotePostId: string | null
  remoteCommentId: string | null
  error: string | null
  retryCount: number
  nextRetryAt: string | null
  retryStage: 'publish' | 'comment' | null
}

export interface UpdateScheduledInput {
  title?: string
  description?: string
  tags?: string[] | string
  caption?: string
  comment: string
}

export type QueueState =
  | 'scheduled'
  | 'publishing'
  | 'retry_wait'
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
  excludedDates?: string[]
  pausedRanges?: PausedRange[]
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

export interface BulkCancelResult {
  cancelledIds: number[]
  skippedCount: number
}

export interface BulkRequeueResult {
  requeuedIds: number[]
  skippedCount: number
}

export interface ImportApi {
  channels(): Promise<Channel[]>
  connections(): Promise<MetaConnectionSummary[]>
  connect(): Promise<Channel[]>
  connectAccount(config?: {
    appId: string
    configId: string
    graphVersion: string
  }): Promise<SaveConnectionResult>
  connectYoutubeAccount?(config?: {
    clientId: string
    clientSecret: string
  }): Promise<SaveConnectionResult>
  reconnectConnection(connectionId: string): Promise<SaveConnectionResult>
  disconnectConnection(connectionId: string): Promise<void>
  setChannelEnabled(channelId: string, enabled: boolean): Promise<Channel>
  setChannelYoutubeOptions?(
    channelId: string,
    options: { privacyStatus: YouTubePrivacyStatus; madeForKids: boolean }
  ): Promise<Channel>
  appSettings(): Promise<AppSettings>
  updateAppSettings(patch: AppSettingsPatch): Promise<AppSettings>
  auditEvents(filter?: AuditFilter): Promise<AuditEvent[]>
  preview(preferredChannelId?: string): Promise<ImportPreview | null>
  previewFile?(file: File, preferredChannelId?: string): Promise<ImportPreview | null>
  save(input: {
    id: string
    acceptWarnings: boolean
    rows: { rowNumber: number; channelIds: string[] }[]
  }): Promise<number>
  queue(): Promise<QueueItem[]>
  updateScheduled(id: number, input: UpdateScheduledInput): Promise<QueueItem>
  unlockScheduled(id: number): Promise<QueueItem>
  requeueReview(id: number): Promise<QueueItem>
  scheduler(): Promise<SchedulerSettings>
  setScheduler(enabled: boolean): Promise<SchedulerSettings>
  setKeepInTray(enabled: boolean): Promise<SchedulerSettings>
  setOpenAtLogin(enabled: boolean): Promise<SchedulerSettings>
  setNotifications(enabled: boolean): Promise<SchedulerSettings>
  retryComment(id: number): Promise<void>
  resumeInstagram(id: number): Promise<string>
  channelSchedule(id: string): Promise<ChannelSchedule>
  setChannelSchedule(id: string, settings: ChannelSchedule): Promise<ChannelSchedule>
  applyScheduleBulk(input: {
    settings: ChannelSchedule
    channelIds: string[]
    includePaused?: boolean
  }): Promise<void>
  moveScheduled(id: number, scheduledAt: string): Promise<void>
  cancelScheduled(id: number): Promise<void>
  cancelBulk(ids: number[]): Promise<BulkCancelResult>
  requeueReviewBulk(ids: number[]): Promise<BulkRequeueResult>
  reorderChannelItem(id: number, direction: 'up' | 'down'): Promise<QueueItem[]>
  shuffleChannelQueue(channelId: string): Promise<number>
}

export function instagramUploadContainer(error: string | null): string | undefined {
  return error?.match(
    /https:\/\/rupload\.facebook\.com\/ig-api-upload\/v\d+\.\d+\/(\d+)(?=[:\s]|$)/
  )?.[1]
}
