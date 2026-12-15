import { DatabaseSync } from 'node:sqlite'
import { instagramUploadContainer } from '../../shared/importTypes'
import type { Channel, ChannelSchedule, QueueItem, QueueState } from '../../shared/importTypes'
import { channelScheduleSchema, defaultSchedule, nextSlot } from './channelSchedule'

type Entry = Pick<QueueItem, 'videoPath' | 'caption' | 'comment'> & { channelIds: string[] }
const queueColumns =
  'id, channelId, videoPath, caption, comment, scheduledAt, state, remotePostId, remoteCommentId, error, locked'
export const missedGraceMs = 60_000

function decodeRows(rows: unknown): QueueItem[] {
  return (rows as Array<Omit<QueueItem, 'locked'> & { locked: number }>).map((row) => ({
    ...row,
    locked: row.locked === 1
  }))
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
        CREATE TABLE IF NOT EXISTS desktop_preferences (id INTEGER PRIMARY KEY CHECK (id = 1), keepInTray INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS channel_credentials (
          channelId TEXT PRIMARY KEY REFERENCES import_channels(id), encrypted BLOB NOT NULL
        );
        CREATE TABLE IF NOT EXISTS channel_schedules (
          channelId TEXT PRIMARY KEY REFERENCES import_channels(id),
          weekdays TEXT NOT NULL, times TEXT NOT NULL, paused INTEGER NOT NULL
        );
      `)
      const preferences = this.db.prepare('PRAGMA table_info(desktop_preferences)').all()
      if (!preferences.some((column) => column.name === 'notifications')) {
        this.db.exec(
          'ALTER TABLE desktop_preferences ADD COLUMN notifications INTEGER NOT NULL DEFAULT 1'
        )
      }
      if (!columns.has('locked')) {
        this.db.exec(`
          CREATE TABLE import_queue_v2 (
            id INTEGER PRIMARY KEY, batchId TEXT NOT NULL REFERENCES import_batches(id),
            channelId TEXT NOT NULL REFERENCES import_channels(id), videoPath TEXT NOT NULL,
            caption TEXT NOT NULL, comment TEXT NOT NULL, scheduledAt TEXT NOT NULL,
            state TEXT NOT NULL DEFAULT 'scheduled', remotePostId TEXT, remoteCommentId TEXT,
            error TEXT, locked INTEGER NOT NULL DEFAULT 0
          );
          INSERT INTO import_queue_v2 (id, batchId, channelId, videoPath, caption, comment,
              scheduledAt, state, remotePostId, remoteCommentId, error)
            SELECT id, batchId, channelId, videoPath, caption, comment,
              scheduledAt, state, remotePostId, remoteCommentId, error FROM import_queue;
          DROP TABLE import_queue;
          ALTER TABLE import_queue_v2 RENAME TO import_queue;
          CREATE UNIQUE INDEX import_queue_slot ON import_queue(channelId, scheduledAt)
            WHERE state <> 'cancelled';
        `)
      }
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
    return decodeRows(
      this.db.prepare(`SELECT ${queueColumns} FROM import_queue ORDER BY scheduledAt, id`).all()
    )
  }

  channelSchedule(id: string): ChannelSchedule {
    const row = this.db
      .prepare('SELECT weekdays, times, paused FROM channel_schedules WHERE channelId = ?')
      .get(id) as { weekdays: string; times: string; paused: number } | undefined
    return row
      ? channelScheduleSchema.parse({
          weekdays: JSON.parse(row.weekdays),
          times: JSON.parse(row.times),
          paused: row.paused === 1
        })
      : structuredClone(defaultSchedule)
  }

  setChannelSchedule(id: string, input: ChannelSchedule, now = new Date()): ChannelSchedule {
    const settings = channelScheduleSchema.parse(input)
    settings.weekdays = [...new Set(settings.weekdays)].sort((a, b) => a - b)
    settings.times = [...new Set(settings.times)].sort()
    return this.transaction(() => {
      if (!this.db.prepare('SELECT 1 FROM import_channels WHERE id = ?').get(id)) {
        throw new Error('Kênh đã chọn không tồn tại.')
      }
      const previous = this.channelSchedule(id)
      this.db
        .prepare('INSERT OR REPLACE INTO channel_schedules VALUES (?, ?, ?, ?)')
        .run(
          id,
          JSON.stringify(settings.weekdays),
          JSON.stringify(settings.times),
          Number(settings.paused)
        )
      const changed =
        String(previous.weekdays) !== String(settings.weekdays) ||
        String(previous.times) !== String(settings.times)
      if (changed) this.reflowChannel(id, now, settings)
      else if (previous.paused && !settings.paused) this.moveMissed(now, id)
      return settings
    })
  }

  private reflowChannel(id: string, now: Date, settings: ChannelSchedule): void {
    const active = this.list().filter((item) => item.channelId === id && item.state !== 'cancelled')
    const mutable = active.filter((item) => item.state === 'scheduled' && !item.locked)
    const occupied = new Set(
      active
        .filter((item) => item.state !== 'scheduled' || item.locked)
        .map((item) => item.scheduledAt)
    )
    const move = this.db.prepare('UPDATE import_queue SET scheduledAt = ? WHERE id = ?')
    for (const item of mutable) move.run(`reflow:${item.id}`, item.id)
    for (const item of mutable) {
      const slot = nextSlot(now.getTime(), occupied, settings)
      move.run(slot, item.id)
      occupied.add(slot)
    }
  }

  moveScheduled(id: number, scheduledAt: string, now = new Date()): void {
    const instant = new Date(scheduledAt)
    if (
      !Number.isFinite(instant.getTime()) ||
      instant.getTime() <= now.getTime() ||
      instant.getUTCSeconds() !== 0 ||
      instant.getUTCMilliseconds() !== 0
    ) {
      throw new Error('Chọn thời gian trong tương lai theo phút.')
    }
    this.transaction(() => {
      const target = this.db
        .prepare("SELECT channelId FROM import_queue WHERE id = ? AND state = 'scheduled'")
        .get(id)
      if (!target) throw new Error('Chỉ có thể dời bài đang chờ.')
      const slot = instant.toISOString()
      if (
        this.db
          .prepare(
            "SELECT 1 FROM import_queue WHERE channelId = ? AND scheduledAt = ? AND id <> ? AND state <> 'cancelled'"
          )
          .get(target.channelId as string, slot, id)
      )
        throw new Error('Kênh đã có bài ở giờ này.')
      this.db
        .prepare('UPDATE import_queue SET scheduledAt = ?, locked = 1 WHERE id = ?')
        .run(slot, id)
    })
  }

  cancelScheduled(id: number): boolean {
    return this.transition(id, 'scheduled', 'cancelled')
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

  keepInTray(): boolean {
    return (
      this.db.prepare('SELECT keepInTray FROM desktop_preferences WHERE id = 1').get()
        ?.keepInTray === 1
    )
  }

  setKeepInTray(enabled: boolean): void {
    this.db
      .prepare(
        `INSERT INTO desktop_preferences (id, keepInTray) VALUES (1, ?)
      ON CONFLICT(id) DO UPDATE SET keepInTray = excluded.keepInTray`
      )
      .run(Number(enabled))
  }

  notificationsEnabled(): boolean {
    return (
      this.db.prepare('SELECT notifications FROM desktop_preferences WHERE id = 1').get()
        ?.notifications !== 0
    )
  }

  setNotificationsEnabled(enabled: boolean): void {
    this.db
      .prepare(
        `INSERT INTO desktop_preferences (id, keepInTray, notifications) VALUES (1, 0, ?)
      ON CONFLICT(id) DO UPDATE SET notifications = excluded.notifications`
      )
      .run(Number(enabled))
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
    return this.transaction(() => this.moveMissed(now))
  }

  private moveMissed(now: Date, channelId?: string): number {
    const rows = this.list().filter(
      (item) => item.state !== 'cancelled' && (!channelId || item.channelId === channelId)
    )
    const cutoff = new Date(now.getTime() - missedGraceMs).toISOString()
    const slots = new Map<string, Set<string>>()
    const move = this.db.prepare('UPDATE import_queue SET scheduledAt = ?, locked = 0 WHERE id = ?')
    const schedules = new Map<string, ChannelSchedule>()
    for (const row of rows) {
      if (!slots.has(row.channelId)) slots.set(row.channelId, new Set())
      slots.get(row.channelId)!.add(row.scheduledAt)
    }
    let count = 0
    for (const row of rows) {
      if (row.state !== 'scheduled' || row.scheduledAt >= cutoff) continue
      if (!schedules.has(row.channelId))
        schedules.set(row.channelId, this.channelSchedule(row.channelId))
      const schedule = schedules.get(row.channelId)!
      if (schedule.paused) continue
      const occupied = slots.get(row.channelId)!
      const slot = nextSlot(now.getTime(), occupied, schedule)
      move.run(slot, row.id)
      occupied.add(slot)
      count++
    }
    return count
  }

  due(now: Date): QueueItem[] {
    return decodeRows(
      this.db
        .prepare(
          `SELECT ${queueColumns} FROM import_queue
      WHERE ((state = 'scheduled' AND scheduledAt <= ?) OR state = 'comment_pending')
        AND channelId NOT IN (SELECT channelId FROM channel_schedules WHERE paused = 1)
      ORDER BY scheduledAt, id`
        )
        .all(now.toISOString())
    )
  }

  claim(id: number, state: 'scheduled' | 'comment_pending'): boolean {
    return (
      this.db
        .prepare(
          `UPDATE import_queue SET state = ?, error = NULL
      WHERE id = ? AND state = ?
        AND channelId NOT IN (SELECT channelId FROM channel_schedules WHERE paused = 1)`
        )
        .run(state === 'scheduled' ? 'publishing' : 'commenting', id, state).changes === 1
    )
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

  claimInstagramRecovery(id: number): QueueItem {
    return this.transaction(() => {
      const item = decodeRows(
        this.db.prepare(`SELECT ${queueColumns} FROM import_queue WHERE id = ?`).all(id)
      )[0]
      if (
        !item?.channelId.startsWith('instagram:') ||
        item.remotePostId ||
        !instagramUploadContainer(item.error) ||
        !this.transition(id, 'review', 'publishing')
      ) {
        throw new Error('Không có phiên Instagram cũ có thể tiếp tục.')
      }
      return item
    })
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
      const schedules = new Map<string, ChannelSchedule>()
      for (const row of this.list()) {
        if (row.state !== 'cancelled' && row.scheduledAt > now.toISOString())
          slots.get(row.channelId)?.add(row.scheduledAt)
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
          if (!schedules.has(channelId)) schedules.set(channelId, this.channelSchedule(channelId))
          const scheduledAt = nextSlot(now.getTime(), occupied, schedules.get(channelId)!)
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
