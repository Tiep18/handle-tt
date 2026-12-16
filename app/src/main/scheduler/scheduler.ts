import type { ImportQueue } from '../import/importQueue'
import type { Channel, PlatformConnectionSummary, QueueItem } from '../../shared/importTypes'
import { classifyPublishError, retryDelayMs } from './errorClassifier'

export interface Publisher {
  publish(item: QueueItem): Promise<string>
  comment(postId: string, message: string): Promise<string>
}

export type SchedulerEvent =
  | { kind: 'rescheduled'; count: number }
  | { kind: 'reconnect'; channelId: string; connectionName?: string }
  | { kind: 'publication_failed' | 'comment_failed' | 'missing_video'; itemId: number }
  | { kind: 'paused' }

const WAKE_GAP_MS = 120_000
const MAX_AUTO_RETRIES = 3

function isCommentStage(item: QueueItem): boolean {
  return (
    item.state === 'comment_pending' ||
    (item.state === 'retry_wait' && item.retryStage === 'comment')
  )
}

function elapsedFailureNow(now: Date, jobWallStart: number): Date {
  const rawElapsedMs = Math.max(0, Date.now() - jobWallStart)
  return new Date(now.getTime() + (rawElapsedMs >= 1_000 ? rawElapsedMs : 0))
}

function platformLabel(channel: Channel | undefined, channelId: string): 'YouTube' | 'Meta' {
  return channel?.platform === 'youtube' || channelId.startsWith('youtube:') ? 'YouTube' : 'Meta'
}

function itemMediaLabel(channel: Channel | undefined, channelId: string): 'video' | 'Reel' {
  return channel?.platform === 'youtube' || channelId.startsWith('youtube:') ? 'video' : 'Reel'
}

export class Scheduler {
  private active: Promise<void> | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private stopping = false
  private reschedulePending = true
  private lastTickAtMs: number | null = null
  private lastConnectionKey: string | null = null
  private readonly missingConnections = new Set<string>()
  private readonly authAlertedConnections = new Set<string>()

  constructor(
    private readonly queue: ImportQueue,
    private readonly publisher: (channelId: string) => Publisher | null,
    private readonly notify: (event: SchedulerEvent) => void = () => {}
  ) {}

  /** Marks missed-slot recovery pending after OS wake, reconnect, or manual re-enable. */
  onResume(): void {
    this.reschedulePending = true
  }

  start(): void {
    if (this.timer) return
    this.queue.recoverInterrupted()
    this.reschedulePending = true
    const run = (): void => {
      void this.tick().catch(() => console.error('Scheduler tick failed'))
    }
    this.timer = setInterval(run, 5000)
    run()
  }

  async stop(): Promise<void> {
    this.stopping = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
    await this.active
  }

  async tick(now = new Date()): Promise<void> {
    if (this.active || this.stopping || !this.queue.schedulerEnabled()) return
    const wallStart = Date.now()
    this.active = this.run(now)
    try {
      await this.active
    } finally {
      this.active = null
      this.lastTickAtMs = now.getTime() + Math.max(0, Date.now() - wallStart)
    }
  }

