import { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import {
  composeMetaCaption,
  parseTags,
  validateContentForPlatform
} from '../../shared/contentFormat'
import { instagramUploadContainer } from '../../shared/importTypes'
import { normalizeVideoBasename } from '../../shared/importWarnings'
import type {
  AppSettings,
  AppSettingsPatch,
  AuditCategory,
  AuditEvent,
  AuditEventInput,
  AuditFilter,
  AuditLevel,
  BulkCancelResult,
  BulkRequeueResult,
  Channel,
  ChannelInput,
  ChannelPlatform,
  ChannelSchedule,
  PlatformConnectionStatus,
  PlatformConnectionSummary,
  PlatformProvider,
  QueueItem,
  QueueState,
  SaveConnectionChannelInput,
  SaveConnectionInput,
  SaveConnectionResult,
  UpdateScheduledInput,
  YouTubePrivacyStatus
} from '../../shared/importTypes'
import {
  defaultSchedule,
  nextSlot,
  normalizeChannelSchedule,
  type NormalizedChannelSchedule
} from './channelSchedule'

export interface SecretCrypto {
  canStore: () => boolean
  encrypt: (value: string) => Buffer
}

export interface AddQueueRowInput {
  videoPath: string
  title?: string
  description?: string
  tags?: string[] | string
  caption?: string
  comment: string
  channelIds: string[]
}

const queueColumns =
  'id, channelId, videoPath, title, description, tags, caption, comment, scheduledAt, state, remotePostId, remoteCommentId, error, locked, retryCount, nextRetryAt, retryStage'

const eligibleChannelSql = `
  channelId NOT IN (SELECT channelId FROM channel_schedules WHERE paused = 1)
  AND channelId IN (
    SELECT c.id FROM import_channels c
    LEFT JOIN platform_connections pc ON pc.id = c.connectionId
    WHERE c.enabled = 1 AND (c.connectionId IS NULL OR pc.status = 'active')
  )
`

const MAX_AUDIT_EVENTS = 2000
const DEFAULT_AUDIT_LIMIT = 500
const LEGACY_CONNECTION_ID = 'legacy:default'
const DEFAULT_YOUTUBE_SECRET_KEY = 'defaultYoutubeClientSecret'
export const missedGraceMs = 60_000

const maxConcurrentUploadsSchema = z.number().int().min(1).max(5)
const graphVersionSchema = z.string().regex(/^v\d+\.\d+$/)
const youtubePrivacySchema = z.enum(['public', 'unlisted', 'private'])

const queueStatePriority: Record<QueueState, number> = {
  completed: 4,
  publishing: 3,
  comment_pending: 3,
  commenting: 3,
  scheduled: 2,
  retry_wait: 2,
  review: 1,
  comment_failed: 1,
  comment_review: 1,
  cancelled: 0
}

/** Redacts platform tokens, client secrets, and Authorization scheme payloads before persistence. */
export function redactSecrets(text: string): string {
  return text
    .replace(
      /\b(access_token|refresh_token|client_secret|appsecret_proof)=([^&\s"')]+)/gi,
      '$1=[REDACTED]'
    )
    .replace(
      /("(?:access_token|refresh_token|client_secret|appsecret_proof)"\s*:\s*")([^"]+)(")/gi,
      '$1[REDACTED]$3'
    )
    .replace(/\b(Bearer|OAuth)\s+([^\s"')]+)/gi, '$1 [REDACTED]')
}

function tableExists(db: DatabaseSync, table: string): boolean {
  return Boolean(
    db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1").get(table)
  )
}

function tableColumns(db: DatabaseSync, table: string): Set<string> {
  return new Set(
    db
      .prepare(`PRAGMA table_info(${table})`)
      .all()
      .map((row) => String(row.name))
  )
}

function addMissingColumns(
  db: DatabaseSync,
  table: string,
  specs: ReadonlyArray<readonly [string, string]>
): void {
  const existing = tableColumns(db, table)
  for (const [column, definition] of specs) {
    if (!existing.has(column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
    }
  }
}

function parseStoredTags(raw: string | null | undefined): string[] {
  if (!raw) return []
  const trimmed = raw.trim()
  if (!trimmed) return []
  if (trimmed.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (Array.isArray(parsed)) {
        return parseTags(parsed.filter((item): item is string => typeof item === 'string'))
      }
    } catch {
      // Fall back to raw tag parsing when legacy/manual values are not valid JSON arrays.
    }
  }
  return parseTags(trimmed)
}

function normalizeQueueContent(input: {
  title?: string
  description?: string
  tags?: string[] | string
  caption?: string
}): { title: string; description: string; tags: string[]; caption: string } {
  const hasStructuredFields =
    input.title !== undefined || input.description !== undefined || input.tags !== undefined
  const title = (input.title ?? '').trim()
  const description = hasStructuredFields
    ? (input.description ?? '').trim()
    : (input.caption ?? '').trim()
  const tags = parseTags(input.tags ?? [])
  const caption = composeMetaCaption({ title, description, tags }) || title || description
  return { title, description, tags, caption }
}

function decodeRows(rows: unknown): QueueItem[] {
  return (
    rows as Array<
      Omit<
        QueueItem,
        'title' | 'description' | 'tags' | 'locked' | 'retryCount' | 'nextRetryAt' | 'retryStage'
      > & {
        title?: string | null
        description?: string | null
        tags?: string | null
        locked: number
        retryCount?: number
        nextRetryAt?: string | null
        retryStage?: 'publish' | 'comment' | null
      }
    >
  ).map((row) => ({
    ...row,
    title: row.title ?? '',
    description: row.description ?? '',
    tags: parseStoredTags(row.tags),
    locked: row.locked === 1,
    retryCount: Number(row.retryCount ?? 0),
    nextRetryAt: row.nextRetryAt ?? null,
    retryStage: row.retryStage ?? null
  }))
}

interface RawChannelRow {
  id: string
  name: string
  platform: ChannelPlatform
  connectionId: string | null
  enabled: number
  linkedPageId: string | null
  lastImportDir: string | null
  youtubePrivacy: string | null
  youtubeMadeForKids: number
}

function normalizeYoutubePrivacy(value: string | null | undefined): YouTubePrivacyStatus {
  if (value === 'unlisted' || value === 'private') return value
  return 'public'
}

function decodeChannel(row: RawChannelRow): Channel {
  const channel: Channel = {
    id: row.id,
    name: row.name,
    platform: row.platform,
    connectionId: row.connectionId ?? null,
    enabled: row.enabled === 1,
    linkedPageId: row.linkedPageId ?? null,
    lastImportDir: row.lastImportDir ?? null
  }
  if (row.platform === 'youtube') {
    channel.youtubePrivacy = normalizeYoutubePrivacy(row.youtubePrivacy)
    channel.youtubeMadeForKids = row.youtubeMadeForKids === 1
  }
  return channel
}

interface RawConnectionRow {
  id: string
  provider: PlatformProvider
  externalAccountId: string
  name: string
  appId: string
  configId: string
  graphVersion: string
  status: PlatformConnectionStatus
  lastError: string | null
  grantedScopes: string
  declinedScopes: string
  connectedAt: string
  updatedAt: string
}

function decodeConnection(row: RawConnectionRow): PlatformConnectionSummary {
  return {
    id: row.id,
    provider: row.provider,
    externalAccountId: row.externalAccountId,
    metaUserId: row.externalAccountId,
    name: row.name,
    appId: row.appId,
    configId: row.configId,
    graphVersion: row.graphVersion,
    status: row.status,
    lastError: row.lastError ?? null,
    grantedScopes: JSON.parse(row.grantedScopes) as string[],
    declinedScopes: JSON.parse(row.declinedScopes) as string[],
    connectedAt: row.connectedAt,
    updatedAt: row.updatedAt
  }
}

interface RawAuditRow {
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

function decodeAuditEvent(row: RawAuditRow): AuditEvent {
  return {
    id: Number(row.id),
    createdAt: row.createdAt,
    level: row.level,
    category: row.category,
    connectionId: row.connectionId ?? null,
    channelId: row.channelId ?? null,
    queueItemId:
      row.queueItemId === null || row.queueItemId === undefined ? null : Number(row.queueItemId),
    summary: row.summary,
    detail: row.detail ?? null
  }
}

function scheduleSlotsChanged(
  previous: NormalizedChannelSchedule,
  next: NormalizedChannelSchedule
): boolean {
  return (
    JSON.stringify(previous.weekdays) !== JSON.stringify(next.weekdays) ||
    JSON.stringify(previous.times) !== JSON.stringify(next.times) ||
    JSON.stringify(previous.excludedDates) !== JSON.stringify(next.excludedDates) ||
    JSON.stringify(previous.pausedRanges) !== JSON.stringify(next.pausedRanges)
  )
}

export class ImportQueue {
  private readonly db: DatabaseSync
  private txDepth = 0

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
      const columns = tableColumns(this.db, 'import_queue')
      if (!columns.has('state')) {
        this.db.exec("ALTER TABLE import_queue ADD COLUMN state TEXT NOT NULL DEFAULT 'scheduled'")
      }
      addMissingColumns(this.db, 'import_queue', [
        ['remotePostId', 'TEXT'],
        ['remoteCommentId', 'TEXT'],
        ['error', 'TEXT']
      ])
      if (
        tableExists(this.db, 'meta_connections') &&
        !tableExists(this.db, 'platform_connections')
      ) {
        this.db.exec('ALTER TABLE meta_connections RENAME TO platform_connections')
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
        CREATE TABLE IF NOT EXISTS platform_connections (
          id TEXT PRIMARY KEY,
          provider TEXT NOT NULL DEFAULT 'meta',
          externalAccountId TEXT NOT NULL,
          name TEXT NOT NULL,
          appId TEXT NOT NULL,
          configId TEXT NOT NULL,
          graphVersion TEXT NOT NULL,
          status TEXT NOT NULL,
          lastError TEXT,
          grantedScopes TEXT NOT NULL DEFAULT '[]',
          declinedScopes TEXT NOT NULL DEFAULT '[]',
          connectedAt TEXT NOT NULL,
          updatedAt TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS audit_events (
          id INTEGER PRIMARY KEY,
          createdAt TEXT NOT NULL,
          level TEXT NOT NULL,
          category TEXT NOT NULL,
          connectionId TEXT,
          channelId TEXT,
          queueItemId INTEGER,
          summary TEXT NOT NULL,
          detail TEXT
        );
        CREATE INDEX IF NOT EXISTS audit_events_created_idx ON audit_events(createdAt DESC, id DESC);
        CREATE TABLE IF NOT EXISTS app_settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS app_secrets (
          key TEXT PRIMARY KEY,
          encrypted BLOB NOT NULL
        );
      `)
      const connectionColumns = tableColumns(this.db, 'platform_connections')
      if (!connectionColumns.has('provider')) {
        this.db.exec(
          "ALTER TABLE platform_connections ADD COLUMN provider TEXT NOT NULL DEFAULT 'meta'"
        )
      }
      if (connectionColumns.has('metaUserId') && !connectionColumns.has('externalAccountId')) {
        this.db.exec(
          'ALTER TABLE platform_connections RENAME COLUMN metaUserId TO externalAccountId'
        )
      }
      addMissingColumns(this.db, 'desktop_preferences', [
        ['notifications', 'INTEGER NOT NULL DEFAULT 1']
      ])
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
      addMissingColumns(this.db, 'import_channels', [
        ['connectionId', 'TEXT REFERENCES platform_connections(id)'],
        ['enabled', 'INTEGER NOT NULL DEFAULT 1'],
        ['linkedPageId', 'TEXT'],
        ['lastImportDir', 'TEXT'],
        ['youtubePrivacy', "TEXT NOT NULL DEFAULT 'public'"],
        ['youtubeMadeForKids', 'INTEGER NOT NULL DEFAULT 0']
      ])
      addMissingColumns(this.db, 'channel_schedules', [
        ['excludedDates', "TEXT NOT NULL DEFAULT '[]'"],
        ['pausedRanges', "TEXT NOT NULL DEFAULT '[]'"]
      ])
      const hadDescriptionColumn = tableColumns(this.db, 'import_queue').has('description')
      addMissingColumns(this.db, 'import_queue', [
        ['retryCount', 'INTEGER NOT NULL DEFAULT 0'],
        ['nextRetryAt', 'TEXT'],
        ['retryStage', 'TEXT'],
        ['title', "TEXT NOT NULL DEFAULT ''"],
        ['description', "TEXT NOT NULL DEFAULT ''"],
        ['tags', "TEXT NOT NULL DEFAULT ''"]
      ])
      if (!hadDescriptionColumn) {
        this.db.exec(
          "UPDATE import_queue SET description = caption, tags = '[]' WHERE description = '' AND caption <> ''"
        )
      }
      this.backfillLegacyConnection()
    })
  }

  private backfillLegacyConnection(): void {
    const hasLegacyChannel = this.db
      .prepare('SELECT 1 FROM import_channels WHERE connectionId IS NULL LIMIT 1')
      .get()
    if (!hasLegacyChannel) return
    const nowIso = new Date().toISOString()
    this.db
      .prepare(
        `INSERT OR IGNORE INTO platform_connections (
          id, provider, externalAccountId, name, appId, configId, graphVersion, status,
          lastError, grantedScopes, declinedScopes, connectedAt, updatedAt
        ) VALUES (?, 'meta', ?, ?, ?, ?, ?, 'active', NULL, '[]', '[]', ?, ?)`
      )
      .run(
        LEGACY_CONNECTION_ID,
        'legacy',
        'Kết nối Meta hiện tại',
        process.env.META_APP_ID ?? '',
        process.env.META_CONFIG_ID ?? '',
        process.env.META_GRAPH_VERSION || 'v26.0',
        nowIso,
        nowIso
      )
    this.db
      .prepare('UPDATE import_channels SET connectionId = ? WHERE connectionId IS NULL')
      .run(LEGACY_CONNECTION_ID)
  }

  close(): void {
    this.db.close()
  }

  channels(): Channel[] {
    const rows = this.db
      .prepare(
        `SELECT id, name, platform, connectionId, enabled, linkedPageId, lastImportDir,
                youtubePrivacy, youtubeMadeForKids
         FROM import_channels ORDER BY platform, name, id`
      )
      .all() as unknown as RawChannelRow[]
    return rows.map(decodeChannel)
  }

  saveChannels(channels: ChannelInput[], credentials = new Map<string, Buffer>()): void {
    const save = this.db.prepare(`
      INSERT INTO import_channels (
        id, name, platform, connectionId, enabled, linkedPageId, lastImportDir,
        youtubePrivacy, youtubeMadeForKids
      ) VALUES (
        @id, @name, @platform, @connectionId, @enabled, @linkedPageId, @lastImportDir,
        @youtubePrivacy, @youtubeMadeForKids
      )
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        platform = excluded.platform,
        connectionId = COALESCE(excluded.connectionId, import_channels.connectionId),
        enabled = COALESCE(@enabledOverride, import_channels.enabled),
        linkedPageId = COALESCE(excluded.linkedPageId, import_channels.linkedPageId),
        lastImportDir = COALESCE(excluded.lastImportDir, import_channels.lastImportDir),
        youtubePrivacy = COALESCE(@youtubePrivacyOverride, import_channels.youtubePrivacy),
        youtubeMadeForKids = COALESCE(@youtubeMadeForKidsOverride, import_channels.youtubeMadeForKids)
    `)
    this.transaction(() => {
      const saveCredentials = this.db.prepare(
        'INSERT OR REPLACE INTO channel_credentials VALUES (?, ?)'
      )
      for (const channel of channels) {
        const privacy =
          channel.youtubePrivacy !== undefined
            ? youtubePrivacySchema.parse(channel.youtubePrivacy)
            : null
        save.run({
          id: channel.id,
          name: channel.name,
          platform: channel.platform,
          connectionId: channel.connectionId ?? null,
          enabled: channel.enabled === undefined ? 1 : Number(channel.enabled),
          enabledOverride: channel.enabled === undefined ? null : Number(channel.enabled),
          linkedPageId: channel.linkedPageId ?? null,
          lastImportDir: channel.lastImportDir ?? null,
          youtubePrivacy: privacy ?? 'public',
          youtubePrivacyOverride: privacy,
          youtubeMadeForKids: Number(channel.youtubeMadeForKids ?? false),
          youtubeMadeForKidsOverride:
            channel.youtubeMadeForKids === undefined ? null : Number(channel.youtubeMadeForKids)
        })
        const encrypted = credentials.get(channel.id)
        if (encrypted) saveCredentials.run(channel.id, encrypted)
      }
    })
  }

  /** Lists all saved platform connections ordered by original connection time. */
  listConnections(): PlatformConnectionSummary[] {
    const rows = this.db
      .prepare(
        `SELECT id, provider, externalAccountId, name, appId, configId, graphVersion, status, lastError,
                grantedScopes, declinedScopes, connectedAt, updatedAt
         FROM platform_connections ORDER BY connectedAt, id`
      )
      .all() as unknown as RawConnectionRow[]
    return rows.map(decodeConnection)
  }

  /**
   * Upserts a platform connection and attaches its channels, reassigning shared channels
   * from previous connections without creating duplicate channel rows or dropping queues.
   */
  saveConnection(
    input: SaveConnectionInput,
    credentials = new Map<string, Buffer>(),
    now = new Date()
  ): SaveConnectionResult {
    const provider: PlatformProvider = input.provider ?? 'meta'
    const externalAccountId = input.externalAccountId ?? input.metaUserId
    if (!externalAccountId) {
      throw new Error('Thiếu mã định danh tài khoản cho kết nối.')
    }
    const connectionId = input.id ?? `${provider}:${externalAccountId}`
    const nowIso = now.toISOString()
    return this.transaction(() => {
      this.upsertConnectionRecord(connectionId, provider, externalAccountId, input, nowIso)
      const { savedIds, reassignedChannelIds } = this.upsertConnectionChannels(
        connectionId,
        input.channels,
        credentials
      )
      if (connectionId !== LEGACY_CONNECTION_ID) {
        this.db
          .prepare(
            `DELETE FROM platform_connections
             WHERE id = ?
               AND NOT EXISTS (SELECT 1 FROM import_channels WHERE connectionId = ?)`
          )
          .run(LEGACY_CONNECTION_ID, LEGACY_CONNECTION_ID)
      }
      const connectionRow = this.db
        .prepare(
          `SELECT id, provider, externalAccountId, name, appId, configId, graphVersion, status, lastError,
                  grantedScopes, declinedScopes, connectedAt, updatedAt
           FROM platform_connections WHERE id = ?`
        )
        .get(connectionId) as unknown as RawConnectionRow
      return {
        connection: decodeConnection(connectionRow),
        channels: this.channels().filter((channel) => savedIds.has(channel.id)),
        reassignedChannelIds
      }
    })
  }

  private upsertConnectionRecord(
    connectionId: string,
    provider: PlatformProvider,
    externalAccountId: string,
    input: SaveConnectionInput,
    nowIso: string
  ): void {
    this.db
      .prepare(
        `INSERT INTO platform_connections (
          id, provider, externalAccountId, name, appId, configId, graphVersion, status,
          lastError, grantedScopes, declinedScopes, connectedAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'active', NULL, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          provider = excluded.provider,
          externalAccountId = excluded.externalAccountId,
          name = excluded.name,
          appId = excluded.appId,
          configId = excluded.configId,
          graphVersion = excluded.graphVersion,
          status = 'active',
          lastError = NULL,
          grantedScopes = excluded.grantedScopes,
          declinedScopes = excluded.declinedScopes,
          updatedAt = excluded.updatedAt`
      )
      .run(
        connectionId,
        provider,
        externalAccountId,
        input.name,
        input.appId,
        input.configId,
        input.graphVersion,
        JSON.stringify(input.grantedScopes),
        JSON.stringify(input.declinedScopes),
        nowIso,
        nowIso
      )
  }

  private upsertConnectionChannels(
    connectionId: string,
    channels: SaveConnectionChannelInput[],
    credentials: Map<string, Buffer>
  ): { savedIds: Set<string>; reassignedChannelIds: string[] } {
    const selectExisting = this.db.prepare(
      `SELECT connectionId, enabled, linkedPageId, youtubePrivacy, youtubeMadeForKids
       FROM import_channels WHERE id = ?`
    )
    const insertChannel = this.db.prepare(
      `INSERT INTO import_channels (
        id, name, platform, connectionId, enabled, linkedPageId, lastImportDir,
        youtubePrivacy, youtubeMadeForKids
      ) VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`
    )
    const updateChannel = this.db.prepare(
      `UPDATE import_channels
       SET name = ?, platform = ?, connectionId = ?, enabled = ?, linkedPageId = ?,
           youtubePrivacy = ?, youtubeMadeForKids = ?
       WHERE id = ?`
    )
    const saveCredentials = this.db.prepare(
      'INSERT OR REPLACE INTO channel_credentials VALUES (?, ?)'
    )

    const reassignedChannelIds: string[] = []
    const savedIds = new Set<string>()
    for (const channel of channels) {
      savedIds.add(channel.id)
      const privacy =
        channel.youtubePrivacy !== undefined
          ? youtubePrivacySchema.parse(channel.youtubePrivacy)
          : undefined
      const existing = selectExisting.get(channel.id) as
        | {
            connectionId: string | null
            enabled: number
            linkedPageId: string | null
            youtubePrivacy: string
            youtubeMadeForKids: number
          }
        | undefined
      if (existing) {
        if (existing.connectionId !== null && existing.connectionId !== connectionId) {
          reassignedChannelIds.push(channel.id)
        }
        const nextEnabled =
          channel.enabled === undefined ? existing.enabled : Number(channel.enabled)
        const nextLinkedPageId =
          channel.linkedPageId === undefined ? existing.linkedPageId : channel.linkedPageId
        const nextYoutubePrivacy = privacy ?? existing.youtubePrivacy
        const nextYoutubeMadeForKids =
          channel.youtubeMadeForKids === undefined
            ? existing.youtubeMadeForKids
            : Number(channel.youtubeMadeForKids)
        updateChannel.run(
          channel.name,
          channel.platform,
          connectionId,
          nextEnabled,
          nextLinkedPageId,
          nextYoutubePrivacy,
          nextYoutubeMadeForKids,
          channel.id
        )
      } else {
        insertChannel.run(
          channel.id,
          channel.name,
          channel.platform,
          connectionId,
          channel.enabled === undefined ? 1 : Number(channel.enabled),
          channel.linkedPageId ?? null,
          privacy ?? 'public',
          Number(channel.youtubeMadeForKids ?? false)
        )
      }
      const encrypted = credentials.get(channel.id)
      if (encrypted) saveCredentials.run(channel.id, encrypted)
    }
    return { savedIds, reassignedChannelIds }
  }

  /** Updates connection health status and sanitized error note. */
  setConnectionStatus(
    id: string,
    status: PlatformConnectionStatus,
    lastError: string | null = null,
    now = new Date()
  ): void {
    const sanitizedError = lastError === null ? null : redactSecrets(lastError)
    this.db
      .prepare(
        'UPDATE platform_connections SET status = ?, lastError = ?, updatedAt = ? WHERE id = ?'
      )
      .run(status, sanitizedError, now.toISOString(), id)
  }

  /** Removes stored channel credentials for a connection while keeping app_secrets for reconnect. */
  disconnectConnection(id: string, now = new Date()): void {
    this.transaction(() => {
      this.db
        .prepare(
          `DELETE FROM channel_credentials
           WHERE channelId IN (SELECT id FROM import_channels WHERE connectionId = ?)`
        )
        .run(id)
      this.db
        .prepare(
          "UPDATE platform_connections SET status = 'disconnected', lastError = NULL, updatedAt = ? WHERE id = ?"
        )
        .run(now.toISOString(), id)
    })
  }

  /** Persists default privacy and made-for-kids settings for a YouTube channel. */
  setChannelYoutubeOptions(
    channelId: string,
    options: { privacyStatus: YouTubePrivacyStatus; madeForKids: boolean }
  ): Channel {
    const privacyStatus = youtubePrivacySchema.parse(options.privacyStatus)
    const madeForKids = z.boolean().parse(options.madeForKids)
    return this.transaction(() => {
      const existing = this.db
        .prepare('SELECT platform FROM import_channels WHERE id = ?')
        .get(channelId) as { platform: ChannelPlatform } | undefined
      if (!existing) throw new Error('Kênh đã chọn không tồn tại.')
      if (existing.platform !== 'youtube') {
        throw new Error(
          'Chỉ kênh YouTube mới hỗ trợ cài đặt quyền riêng tư và nội dung cho trẻ em.'
        )
      }
      this.db
        .prepare(
          'UPDATE import_channels SET youtubePrivacy = ?, youtubeMadeForKids = ? WHERE id = ?'
        )
        .run(privacyStatus, Number(madeForKids), channelId)
      return this.channels().find((channel) => channel.id === channelId)!
    })
  }

  /** Persists encrypted OAuth credentials for an existing channel (e.g. after token refresh). */
  saveCredentials(channelId: string, encrypted: Buffer): void {
    this.db
      .prepare('INSERT OR REPLACE INTO channel_credentials (channelId, encrypted) VALUES (?, ?)')
      .run(channelId, encrypted)
  }

  /** Stores an encrypted secret blob in app_secrets. */
  setAppSecret(key: string, encrypted: Buffer): void {
    if (!key.trim()) throw new Error('Khóa bí mật không hợp lệ.')
    this.db
      .prepare('INSERT OR REPLACE INTO app_secrets (key, encrypted) VALUES (?, ?)')
      .run(key, encrypted)
  }

  /** Reads an encrypted secret blob from app_secrets. */
  getAppSecret(key: string): Buffer | null {
    const value = this.db
      .prepare('SELECT encrypted FROM app_secrets WHERE key = ?')
      .get(key)?.encrypted
    return value instanceof Uint8Array ? Buffer.from(value) : null
  }

  /** Checks whether an encrypted secret exists in app_secrets. */
  hasAppSecret(key: string): boolean {
    return Boolean(this.db.prepare('SELECT 1 FROM app_secrets WHERE key = ? LIMIT 1').get(key))
  }

  /** Deletes an encrypted secret from app_secrets. */
  deleteAppSecret(key: string): void {
    this.db.prepare('DELETE FROM app_secrets WHERE key = ?').run(key)
  }

  /** Persists the last folder used to import workbooks/videos for a channel. */
  setChannelLastImportDir(channelId: string, dir: string | null): void {
    const normalized = dir === null ? null : dir.trim() || null
    const result = this.db
      .prepare('UPDATE import_channels SET lastImportDir = ? WHERE id = ?')
      .run(normalized, channelId)
    if (result.changes === 0) throw new Error('Kênh đã chọn không tồn tại.')
  }

  /** Enables or disables scheduling and UI management for a specific channel. */
  setChannelEnabled(channelId: string, enabled: boolean, now = new Date()): Channel {
    return this.transaction(() => {
      const existing = this.db
        .prepare('SELECT enabled FROM import_channels WHERE id = ?')
        .get(channelId) as { enabled: number } | undefined
      if (!existing) throw new Error('Kênh đã chọn không tồn tại.')
      const wasDisabled = existing.enabled === 0
      this.db
        .prepare('UPDATE import_channels SET enabled = ? WHERE id = ?')
        .run(Number(enabled), channelId)
      if (wasDisabled && enabled && !this.channelSchedule(channelId).paused) {
        this.moveMissed(now, new Set([channelId]))
      }
      return this.channels().find((channel) => channel.id === channelId)!
    })
  }

  /** Reads persisted app settings, seeding missing Meta/YouTube defaults from environment variables. */
  appSettings(
    env: Record<string, string | undefined> = process.env,
    secretCrypto?: SecretCrypto
  ): AppSettings {
    const rows = this.db.prepare('SELECT key, value FROM app_settings').all() as Array<{
      key: string
      value: string
    }>
    const map = new Map(rows.map((row) => [row.key, row.value]))
    const seedIfMissing = (key: string, candidate: string | undefined): void => {
      const value = candidate?.trim()
      if (!map.has(key) && value) {
        this.db
          .prepare('INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)')
          .run(key, value)
        map.set(key, value)
      }
    }
    seedIfMissing('defaultMetaAppId', env.META_APP_ID)
    seedIfMissing('defaultMetaConfigId', env.META_CONFIG_ID)
    seedIfMissing('defaultMetaGraphVersion', env.META_GRAPH_VERSION)
    seedIfMissing('defaultYoutubeClientId', env.YOUTUBE_CLIENT_ID)

    const youtubeSecretEnv = env.YOUTUBE_CLIENT_SECRET?.trim()
    if (
      youtubeSecretEnv &&
      !this.hasAppSecret(DEFAULT_YOUTUBE_SECRET_KEY) &&
      secretCrypto?.canStore()
    ) {
      this.setAppSecret(DEFAULT_YOUTUBE_SECRET_KEY, secretCrypto.encrypt(youtubeSecretEnv))
    }

    const rawConcurrency = Number(map.get('maxConcurrentUploads') ?? 2)
    const maxConcurrentUploads =
      Number.isInteger(rawConcurrency) && rawConcurrency >= 1 && rawConcurrency <= 5
        ? rawConcurrency
        : 2

    return {
      defaultMetaAppId: map.get('defaultMetaAppId') ?? '',
      defaultMetaConfigId: map.get('defaultMetaConfigId') ?? '',
      defaultMetaGraphVersion: map.get('defaultMetaGraphVersion') || 'v26.0',
      maxConcurrentUploads,
      defaultYoutubeClientId: map.get('defaultYoutubeClientId') ?? '',
      hasDefaultYoutubeClientSecret: this.hasAppSecret(DEFAULT_YOUTUBE_SECRET_KEY)
    }
  }

  /** Validates and persists partial updates to app settings, encrypting any YouTube client secret. */
  updateAppSettings(patch: AppSettingsPatch, secretCrypto?: SecretCrypto): AppSettings {
    return this.transaction(() => {
      const upsert = this.db.prepare(
        `INSERT INTO app_settings (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value`
      )
      if (patch.maxConcurrentUploads !== undefined) {
        const value = maxConcurrentUploadsSchema.parse(patch.maxConcurrentUploads)
        upsert.run('maxConcurrentUploads', String(value))
      }
      if (patch.defaultMetaAppId !== undefined) {
        upsert.run('defaultMetaAppId', patch.defaultMetaAppId.trim())
      }
      if (patch.defaultMetaConfigId !== undefined) {
        upsert.run('defaultMetaConfigId', patch.defaultMetaConfigId.trim())
      }
      if (patch.defaultMetaGraphVersion !== undefined) {
        const version = patch.defaultMetaGraphVersion.trim()
        if (version) graphVersionSchema.parse(version)
        upsert.run('defaultMetaGraphVersion', version || 'v26.0')
      }
      if (patch.defaultYoutubeClientId !== undefined) {
        upsert.run('defaultYoutubeClientId', patch.defaultYoutubeClientId.trim())
      }
      if (patch.defaultYoutubeClientSecret !== undefined) {
        const secret = patch.defaultYoutubeClientSecret.trim()
        if (secret) {
          if (!secretCrypto?.canStore()) {
            throw new Error('Hệ điều hành chưa có kho lưu bí mật an toàn.')
          }
          this.setAppSecret(DEFAULT_YOUTUBE_SECRET_KEY, secretCrypto.encrypt(secret))
        } else {
          this.deleteAppSecret(DEFAULT_YOUTUBE_SECRET_KEY)
        }
      }
      return this.appSettings({})
    })
  }

  /** Appends an audit event with secret redaction and enforces the 2,000-row retention cap. */
  recordAudit(event: AuditEventInput, now = new Date()): void {
    const summary = redactSecrets(event.summary)
    const detail =
      event.detail === undefined || event.detail === null ? null : redactSecrets(event.detail)
    this.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO audit_events (
            createdAt, level, category, connectionId, channelId, queueItemId, summary, detail
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          now.toISOString(),
          event.level,
          event.category,
          event.connectionId ?? null,
          event.channelId ?? null,
          event.queueItemId ?? null,
          summary,
          detail
        )
      this.db
        .prepare(
          `DELETE FROM audit_events
           WHERE id NOT IN (
             SELECT id FROM audit_events
             ORDER BY createdAt DESC, id DESC
             LIMIT ?
           )`
        )
        .run(MAX_AUDIT_EVENTS)
    })
  }

  /** Queries local audit events newest-first with optional filters. */
  listAuditEvents(filter: AuditFilter = {}): AuditEvent[] {
    const clauses: string[] = []
    const params: Array<string | number> = []

    if (filter.connectionId !== undefined) {
      clauses.push('connectionId = ?')
      params.push(filter.connectionId)
    }
    if (filter.channelId !== undefined) {
      clauses.push('channelId = ?')
      params.push(filter.channelId)
    }
    if (filter.queueItemId !== undefined) {
      clauses.push('queueItemId = ?')
      params.push(filter.queueItemId)
    }
    if (filter.level === 'warning_or_error') {
      clauses.push("level IN ('warning', 'error')")
    } else if (filter.level !== undefined) {
      clauses.push('level = ?')
      params.push(filter.level)
    }
    if (filter.category !== undefined) {
      clauses.push('category = ?')
      params.push(filter.category)
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : ''
    const limit =
      filter.limit !== undefined && Number.isFinite(filter.limit)
        ? Math.max(1, Math.trunc(filter.limit))
        : DEFAULT_AUDIT_LIMIT

    const rows = this.db
      .prepare(
        `SELECT id, createdAt, level, category, connectionId, channelId, queueItemId, summary, detail
         FROM audit_events ${where}
         ORDER BY createdAt DESC, id DESC
         LIMIT ?`
      )
      .all(...params, limit) as unknown as RawAuditRow[]
    return rows.map(decodeAuditEvent)
  }

  list(): QueueItem[] {
    return decodeRows(
      this.db.prepare(`SELECT ${queueColumns} FROM import_queue ORDER BY scheduledAt, id`).all()
    )
  }

  channelSchedule(id: string): NormalizedChannelSchedule {
    const row = this.db
      .prepare(
        'SELECT weekdays, times, paused, excludedDates, pausedRanges FROM channel_schedules WHERE channelId = ?'
      )
      .get(id) as
      | {
          weekdays: string
          times: string
          paused: number
          excludedDates: string
          pausedRanges: string
        }
      | undefined
    if (!row) {
      return structuredClone(defaultSchedule)
    }
    return normalizeChannelSchedule({
      weekdays: JSON.parse(row.weekdays),
      times: JSON.parse(row.times),
      paused: row.paused === 1,
      excludedDates: JSON.parse(row.excludedDates || '[]'),
      pausedRanges: JSON.parse(row.pausedRanges || '[]')
    })
  }

  setChannelSchedule(
    id: string,
    input: ChannelSchedule,
    now = new Date()
  ): NormalizedChannelSchedule {
    const settings = normalizeChannelSchedule(input)
    return this.transaction(() => {
      if (!this.db.prepare('SELECT 1 FROM import_channels WHERE id = ?').get(id)) {
        throw new Error('Kênh đã chọn không tồn tại.')
      }
      return this.applySingleChannelSchedule(id, settings, true, now)
    })
  }

  /** Atomically applies schedule settings across multiple channels, reflowing each independently. */
  applyChannelScheduleBulk(
    settings: ChannelSchedule,
    channelIds: string[],
    options?: { includePaused?: boolean },
    now = new Date()
  ): void {
    const normalized = normalizeChannelSchedule(settings)
    if (channelIds.length === 0) {
      throw new Error('Chọn ít nhất một kênh để áp dụng lịch.')
    }
    const uniqueIds: string[] = []
    const seenIds = new Set<string>()
    for (const rawId of channelIds) {
      const id = rawId.trim()
      if (!id) throw new Error('Mã kênh không hợp lệ.')
      if (!seenIds.has(id)) {
        seenIds.add(id)
        uniqueIds.push(id)
      }
    }

    this.transaction(() => {
      const connectionIds = new Set<string>()
      const selectChannel = this.db.prepare('SELECT connectionId FROM import_channels WHERE id = ?')
      for (const channelId of uniqueIds) {
        const row = selectChannel.get(channelId) as { connectionId: string | null } | undefined
        if (!row) throw new Error('Kênh đã chọn không tồn tại.')
        if (row.connectionId) connectionIds.add(row.connectionId)
      }

      const includePaused = Boolean(options?.includePaused)
      for (const channelId of uniqueIds) {
        this.applySingleChannelSchedule(channelId, normalized, includePaused, now)
      }

      this.recordAudit(
        {
          level: 'info',
          category: 'schedule',
          connectionId: connectionIds.size === 1 ? [...connectionIds][0] : null,
          channelId: uniqueIds.length === 1 ? uniqueIds[0] : null,
          summary: `Áp dụng lịch đăng hàng loạt cho ${uniqueIds.length} kênh`,
          detail: `Kênh: ${uniqueIds.join(', ')}`
        },
        now
      )
    })
  }

  private applySingleChannelSchedule(
    channelId: string,
    normalized: NormalizedChannelSchedule,
    includePaused: boolean,
    now: Date
  ): NormalizedChannelSchedule {
    const previous = this.channelSchedule(channelId)
    const nextSettings: NormalizedChannelSchedule = {
      ...normalized,
      paused: includePaused ? normalized.paused : previous.paused
    }
    this.saveChannelScheduleRow(channelId, nextSettings)
    if (scheduleSlotsChanged(previous, nextSettings)) {
      this.reflowChannel(channelId, now, nextSettings)
    } else if (previous.paused && !nextSettings.paused) {
      this.moveMissed(now, new Set([channelId]))
    }
    return nextSettings
  }

  private saveChannelScheduleRow(channelId: string, settings: NormalizedChannelSchedule): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO channel_schedules (
          channelId, weekdays, times, paused, excludedDates, pausedRanges
        ) VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        channelId,
        JSON.stringify(settings.weekdays),
        JSON.stringify(settings.times),
        Number(settings.paused),
        JSON.stringify(settings.excludedDates),
        JSON.stringify(settings.pausedRanges)
      )
  }

  private queueItemById(id: number): QueueItem | undefined {
    return decodeRows(
      this.db.prepare(`SELECT ${queueColumns} FROM import_queue WHERE id = ?`).all(id)
    )[0]
  }

  private requireQueueItem(
    id: number,
    expectedState: QueueState,
    wrongStateMessage: string
  ): QueueItem {
    const existing = this.queueItemById(id)
    if (!existing) throw new Error('Không tìm thấy mục trong hàng đợi.')
    if (existing.state !== expectedState) throw new Error(wrongStateMessage)
    return existing
  }

  private channelConnectionId(channelId: string): string | null {
    const row = this.db
      .prepare('SELECT connectionId FROM import_channels WHERE id = ?')
      .get(channelId) as { connectionId: string | null } | undefined
    return row?.connectionId ?? null
  }

  /** Updates title, description, tags, caption, and comment for a waiting scheduled item using platform rules. */
  updateScheduledItem(id: number, input: UpdateScheduledInput): QueueItem {
    const comment = input.comment.trim()
    return this.transaction(() => {
      const existing = this.requireQueueItem(
        id,
        'scheduled',
        'Chỉ có thể sửa nội dung bài đang chờ.'
      )
      const channel = this.db
        .prepare('SELECT platform FROM import_channels WHERE id = ?')
        .get(existing.channelId) as { platform: ChannelPlatform } | undefined
      if (!channel) {
        throw new Error('Kênh đã chọn không tồn tại.')
      }

      const isLegacyCaptionUpdate =
        input.title === undefined && input.description === undefined && input.caption !== undefined
      const title = isLegacyCaptionUpdate ? '' : (input.title ?? '').trim()
      const description = isLegacyCaptionUpdate
        ? (input.caption ?? '').trim()
        : (input.description ?? '').trim()
      const tags = parseTags(input.tags ?? [])

      const validation = validateContentForPlatform(
        { title, description, tags, legacyFormat: false },
        channel.platform
      )
      if (validation.error) {
        throw new Error(validation.error)
      }

      const caption = composeMetaCaption({ title, description, tags }) || title || description
      const result = this.db
        .prepare(
          `UPDATE import_queue
           SET title = ?, description = ?, tags = ?, caption = ?, comment = ?
           WHERE id = ? AND state = 'scheduled'`
        )
        .run(title, description, JSON.stringify(tags), caption, comment, id)
      if (result.changes !== 1) {
        throw new Error('Chỉ có thể sửa nội dung bài đang chờ.')
      }
      const updated = this.queueItemById(id)!
      this.recordAudit({
        level: 'info',
        category: 'schedule',
        connectionId: this.channelConnectionId(updated.channelId),
        channelId: updated.channelId,
        queueItemId: id,
        summary: `Cập nhật nội dung bài chờ #${id}`,
        detail: updated.caption.slice(0, 120)
      })
      return updated
    })
  }

  /** Clears manual slot lock on a scheduled item, reflows its channel, and records an audit event. */
  unlockScheduledItem(id: number, now = new Date()): QueueItem {
    return this.transaction(() => {
      const existing = this.requireQueueItem(
        id,
        'scheduled',
        'Chỉ có thể mở khóa giờ tự động cho bài đang chờ.'
      )
      this.db
        .prepare("UPDATE import_queue SET locked = 0 WHERE id = ? AND state = 'scheduled'")
        .run(id)
      this.reflowChannel(existing.channelId, now, this.channelSchedule(existing.channelId))
      const updated = this.queueItemById(id)!
      this.recordAudit(
        {
          level: 'info',
          category: 'schedule',
          connectionId: this.channelConnectionId(updated.channelId),
          channelId: updated.channelId,
          queueItemId: id,
          summary: `Mở khóa bài #${id} về lịch tự động`,
          detail: `Giờ đăng mới: ${updated.scheduledAt}`
        },
        now
      )
      return updated
    })
  }

  /** Requeues a review item without remotePostId to the next free future slot on its channel. */
  requeueReviewItem(id: number, now = new Date()): QueueItem {
    return this.transaction(() => {
      const existing = this.requireQueueItem(
        id,
        'review',
        'Chỉ có thể xếp lại lịch cho bài đang ở trạng thái cần kiểm tra.'
      )
      if (existing.remotePostId !== null) {
        throw new Error('Bài này đã có ID bài đăng trên Meta, không thể xếp lịch đăng lại.')
      }
      const occupiedRows = this.db
        .prepare(
          "SELECT scheduledAt FROM import_queue WHERE channelId = ? AND state <> 'cancelled' AND id <> ?"
        )
        .all(existing.channelId, id) as Array<{ scheduledAt: string }>
      const occupied = new Set(occupiedRows.map((row) => row.scheduledAt))
      const schedule = this.channelSchedule(existing.channelId)
      const slot = nextSlot(now.getTime(), occupied, schedule)
      const result = this.db
        .prepare(
          `UPDATE import_queue
           SET state = 'scheduled',
               scheduledAt = ?,
               locked = 0,
               error = NULL,
               retryCount = 0,
               nextRetryAt = NULL,
               retryStage = NULL
           WHERE id = ? AND state = 'review' AND remotePostId IS NULL`
        )
        .run(slot, id)
      if (result.changes !== 1) {
        throw new Error('Không thể xếp lại lịch cho bài này.')
      }
      const updated = this.queueItemById(id)!
      this.recordAudit(
        {
          level: 'info',
          category: 'schedule',
          connectionId: this.channelConnectionId(updated.channelId),
          channelId: updated.channelId,
          queueItemId: id,
          summary: `Xếp lại lịch đăng cho bài cần kiểm tra #${id}`,
          detail: `Giờ đăng mới: ${slot}`
        },
        now
      )
      return updated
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
      ) {
        throw new Error('Kênh đã có bài ở giờ này.')
      }
      this.db
        .prepare('UPDATE import_queue SET scheduledAt = ?, locked = 1 WHERE id = ?')
        .run(slot, id)
    })
  }

  private static readonly cancellableBulkStates: ReadonlySet<QueueState> = new Set([
    'scheduled',
    'retry_wait',
    'review',
    'comment_failed',
    'comment_review'
  ])

  /** Cancels multiple waiting/issue queue items in one transaction, skipping in-flight or terminal rows. */
  cancelBulk(ids: number[]): BulkCancelResult {
    const uniqueIds = [...new Set(ids)]
    if (uniqueIds.length === 0) {
      return { cancelledIds: [], skippedCount: 0 }
    }

    return this.transaction(() => {
      const cancelledIds: number[] = []
      const channelIds = new Set<string>()
      const connectionIds = new Set<string | null>()
      let skippedCount = 0

      for (const id of uniqueIds) {
        const existing = this.queueItemById(id)
        if (!existing || !ImportQueue.cancellableBulkStates.has(existing.state)) {
          skippedCount++
          continue
        }
        if (!this.transition(id, existing.state, 'cancelled')) {
          skippedCount++
          continue
        }
        cancelledIds.push(id)
        channelIds.add(existing.channelId)
        connectionIds.add(this.channelConnectionId(existing.channelId))
      }

      if (cancelledIds.length > 0) {
        this.recordAudit({
          level: 'info',
          category: 'schedule',
          connectionId: connectionIds.size === 1 ? [...connectionIds][0] : null,
          channelId: channelIds.size === 1 ? [...channelIds][0] : null,
          queueItemId: cancelledIds.length === 1 ? cancelledIds[0] : null,
          summary: `Hủy hàng loạt ${cancelledIds.length} mục trong hàng đợi`,
          detail: `ID: ${cancelledIds.join(', ')}${skippedCount > 0 ? ` (bỏ qua ${skippedCount} mục)` : ''}`
        })
      }

      return { cancelledIds, skippedCount }
    })
  }

  /** Requeues eligible review items (remotePostId === null) sequentially into future channel slots. */
  requeueReviewBulk(ids: number[], now = new Date()): BulkRequeueResult {
    const uniqueIds = [...new Set(ids)]
    if (uniqueIds.length === 0) {
      return { requeuedIds: [], skippedCount: 0 }
    }

    return this.transaction(() => {
      const eligible: QueueItem[] = []
      let skippedCount = 0

      for (const id of uniqueIds) {
        const existing = this.queueItemById(id)
        if (!existing || existing.state !== 'review' || existing.remotePostId !== null) {
          skippedCount++
          continue
        }
        eligible.push(existing)
      }

      if (eligible.length === 0) {
        return { requeuedIds: [], skippedCount }
      }

      const parkSlot = this.db.prepare('UPDATE import_queue SET scheduledAt = ? WHERE id = ?')
      for (const item of eligible) {
        parkSlot.run(`swap:${item.id}`, item.id)
      }

      const occupiedByChannel = new Map<string, Set<string>>()
      const scheduleByChannel = new Map<string, NormalizedChannelSchedule>()
      const selectOccupied = this.db.prepare(
        "SELECT scheduledAt FROM import_queue WHERE channelId = ? AND state <> 'cancelled'"
      )
      const requeueUpdate = this.db.prepare(
        `UPDATE import_queue
         SET state = 'scheduled',
             scheduledAt = ?,
             locked = 0,
             error = NULL,
             retryCount = 0,
             nextRetryAt = NULL,
             retryStage = NULL
         WHERE id = ? AND state = 'review' AND remotePostId IS NULL`
      )

      const requeuedIds: number[] = []
      const channelIds = new Set<string>()
      const connectionIds = new Set<string | null>()
      const assignedDetails: string[] = []

      for (const item of eligible) {
        let occupied = occupiedByChannel.get(item.channelId)
        if (!occupied) {
          const rows = selectOccupied.all(item.channelId) as Array<{ scheduledAt: string }>
          occupied = new Set(rows.map((row) => row.scheduledAt))
          occupiedByChannel.set(item.channelId, occupied)
        }
        let schedule = scheduleByChannel.get(item.channelId)
        if (!schedule) {
          schedule = this.channelSchedule(item.channelId)
          scheduleByChannel.set(item.channelId, schedule)
        }

        const slot = nextSlot(now.getTime(), occupied, schedule)
        const result = requeueUpdate.run(slot, item.id)
        if (result.changes !== 1) {
          throw new Error('Không thể xếp lại lịch cho bài này.')
        }
        occupied.add(slot)
        requeuedIds.push(item.id)
        channelIds.add(item.channelId)
        connectionIds.add(this.channelConnectionId(item.channelId))
        assignedDetails.push(`#${item.id} -> ${slot}`)
      }

      this.recordAudit(
        {
          level: 'info',
          category: 'schedule',
          connectionId: connectionIds.size === 1 ? [...connectionIds][0] : null,
          channelId: channelIds.size === 1 ? [...channelIds][0] : null,
          queueItemId: requeuedIds.length === 1 ? requeuedIds[0] : null,
          summary: `Xếp lại lịch hàng loạt ${requeuedIds.length} bài cần kiểm tra`,
          detail: `${assignedDetails.join(', ')}${skippedCount > 0 ? ` (bỏ qua ${skippedCount} mục)` : ''}`
        },
        now
      )

      return { requeuedIds, skippedCount }
    })
  }

  /** Swaps scheduledAt between an unlocked scheduled item and its unlocked neighbor on the same channel. */
  reorderChannelItem(id: number, direction: 'up' | 'down'): QueueItem[] {
    return this.transaction(() => {
      const target = this.requireQueueItem(
        id,
        'scheduled',
        'Chỉ có thể đổi thứ tự bài đang chờ đăng.'
      )
      if (target.locked) {
        throw new Error('Bài đang đặt giờ thủ công (Đặt tay), hãy mở khóa trước khi đổi thứ tự.')
      }

      const unlocked = decodeRows(
        this.db
          .prepare(
            `SELECT ${queueColumns} FROM import_queue
             WHERE channelId = ? AND state = 'scheduled' AND locked = 0
             ORDER BY scheduledAt ASC, id ASC`
          )
          .all(target.channelId)
      )
      const index = unlocked.findIndex((item) => item.id === id)
      const neighborIndex = direction === 'up' ? index - 1 : index + 1
      const channelItems = (): QueueItem[] =>
        decodeRows(
          this.db
            .prepare(
              `SELECT ${queueColumns} FROM import_queue
               WHERE channelId = ?
               ORDER BY scheduledAt, id`
            )
            .all(target.channelId)
        )

      if (index === -1 || neighborIndex < 0 || neighborIndex >= unlocked.length) {
        return channelItems()
      }

      const current = unlocked[index]
      const neighbor = unlocked[neighborIndex]
      const move = this.db.prepare('UPDATE import_queue SET scheduledAt = ? WHERE id = ?')
      move.run(`swap:${current.id}`, current.id)
      move.run(`swap:${neighbor.id}`, neighbor.id)
      move.run(neighbor.scheduledAt, current.id)
      move.run(current.scheduledAt, neighbor.id)

      this.recordAudit({
        level: 'info',
        category: 'schedule',
        connectionId: this.channelConnectionId(target.channelId),
        channelId: target.channelId,
        queueItemId: current.id,
        summary: `Đổi vị trí bài #${current.id} (${direction === 'up' ? 'lên' : 'xuống'})`,
        detail: `Hoán đổi giờ đăng với bài #${neighbor.id}: ${current.scheduledAt} ↔ ${neighbor.scheduledAt}`
      })

      return channelItems()
    })
  }

  /** Randomly shuffles scheduledAt slots among unlocked scheduled items on one channel. */
  shuffleChannelQueue(channelId: string, randomFn: () => number = Math.random): number {
    return this.transaction(() => {
      const channelRow = this.db
        .prepare('SELECT connectionId FROM import_channels WHERE id = ?')
        .get(channelId) as { connectionId: string | null } | undefined
      if (!channelRow) {
        throw new Error('Kênh đã chọn không tồn tại.')
      }

      const unlocked = decodeRows(
        this.db
          .prepare(
            `SELECT ${queueColumns} FROM import_queue
             WHERE channelId = ? AND state = 'scheduled' AND locked = 0
             ORDER BY scheduledAt ASC, id ASC`
          )
          .all(channelId)
      )
      if (unlocked.length < 2) {
        return 0
      }

      const slots = unlocked.map((item) => item.scheduledAt)
      for (let i = slots.length - 1; i > 0; i--) {
        const raw = randomFn()
        const clamped = Number.isFinite(raw) ? Math.min(0.9999999999999999, Math.max(0, raw)) : 0
        const j = Math.floor(clamped * (i + 1))
        ;[slots[i], slots[j]] = [slots[j], slots[i]]
      }

      const move = this.db.prepare('UPDATE import_queue SET scheduledAt = ? WHERE id = ?')
      for (const item of unlocked) {
        move.run(`swap:${item.id}`, item.id)
      }
      for (let index = 0; index < unlocked.length; index++) {
        move.run(slots[index], unlocked[index].id)
      }

      this.recordAudit({
        level: 'info',
        category: 'schedule',
        connectionId: channelRow.connectionId ?? null,
        channelId,
        summary: `Trộn thứ tự ${unlocked.length} bài chờ đăng`,
        detail: `Giữ nguyên các bài đặt tay (Đặt tay); ID đã trộn: ${unlocked.map((item) => item.id).join(', ')}`
      })

      return unlocked.length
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
    this.transaction(() => {
      const interrupted = this.db
        .prepare(
          `SELECT q.id, q.channelId, q.state, q.videoPath, c.connectionId, c.platform
           FROM import_queue q
           LEFT JOIN import_channels c ON c.id = q.channelId
           WHERE q.state IN ('publishing', 'commenting')
           ORDER BY q.id`
        )
        .all() as Array<{
        id: number
        channelId: string
        state: 'publishing' | 'commenting'
        videoPath: string
        connectionId: string | null
        platform: ChannelPlatform | null
      }>
      if (interrupted.length === 0) return
      const updateInterrupted = this.db.prepare(
        `UPDATE import_queue
         SET state = ?,
             error = ?,
             retryCount = 0,
             nextRetryAt = NULL,
             retryStage = NULL
         WHERE id = ?`
      )
      const now = new Date()
      for (const row of interrupted) {
        const isYoutube = row.platform === 'youtube'
        const nextState: QueueState = row.state === 'publishing' ? 'review' : 'comment_review'
        const errorMessage =
          row.state === 'publishing'
            ? isYoutube
              ? 'Kiểm tra video trên YouTube Studio trước khi đăng lại.'
              : 'Kiểm tra Reel trên Meta trước khi đăng lại.'
            : isYoutube
              ? 'Kiểm tra trên YouTube Studio xem bình luận đã xuất hiện chưa.'
              : 'Kiểm tra trên Meta xem bình luận đã xuất hiện chưa.'
        updateInterrupted.run(nextState, errorMessage, row.id)
        this.recordAudit(
          {
            level: 'warning',
            category: 'system',
            connectionId: row.connectionId ?? null,
            channelId: row.channelId,
            queueItemId: Number(row.id),
            summary:
              row.state === 'publishing'
                ? `Khôi phục bài #${row.id} đang đăng bị gián đoạn sang cần kiểm tra`
                : `Khôi phục bình luận #${row.id} bị gián đoạn sang cần kiểm tra`,
            detail: row.videoPath
          },
          now
        )
      }
    })
  }

  rescheduleMissed(now: Date): number {
    return this.transaction(() => {
      const activeConnections = new Set(
        this.listConnections()
          .filter((connection) => connection.status === 'active')
          .map((connection) => connection.id)
      )
      const eligibleChannels = new Set(
        this.channels()
          .filter(
            (channel) =>
              channel.enabled &&
              (channel.connectionId === null || activeConnections.has(channel.connectionId))
          )
          .map((channel) => channel.id)
      )
      return this.moveMissed(now, eligibleChannels)
    })
  }

  /** Reschedules past-due scheduled items for enabled, unpaused channels of a reconnected account. */
  rescheduleMissedForConnection(connectionId: string, now = new Date()): number {
    return this.transaction(() => {
      const channelIds = new Set(
        this.channels()
          .filter((channel) => channel.connectionId === connectionId && channel.enabled)
          .map((channel) => channel.id)
      )
      if (channelIds.size === 0) return 0
      return this.moveMissed(now, channelIds)
    })
  }

  private moveMissed(now: Date, channelIds?: Set<string>): number {
    if (channelIds && channelIds.size === 0) return 0
    const rows = this.list().filter(
      (item) => item.state !== 'cancelled' && (!channelIds || channelIds.has(item.channelId))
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
      if (!schedules.has(row.channelId)) {
        schedules.set(row.channelId, this.channelSchedule(row.channelId))
      }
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
    const nowIso = now.toISOString()
    return decodeRows(
      this.db
        .prepare(
          `SELECT ${queueColumns} FROM import_queue
      WHERE (
        (state = 'scheduled' AND scheduledAt <= ?)
        OR state = 'comment_pending'
        OR (state = 'retry_wait' AND nextRetryAt IS NOT NULL AND nextRetryAt <= ?)
      )
        AND ${eligibleChannelSql}
      ORDER BY scheduledAt, id`
        )
        .all(nowIso, nowIso)
    )
  }

  claim(id: number, expectedState: 'scheduled' | 'comment_pending' | 'retry_wait'): boolean {
    if (expectedState === 'retry_wait') {
      return (
        this.db
          .prepare(
            `UPDATE import_queue
             SET state = CASE retryStage WHEN 'comment' THEN 'commenting' ELSE 'publishing' END,
                 error = NULL,
                 nextRetryAt = NULL
             WHERE id = ? AND state = 'retry_wait'
               AND retryStage IN ('publish', 'comment')
               AND ${eligibleChannelSql}`
          )
          .run(id).changes === 1
      )
    }
    return (
      this.db
        .prepare(
          `UPDATE import_queue SET state = ?, error = NULL, nextRetryAt = NULL
      WHERE id = ? AND state = ?
        AND ${eligibleChannelSql}`
        )
        .run(expectedState === 'scheduled' ? 'publishing' : 'commenting', id, expectedState)
        .changes === 1
    )
  }

  /** Transitions an active job into retry_wait with an incremented counter and nextRetryAt timestamp. */
  scheduleRetry(
    id: number,
    fromState: 'publishing' | 'commenting',
    stage: 'publish' | 'comment',
    nextRetryAt: string,
    error: string
  ): boolean {
    return (
      this.db
        .prepare(
          `UPDATE import_queue
           SET state = 'retry_wait',
               retryCount = retryCount + 1,
               nextRetryAt = ?,
               retryStage = ?,
               error = ?
           WHERE id = ? AND state = ?`
        )
        .run(nextRetryAt, stage, redactSecrets(error), id, fromState).changes === 1
    )
  }

  /** Returns an auth-blocked job to its waiting state without marking it failed or pausing its channel. */
  releaseAuthBlocked(
    id: number,
    fromState: 'publishing' | 'commenting',
    stage: 'publish' | 'comment',
    error: string
  ): boolean {
    const toState: QueueState = stage === 'publish' ? 'scheduled' : 'comment_pending'
    return (
      this.db
        .prepare(
          `UPDATE import_queue
           SET state = ?,
               error = ?,
               retryCount = 0,
               nextRetryAt = NULL,
               retryStage = NULL
           WHERE id = ? AND state = ?`
        )
        .run(toState, redactSecrets(error), id, fromState).changes === 1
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
    const sanitizedError = error === null ? null : redactSecrets(error)
    return (
      this.db
        .prepare(
          `UPDATE import_queue
           SET state = ?,
               error = ?,
               remotePostId = COALESCE(?, remotePostId),
               remoteCommentId = COALESCE(?, remoteCommentId),
               retryCount = 0,
               nextRetryAt = NULL,
               retryStage = NULL
           WHERE id = ? AND state = ?`
        )
        .run(to, sanitizedError, postId, commentId, id, from).changes === 1
    )
  }

  /** Returns non-cancelled queue states per channel keyed by lowercase video basename. */
  findExistingByFilename(filenames: string[]): Map<string, Record<string, QueueState>> {
    const targets = new Set(filenames.map(normalizeVideoBasename).filter(Boolean))
    const byFilename = new Map<string, Record<string, QueueState>>()
    if (targets.size === 0) return byFilename

    const rows = this.db
      .prepare(
        `SELECT channelId, videoPath, state
         FROM import_queue
         WHERE state <> 'cancelled'`
      )
      .all() as Array<{ channelId: string; videoPath: string; state: QueueState }>

    for (const row of rows) {
      const basename = normalizeVideoBasename(row.videoPath)
      if (!basename || !targets.has(basename)) continue
      let channels = byFilename.get(basename)
      if (!channels) {
        channels = {}
        byFilename.set(basename, channels)
      }
      const existing = channels[row.channelId]
      if (!existing || queueStatePriority[row.state] > queueStatePriority[existing]) {
        channels[row.channelId] = row.state
      }
    }
    return byFilename
  }

  add(batchId: string, rows: AddQueueRowInput[], now = new Date()): number {
    return this.transaction(() => {
      const existing = this.db
        .prepare('SELECT count FROM import_batches WHERE id = ?')
        .get(batchId) as { count: number } | undefined
      if (existing) return existing.count
      const slots = new Map(this.channels().map(({ id }) => [id, new Set<string>()]))
      const schedules = new Map<string, ChannelSchedule>()
      for (const row of this.list()) {
        if (row.state !== 'cancelled' && row.scheduledAt > now.toISOString()) {
          slots.get(row.channelId)?.add(row.scheduledAt)
        }
      }
      const count = rows.reduce((total, row) => total + new Set(row.channelIds).size, 0)
      this.db.prepare('INSERT INTO import_batches VALUES (?, ?)').run(batchId, count)
      const insert = this.db.prepare(
        `INSERT INTO import_queue (
          batchId, channelId, videoPath, title, description, tags, caption, comment, scheduledAt
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      for (const row of rows) {
        const content = normalizeQueueContent(row)
        const tagsJson = JSON.stringify(content.tags)
        for (const channelId of new Set(row.channelIds)) {
          const occupied = slots.get(channelId)
          if (!occupied) throw new Error('Kênh đã chọn không tồn tại.')
          if (!schedules.has(channelId)) schedules.set(channelId, this.channelSchedule(channelId))
          const scheduledAt = nextSlot(now.getTime(), occupied, schedules.get(channelId)!)
          insert.run(
            batchId,
            channelId,
            row.videoPath,
            content.title,
            content.description,
            tagsJson,
            content.caption,
            row.comment,
            scheduledAt
          )
          occupied.add(scheduledAt)
        }
      }
      return count
    })
  }

  private transaction<T>(action: () => T): T {
    const depth = this.txDepth
    const savepoint = `sp_${depth}`
    this.db.exec(depth === 0 ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${savepoint}`)
    this.txDepth++
    try {
      const result = action()
      this.db.exec(depth === 0 ? 'COMMIT' : `RELEASE ${savepoint}`)
      return result
    } catch (error) {
      this.db.exec(depth === 0 ? 'ROLLBACK' : `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`)
      throw error
    } finally {
      this.txDepth--
    }
  }
}
