import type { ImportQueue } from '../import/importQueue'
import type { QueueItem } from '../../shared/importTypes'

export interface Publisher {
  publish(item: QueueItem): Promise<string>
  comment(postId: string, message: string): Promise<string>
}

export type SchedulerEvent =
  | { kind: 'rescheduled'; count: number }
  | { kind: 'reconnect'; channelId: string }
  | { kind: 'publication_failed' | 'comment_failed' | 'missing_video'; itemId: number }
  | { kind: 'paused' }

export class Scheduler {
  private active: Promise<void> | null = null
  private timer: ReturnType<typeof setInterval> | null = null
  private stopping = false
  private readonly missingConnections = new Set<string>()

  constructor(
    private readonly queue: ImportQueue,
    private readonly publisher: (channelId: string) => Publisher | null,
    private readonly notify: (event: SchedulerEvent) => void = () => {}
  ) {}

  start(): void {
    if (this.timer) return
    this.queue.recoverInterrupted()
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
    this.active = this.run(now)
    try {
      await this.active
    } finally {
      this.active = null
    }
  }

  private async run(now: Date): Promise<void> {
    const count = this.queue.rescheduleMissed(now)
    if (count) this.notify({ kind: 'rescheduled', count })
    // One task per channel per tick. Slow uploads on one channel do not block another.
    const jobs = new Map<string, QueueItem>()
    for (const item of this.queue.due(now)) {
      if (!jobs.has(item.channelId)) jobs.set(item.channelId, item)
    }
    const results = await Promise.allSettled([...jobs.values()].map((item) => this.publish(item)))
    if (results.some((result) => result.status === 'rejected')) {
      throw new Error('One or more queue jobs could not update local state')
    }
  }

  private async publish(item: QueueItem): Promise<void> {
    const publisher = this.publisher(item.channelId)
    if (!this.queue.schedulerEnabled() || this.stopping) return
    if (!publisher) {
      if (!this.missingConnections.has(item.channelId)) {
        this.missingConnections.add(item.channelId)
        this.notify({ kind: 'reconnect', channelId: item.channelId })
      }
      return
    }
    this.missingConnections.delete(item.channelId)
    let postId = item.remotePostId
    if (item.state === 'scheduled') {
      if (!this.queue.claim(item.id, 'scheduled')) return
      try {
        postId = await publisher.publish(item)
        if (!postId) throw new Error('Meta không trả về ID Reel.')
      } catch (error) {
        const detail = message(error)
        this.queue.fail(item.id, 'publishing', detail)
        this.reportFailure(item, detail, 'publication_failed')
        return
      }
      this.queue.recordReel(item.id, postId, Boolean(item.comment))
    }
    if (!postId || !item.comment || this.stopping || !this.queue.schedulerEnabled()) return
    if (!this.queue.claim(item.id, 'comment_pending')) return
    let commentId: string
    try {
      commentId = await publisher.comment(postId, item.comment)
      if (!commentId) throw new Error('Meta không trả về ID bình luận.')
    } catch (error) {
      const detail = message(error)
      this.queue.fail(item.id, 'commenting', detail)
      this.reportFailure(item, detail, 'comment_failed')
      return
    }
    this.queue.finishComment(item.id, commentId)
  }

  private reportFailure(
    item: QueueItem,
    detail: string,
    kind: 'publication_failed' | 'comment_failed'
  ): void {
    if (/\(#190\)|\bOAuth.*token.*expired\b/i.test(detail)) {
      this.notify({ kind: 'reconnect', channelId: item.channelId })
    } else {
      this.notify({
        kind: detail.startsWith('Không tìm thấy file video') ? 'missing_video' : kind,
        itemId: item.id
      })
    }
  }
}

function message(error: unknown): string {
  return error instanceof Error
    ? error.message.slice(0, 600)
    : 'Meta không thể hoàn thành thao tác.'
}