  private async run(now: Date): Promise<void> {
    if (this.lastTickAtMs !== null && now.getTime() - this.lastTickAtMs > WAKE_GAP_MS) {
      this.reschedulePending = true
    }

    if (this.reschedulePending) {
      this.reschedulePending = false
      const count = this.queue.rescheduleMissed(now)
      if (count > 0) {
        this.notify({ kind: 'rescheduled', count })
        this.queue.recordAudit(
          {
            level: 'info',
            category: 'schedule',
            summary: `Đã chuyển ${count} bài lỡ giờ sang lịch mới.`
          },
          now
        )
      }
    }

    const connections = new Map(
      this.queue.listConnections().map((connection) => [connection.id, connection])
    )
    const channels = new Map(this.queue.channels().map((channel) => [channel.id, channel]))
    for (const connectionId of this.authAlertedConnections) {
      if (connections.get(connectionId)?.status === 'active') {
        this.authAlertedConnections.delete(connectionId)
        for (const channel of channels.values()) {
          if (channel.connectionId === connectionId) {
            this.missingConnections.delete(channel.id)
          }
        }
      }
    }

    // One task per channel per tick. Slow uploads on one channel do not block another.
    const perChannel = new Map<string, QueueItem>()
    for (const item of this.queue.due(now)) {
      if (!perChannel.has(item.channelId)) perChannel.set(item.channelId, item)
    }

    const commentJobs: QueueItem[] = []
    const publishJobs: QueueItem[] = []
    for (const item of perChannel.values()) {
      if (isCommentStage(item)) commentJobs.push(item)
      else publishJobs.push(item)
    }

    const { maxConcurrentUploads } = this.queue.appSettings({})
    const selectedPublishJobs = this.selectPublishJobs(publishJobs, maxConcurrentUploads, channels)
    const jobs = [...commentJobs, ...selectedPublishJobs]

    const results = await Promise.allSettled(
      jobs.map((item) => this.processJob(item, now, channels, connections))
    )
    if (results.some((result) => result.status === 'rejected')) {
      throw new Error('One or more queue jobs could not update local state')
    }
  }

  private selectPublishJobs(
    items: QueueItem[],
    limit: number,
    channels: Map<string, Channel>
  ): QueueItem[] {
    if (items.length === 0) return []
    const healthyItems = items.filter((item) => !this.missingConnections.has(item.channelId))
    const selected = this.selectFairBucketJobs(healthyItems, limit, channels, true)
    if (selected.length < limit) {
      const brokenItems = items.filter((item) => this.missingConnections.has(item.channelId))
      selected.push(
        ...this.selectFairBucketJobs(brokenItems, limit - selected.length, channels, false)
      )
    }
    return selected
  }

  private selectFairBucketJobs(
    items: QueueItem[],
    limit: number,
    channels: Map<string, Channel>,
    updateCursor: boolean
  ): QueueItem[] {
    if (items.length === 0 || limit <= 0) return []
    const buckets = new Map<string, QueueItem[]>()
    for (const item of items) {
      const key = channels.get(item.channelId)?.connectionId ?? ''
      const bucket = buckets.get(key)
      if (bucket) bucket.push(item)
      else buckets.set(key, [item])
    }
    const keys = [...buckets.keys()].sort((a, b) => {
      const firstA = buckets.get(a)![0]
      const firstB = buckets.get(b)![0]
      return firstA.scheduledAt.localeCompare(firstB.scheduledAt) || a.localeCompare(b)
    })
    if (updateCursor && this.lastConnectionKey !== null && keys.length > 1) {
      const prevIndex = keys.indexOf(this.lastConnectionKey)
      if (prevIndex !== -1) {
        keys.push(...keys.splice(0, prevIndex + 1))
      }
    }
    const selected: QueueItem[] = []
    while (selected.length < limit) {
      let progressed = false
      for (const key of keys) {
        if (selected.length >= limit) break
        const nextItem = buckets.get(key)?.shift()
        if (nextItem) {
          selected.push(nextItem)
          if (updateCursor) this.lastConnectionKey = key
          progressed = true
        }
      }
      if (!progressed) break
    }
    return selected
  }

