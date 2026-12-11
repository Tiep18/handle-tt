import { DatabaseSync } from 'node:sqlite'
import type { Channel, QueueItem, QueueState } from '../../shared/importTypes'

type Entry = Pick<QueueItem, 'videoPath' | 'caption' | 'comment'> & { channelIds: string[] }
const hours = [9, 12, 19]
const dayMs = 86_400_000
const offsetMs = 7 * 3_600_000
const queueColumns =
  'id, channelId, videoPath, caption, comment, scheduledAt, state, remotePostId, remoteCommentId, error'
export const missedGraceMs = 60_000

function nextSlot(afterMs: number, occupied: Set<string>): string {
  const localDay = Math.floor((afterMs + offsetMs) / dayMs) * dayMs
  for (let day = localDay; ; day += dayMs) {
    for (const hour of hours) {
      const slot = day + hour * 3_600_000 - offsetMs
      if (slot <= afterMs) continue
      const timestamp = new Date(slot).toISOString()
      if (!occupied.has(timestamp)) return timestamp
    }
  }
}

export class ImportQueue {
  private readonly db: DatabaseSync

  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS import_channels (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, platform TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS import_batches (
        id TEXT PRIMARY KEY, count INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS import_queue (
        id INTEGER PRIMARY KEY, batchId TEXT NOT NULL REFERENCES import_batches(id),
        channelId TEXT NOT NULL REFERENCES import_channels(id), videoPath TEXT NOT NULL,
        caption TEXT NOT NULL, comment TEXT NOT NULL, scheduledAt TEXT NOT NULL,
        UNIQUE(channelId, scheduledAt)
      );
    `)
    this.transaction(() => {
      const columns = new Set(
        this.db
          .prepare('PRAGMA table_info(import_queue)')
          .all()
          .map((row) => row.name)
      )
      if (!columns.has('state'))
        this.db.exec("ALTER TABLE import_queue ADD COLUMN state TEXT NOT NULL DEFAULT 'scheduled'")
      for (const column of ['remotePostId', 'remoteCommentId', 'error']) {
        if (!columns.has(column)) this.db.exec(`ALTER TABLE import_queue ADD COLUMN ${column} TEXT`)
      }
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS scheduler_settings (id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS channel_credentials (
          channelId TEXT PRIMARY KEY REFERENCES import_channels(id), encrypted BLOB NOT NULL
        );
      `)
    })
  }

  close(): void {
    this.db.close()
  }

  channels(): Channel[] {
    return this.db
      .prepare('SELECT id, name, platform FROM import_channels ORDER BY platform, name, id')
      .all() as unknown as Channel[]
  }

  saveChannels(channels: Channel[], credentials = new Map<string, Buffer>()): void {
    const save = this.db.prepare(`
      INSERT INTO import_channels VALUES (@id, @name, @platform)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name
    `)
    this.transaction(() => {
      const saveCredentials = this.db.prepare(
        'INSERT OR REPLACE INTO channel_credentials VALUES (?, ?)'
      )
      for (const channel of channels) {
        save.run({ ...channel })
        const encrypted = credentials.get(channel.id)
        if (encrypted) saveCredentials.run(channel.id, encrypted)
      }
    })
  }

  list(): QueueItem[] {
    return this.db
      .prepare(`SELECT ${queueColumns} FROM import_queue ORDER BY scheduledAt, id`)
      .all() as unknown as QueueItem[]
  }

  credentials(channelId: string): Buffer | null {
    const value = this.db
      .prepare('SELECT encrypted FROM channel_credentials WHERE channelId = ?')
      .get(channelId)?.encrypted
    return value instanceof Uint8Array ? Buffer.from(value) : null
  }

  connectedChannels(): number {
    return Number(this.db.prepare('SELECT count(*) AS total FROM channel_credentials').get()?.total)
  }

  schedulerEnabled(): boolean {
    return (
      this.db.prepare('SELECT enabled FROM scheduler_settings WHERE id = 1').get()?.enabled === 1
    )
  }

  setSchedulerEnabled(enabled: boolean): void {
    this.db.prepare('INSERT OR REPLACE INTO scheduler_settings VALUES (1, ?)').run(Number(enabled))
  }

  recoverInterrupted(): void {
    this.db.exec(`
      UPDATE import_queue SET state = 'review', error = 'Kiểm tra Reel trên Meta trước khi đăng lại.'
        WHERE state = 'publishing';
      UPDATE import_queue SET state = 'comment_review', error = 'Kiểm tra trên Meta xem bình luận đã xuất hiện chưa.'
        WHERE state = 'commenting';
    `)
  }

  rescheduleMissed(now: Date): number {
    return this.transaction(() => {
      const rows = this.list()
      const cutoff = new Date(now.getTime() - missedGraceMs).toISOString()
      const slots = new Map<string, Set<string>>()
      const move = this.db.prepare('UPDATE import_queue SET scheduledAt = ? WHERE id = ?')
      for (const row of rows) {
        if (!slots.has(row.channelId)) slots.set(row.channelId, new Set())
        slots.get(row.channelId)!.add(row.scheduledAt)
      }
      let count = 0
      for (const row of rows) {
        if (row.state !== 'scheduled' || row.scheduledAt >= cutoff) continue
        const occupied = slots.get(row.channelId)!
        const slot = nextSlot(now.getTime(), occupied)
        move.run(slot, row.id)
        occupied.add(slot)
        count++
      }
      return count
    })
  }

  due(now: Date): QueueItem[] {
    return this.db
      .prepare(
        `SELECT ${queueColumns} FROM import_queue
      WHERE (state = 'scheduled' AND scheduledAt <= ?) OR state = 'comment_pending'
      ORDER BY scheduledAt, id`
      )
      .all(now.toISOString()) as unknown as QueueItem[]
  }

  claim(id: number, state: 'scheduled' | 'comment_pending'): boolean {
    return this.transition(id, state, state === 'scheduled' ? 'publishing' : 'commenting')
  }

  recordReel(id: number, postId: string, hasComment: boolean): void {
    this.transition(id, 'publishing', hasComment ? 'comment_pending' : 'completed', null, postId)
  }

  finishComment(id: number, commentId: string): void {
    this.transition(id, 'commenting', 'completed', null, null, commentId)
  }

  fail(id: number, stage: 'publishing' | 'commenting', error: string): void {
    this.transition(id, stage, stage === 'publishing' ? 'review' : 'comment_failed', error)
  }

  retryComment(id: number): boolean {
    return this.transition(id, 'comment_failed', 'comment_pending')
  }

  private transition(
    id: number,
    from: QueueState,
    to: QueueState,
    error: string | null = null,
    postId: string | null = null,
    commentId: string | null = null
  ): boolean {
    return (
      this.db
        .prepare(
          `UPDATE import_queue SET state = ?, error = ?,
      remotePostId = COALESCE(?, remotePostId), remoteCommentId = COALESCE(?, remoteCommentId)
      WHERE id = ? AND state = ?`
        )
        .run(to, error, postId, commentId, id, from).changes === 1
    )
  }

  add(batchId: string, rows: Entry[], now = new Date()): number {
    return this.transaction(() => {
      const existing = this.db
        .prepare('SELECT count FROM import_batches WHERE id = ?')
        .get(batchId) as { count: number } | undefined
      if (existing) return existing.count
      const slots = new Map(this.channels().map(({ id }) => [id, new Set<string>()]))
      for (const row of this.list()) {
        if (row.scheduledAt > now.toISOString()) slots.get(row.channelId)?.add(row.scheduledAt)
      }
      const count = rows.reduce((total, row) => total + new Set(row.channelIds).size, 0)
      this.db.prepare('INSERT INTO import_batches VALUES (?, ?)').run(batchId, count)
      const insert = this.db.prepare(
        'INSERT INTO import_queue (batchId, channelId, videoPath, caption, comment, scheduledAt) VALUES (?, ?, ?, ?, ?, ?)'
      )
      for (const row of rows) {
        for (const channelId of new Set(row.channelIds)) {
          const occupied = slots.get(channelId)
          if (!occupied) throw new Error('Kênh đã chọn không tồn tại.')
          const scheduledAt = nextSlot(now.getTime(), occupied)
          insert.run(batchId, channelId, row.videoPath, row.caption, row.comment, scheduledAt)
          occupied.add(scheduledAt)
        }
      }
      return count
    })
  }

  private transaction<T>(action: () => T): T {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const result = action()
      this.db.exec('COMMIT')
      return result
    } catch (error) {
      this.db.exec('ROLLBACK')
      throw error
    }
  }
}
