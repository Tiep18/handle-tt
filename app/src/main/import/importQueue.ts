import { DatabaseSync } from 'node:sqlite'
import type { Channel, QueueItem } from '../../shared/importTypes'

type Entry = Pick<QueueItem, 'videoPath' | 'caption' | 'comment'> & { channelIds: string[] }
const hours = [9, 12, 19]
const dayMs = 86_400_000
const offsetMs = 7 * 3_600_000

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
  }

  close(): void {
    this.db.close()
  }

  channels(): Channel[] {
    return this.db
      .prepare('SELECT id, name, platform FROM import_channels ORDER BY platform, name, id')
      .all() as unknown as Channel[]
  }

  saveChannels(channels: Channel[]): void {
    const save = this.db.prepare(`
      INSERT INTO import_channels VALUES (@id, @name, @platform)
      ON CONFLICT(id) DO UPDATE SET name = excluded.name
    `)
    this.transaction(() => {
      for (const channel of channels) save.run({ ...channel })
    })
  }

  list(): QueueItem[] {
    return this.db
      .prepare(
        'SELECT id, channelId, videoPath, caption, comment, scheduledAt FROM import_queue ORDER BY scheduledAt, id'
      )
      .all() as unknown as QueueItem[]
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