  private async processJob(
    item: QueueItem,
    now: Date,
    channels: Map<string, Channel>,
    connections: Map<string, PlatformConnectionSummary>
  ): Promise<void> {
    const channel = channels.get(item.channelId)
    const connectionId = channel?.connectionId ?? null
    const connection = connectionId ? connections.get(connectionId) : undefined
    const connectionName = connection?.name
    const providerName = platformLabel(channel, item.channelId)
    const mediaLabel = itemMediaLabel(channel, item.channelId)
    const publisher = this.publisher(item.channelId)
    if (!this.queue.schedulerEnabled() || this.stopping) return
    if (!publisher) {
      const wasMissing = this.missingConnections.has(item.channelId)
      this.missingConnections.add(item.channelId)
      if (connection) {
        const alreadyAlerted = this.authAlertedConnections.has(connection.id)
        this.authAlertedConnections.add(connection.id)
        if (connection.status === 'active') {
          const message = `Thiếu hoặc không giải mã được quyền đăng kênh. Kết nối lại tài khoản ${providerName}.`
          connection.status = 'reconnect_required'
          this.queue.setConnectionStatus(connection.id, 'reconnect_required', message, now)
          this.queue.recordAudit(
            {
              level: 'error',
              category: 'auth',
              connectionId: connection.id,
              channelId: item.channelId,
              queueItemId: item.id,
              summary: `Thiếu quyền đăng kênh trên ${channel?.name ?? item.channelId}`,
              detail: message
            },
            now
          )
        }
        if (!alreadyAlerted) {
          this.notify({
            kind: 'reconnect',
            channelId: item.channelId,
            connectionName: connection.name
          })
        }
      } else if (!wasMissing) {
        this.notify({
          kind: 'reconnect',
          channelId: item.channelId,
          ...(connectionName ? { connectionName } : {})
        })
      }
      return
    }
    this.missingConnections.delete(item.channelId)

    let postId = item.remotePostId
    let retryCount = item.retryCount
    const jobWallStart = Date.now()
    if (!isCommentStage(item)) {
      const claimState = item.state === 'retry_wait' ? 'retry_wait' : 'scheduled'
      if (!this.queue.claim(item.id, claimState)) return
      try {
        postId = await publisher.publish(item)
        if (!postId) throw new Error(`${providerName} không trả về ID ${mediaLabel}.`)
      } catch (error) {
        this.handleFailure(
          item,
          'publishing',
          'publish',
          retryCount,
          error,
          elapsedFailureNow(now, jobWallStart),
          channel,
          connectionName
        )
        return
      }
      this.queue.recordReel(item.id, postId, Boolean(item.comment))
      retryCount = 0
      this.queue.recordAudit(
        {
          level: 'info',
          category: 'publish',
          connectionId,
          channelId: item.channelId,
          queueItemId: item.id,
          summary: `Đã đăng ${mediaLabel} lên ${channel?.name ?? item.channelId}`,
          detail: `Post ID: ${postId}`
        },
        now
      )
    }

    if (!postId || !item.comment || this.stopping || !this.queue.schedulerEnabled()) return
    const commentClaimState =
      item.state === 'retry_wait' && item.retryStage === 'comment'
        ? 'retry_wait'
        : 'comment_pending'
    if (!this.queue.claim(item.id, commentClaimState)) return
    let commentId: string
    try {
      commentId = await publisher.comment(postId, item.comment)
      if (!commentId) throw new Error(`${providerName} không trả về ID bình luận.`)
    } catch (error) {
      this.handleFailure(
        item,
        'commenting',
        'comment',
        retryCount,
        error,
        elapsedFailureNow(now, jobWallStart),
        channel,
        connectionName
      )
      return
    }
    this.queue.finishComment(item.id, commentId)
    this.queue.recordAudit(
      {
        level: 'info',
        category: 'comment',
        connectionId,
        channelId: item.channelId,
        queueItemId: item.id,
        summary: `Đã đăng bình luận lên ${channel?.name ?? item.channelId}`,
        detail: `Comment ID: ${commentId}`
      },
      now
    )
  }

  private handleFailure(
    item: QueueItem,
    fromState: 'publishing' | 'commenting',
    stage: 'publish' | 'comment',
    retryCount: number,
    error: unknown,
    now: Date,
    channel: Channel | undefined,
    connectionName: string | undefined
  ): void {
    const classified = classifyPublishError(error, stage)
    const connectionId = channel?.connectionId ?? null
    const channelLabel = channel?.name ?? item.channelId
    const providerName = platformLabel(channel, item.channelId)
    const mediaLabel = itemMediaLabel(channel, item.channelId)

    if (classified.kind === 'auth_expired') {
      this.queue.releaseAuthBlocked(item.id, fromState, stage, classified.publicMessage)
      if (connectionId) {
        const alreadyAlerted = this.authAlertedConnections.has(connectionId)
        this.authAlertedConnections.add(connectionId)
        this.queue.setConnectionStatus(
          connectionId,
          'reconnect_required',
          classified.publicMessage,
          now
        )
        if (!alreadyAlerted) {
          this.notify({
            kind: 'reconnect',
            channelId: item.channelId,
            ...(connectionName ? { connectionName } : {})
          })
        }
      } else if (!this.missingConnections.has(item.channelId)) {
        this.missingConnections.add(item.channelId)
        this.notify({ kind: 'reconnect', channelId: item.channelId })
      }
      this.queue.recordAudit(
        {
          level: 'error',
          category: 'auth',
          connectionId,
          channelId: item.channelId,
          queueItemId: item.id,
          summary: `Phiên ${providerName} hết hạn trên ${channelLabel}`,
          detail: classified.publicMessage
        },
        now
      )
      return
    }

    if (classified.kind === 'missing_media') {
      this.queue.fail(item.id, fromState, classified.publicMessage)
      this.notify({ kind: 'missing_video', itemId: item.id })
      this.queue.recordAudit(
        {
          level: 'error',
          category: 'publish',
          connectionId,
          channelId: item.channelId,
          queueItemId: item.id,
          summary: `Không tìm thấy file video cho bài #${item.id} (${channelLabel})`,
          detail: classified.publicMessage
        },
        now
      )
      return
    }

    if (classified.kind === 'ambiguous_publish') {
      this.queue.fail(item.id, fromState, classified.publicMessage)
      this.notify({ kind: 'publication_failed', itemId: item.id })
      this.queue.recordAudit(
        {
          level: 'warning',
          category: 'publish',
          connectionId,
          channelId: item.channelId,
          queueItemId: item.id,
          summary: `Không rõ kết quả đăng ${mediaLabel} #${item.id} (${channelLabel}) — cần kiểm tra trên ${providerName}`,
          detail: classified.publicMessage
        },
        now
      )
      return
    }

    if (classified.kind === 'transient' && retryCount < MAX_AUTO_RETRIES) {
      const nextAttempt = retryCount + 1
      const delayMs = retryDelayMs(nextAttempt, classified.retryAfterSec)
      const nextRetryAt = new Date(now.getTime() + delayMs).toISOString()
      this.queue.scheduleRetry(item.id, fromState, stage, nextRetryAt, classified.publicMessage)
      this.queue.recordAudit(
        {
          level: 'warning',
          category: stage === 'publish' ? 'publish' : 'comment',
          connectionId,
          channelId: item.channelId,
          queueItemId: item.id,
          summary:
            stage === 'publish'
              ? `Tạm hoãn đăng lại ${mediaLabel} #${item.id} lần ${nextAttempt}/${MAX_AUTO_RETRIES} (${channelLabel})`
              : `Tạm hoãn gửi lại bình luận #${item.id} lần ${nextAttempt}/${MAX_AUTO_RETRIES} (${channelLabel})`,
          detail: classified.publicMessage
        },
        now
      )
      return
    }

    this.queue.fail(item.id, fromState, classified.publicMessage)
    this.notify({
      kind: stage === 'publish' ? 'publication_failed' : 'comment_failed',
      itemId: item.id
    })
    this.queue.recordAudit(
      {
        level: 'error',
        category: stage === 'publish' ? 'publish' : 'comment',
        connectionId,
        channelId: item.channelId,
        queueItemId: item.id,
        summary:
          stage === 'publish'
            ? `Đăng ${mediaLabel} #${item.id} thất bại (${channelLabel})`
            : `Gửi bình luận #${item.id} thất bại (${channelLabel})`,
        detail: classified.publicMessage
      },
      now
    )
  }
}
