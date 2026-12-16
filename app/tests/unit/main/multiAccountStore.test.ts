import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, it } from 'vitest'
import { ImportQueue } from '../../../src/main/import/importQueue'

it('upgrades a Phase 1 SQLite database idempotently with legacy:default backfill', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'handle-tt-legacy-db-'))
  const filePath = join(folder, 'import-queue.sqlite')

  try {
    const raw = new DatabaseSync(filePath)
    raw.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE import_channels (
        id TEXT PRIMARY KEY, name TEXT NOT NULL, platform TEXT NOT NULL
      );
      CREATE TABLE import_batches (
        id TEXT PRIMARY KEY, count INTEGER NOT NULL
      );
      CREATE TABLE import_queue (
        id INTEGER PRIMARY KEY, batchId TEXT NOT NULL REFERENCES import_batches(id),
        channelId TEXT NOT NULL REFERENCES import_channels(id), videoPath TEXT NOT NULL,
        caption TEXT NOT NULL, comment TEXT NOT NULL, scheduledAt TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'scheduled', remotePostId TEXT, remoteCommentId TEXT,
        error TEXT, locked INTEGER NOT NULL DEFAULT 0
      );
      CREATE UNIQUE INDEX import_queue_slot ON import_queue(channelId, scheduledAt)
        WHERE state <> 'cancelled';
      CREATE TABLE scheduler_settings (id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL);
      CREATE TABLE desktop_preferences (
        id INTEGER PRIMARY KEY CHECK (id = 1), keepInTray INTEGER NOT NULL, notifications INTEGER NOT NULL DEFAULT 1
      );
      CREATE TABLE channel_credentials (
        channelId TEXT PRIMARY KEY REFERENCES import_channels(id), encrypted BLOB NOT NULL
      );
      CREATE TABLE channel_schedules (
        channelId TEXT PRIMARY KEY REFERENCES import_channels(id),
        weekdays TEXT NOT NULL, times TEXT NOT NULL, paused INTEGER NOT NULL
      );
    `)
    raw
      .prepare('INSERT INTO import_channels (id, name, platform) VALUES (?, ?, ?)')
      .run('facebook:1', 'Legacy Page', 'facebook')
    raw
      .prepare('INSERT INTO channel_credentials (channelId, encrypted) VALUES (?, ?)')
      .run('facebook:1', Buffer.from('dpapi-cipher'))
    raw
      .prepare(
        'INSERT INTO channel_schedules (channelId, weekdays, times, paused) VALUES (?, ?, ?, ?)'
      )
      .run('facebook:1', JSON.stringify([1, 3, 5]), JSON.stringify(['09:00']), 0)
    raw.prepare('INSERT INTO import_batches (id, count) VALUES (?, ?)').run('batch-1', 1)
    raw
      .prepare(
        `INSERT INTO import_queue (id, batchId, channelId, videoPath, caption, comment, scheduledAt, state, locked)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'scheduled', 0)`
      )
      .run(
        1,
        'batch-1',
        'facebook:1',
        'clip.mp4',
        'Legacy caption',
        'Link',
        '2026-12-11T02:00:00.000Z'
      )
    raw.close()

    const queue = new ImportQueue(filePath)
    try {
      const connections = queue.listConnections()
      expect(connections).toHaveLength(1)
      expect(connections[0]).toMatchObject({
        id: 'legacy:default',
        status: 'active'
      })
      expect(queue.credentials('facebook:1')).toEqual(Buffer.from('dpapi-cipher'))
      expect(queue.channels()).toEqual([
        {
          id: 'facebook:1',
          name: 'Legacy Page',
          platform: 'facebook',
          connectionId: 'legacy:default',
          enabled: true,
          linkedPageId: null,
          lastImportDir: null
        }
      ])
      expect(queue.list()[0]).toMatchObject({
        id: 1,
        channelId: 'facebook:1',
        caption: 'Legacy caption',
        state: 'scheduled',
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      })
      expect(queue.channelSchedule('facebook:1')).toEqual({
        weekdays: [1, 3, 5],
        times: ['09:00'],
        paused: false,
        excludedDates: [],
        pausedRanges: []
      })
    } finally {
      queue.close()
    }

    const reopened = new ImportQueue(filePath)
    try {
      expect(reopened.listConnections()).toHaveLength(1)
      expect(reopened.channels()).toHaveLength(1)
    } finally {
      reopened.close()
    }
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

it('manages independent Meta connections and reassigns shared Pages without duplicating queues', () => {
  const queue = new ImportQueue(':memory:')
  try {
    const nowA = new Date('2026-12-15T01:00:00.000Z')
    const resA = queue.saveConnection(
      {
        id: 'meta:u1',
        metaUserId: 'u1',
        name: 'Account One',
        appId: 'app-1',
        configId: 'cfg-1',
        graphVersion: 'v26.0',
        grantedScopes: ['pages_show_list', 'pages_manage_posts'],
        declinedScopes: [],
        channels: [
          { id: 'facebook:p1', name: 'Shared Page', platform: 'facebook' },
          { id: 'instagram:ig1', name: 'IG One', platform: 'instagram', linkedPageId: 'p1' }
        ]
      },
      new Map([
        ['facebook:p1', Buffer.from('cred-a-p1')],
        ['instagram:ig1', Buffer.from('cred-a-ig1')]
      ]),
      nowA
    )
    expect(resA.reassignedChannelIds).toEqual([])
    expect(resA.connection).toMatchObject({
      id: 'meta:u1',
      appId: 'app-1',
      configId: 'cfg-1',
      status: 'active',
      connectedAt: nowA.toISOString()
    })

    queue.add(
      'batch-shared',
      [{ channelIds: ['facebook:p1'], videoPath: 'clip.mp4', caption: 'Shared', comment: '' }],
      nowA
    )

    const nowB = new Date('2026-12-15T02:00:00.000Z')
    const resB = queue.saveConnection(
      {
        metaUserId: 'u2',
        name: 'Account Two',
        appId: 'app-2',
        configId: 'cfg-2',
        graphVersion: 'v26.0',
        grantedScopes: ['pages_show_list'],
        declinedScopes: ['instagram_content_publish'],
        channels: [
          { id: 'facebook:p1', name: 'Shared Page (B)', platform: 'facebook' },
          { id: 'facebook:p2', name: 'Page Two', platform: 'facebook' }
        ]
      },
      new Map([
        ['facebook:p1', Buffer.from('cred-b-p1')],
        ['facebook:p2', Buffer.from('cred-b-p2')]
      ]),
      nowB
    )

    expect(resB.reassignedChannelIds).toEqual(['facebook:p1'])
    expect(resB.connection.id).toBe('meta:u2')
    expect(queue.listConnections()).toHaveLength(2)
    expect(queue.channels()).toHaveLength(3)
    expect(queue.channels().find((c) => c.id === 'facebook:p1')).toMatchObject({
      id: 'facebook:p1',
      name: 'Shared Page (B)',
      connectionId: 'meta:u2',
      enabled: true
    })
    expect(queue.credentials('facebook:p1')).toEqual(Buffer.from('cred-b-p1'))
    expect(queue.channels().find((c) => c.id === 'instagram:ig1')?.connectionId).toBe('meta:u1')
    expect(queue.list()).toHaveLength(1)
    expect(queue.list()[0].channelId).toBe('facebook:p1')

    // Reconnecting an existing account preserves channel enabled state when omitted.
    queue.setChannelEnabled('instagram:ig1', false)
    queue.saveConnection(
      {
        metaUserId: 'u1',
        name: 'Account One Renamed',
        appId: 'app-1',
        configId: 'cfg-1',
        graphVersion: 'v26.0',
        grantedScopes: ['pages_show_list'],
        declinedScopes: [],
        channels: [{ id: 'instagram:ig1', name: 'IG One Refreshed', platform: 'instagram' }]
      },
      new Map(),
      new Date('2026-12-15T03:00:00.000Z')
    )
    expect(queue.channels().find((c) => c.id === 'instagram:ig1')).toMatchObject({
      name: 'IG One Refreshed',
      enabled: false,
      linkedPageId: 'p1'
    })
    expect(queue.listConnections().find((c) => c.id === 'meta:u1')?.connectedAt).toBe(
      nowA.toISOString()
    )
  } finally {
    queue.close()
  }
})

it('disconnects connections safely and hides disabled or inactive channels from due()', () => {
  const queue = new ImportQueue(':memory:')
  try {
    const t0 = new Date('2026-12-15T00:00:00.000Z')
    queue.saveConnection(
      {
        metaUserId: 'u1',
        name: 'Account One',
        appId: 'app-1',
        configId: 'cfg-1',
        graphVersion: 'v26.0',
        grantedScopes: [],
        declinedScopes: [],
        channels: [
          { id: 'facebook:p1', name: 'Page 1', platform: 'facebook' },
          { id: 'instagram:ig1', name: 'IG 1', platform: 'instagram', linkedPageId: 'p1' }
        ]
      },
      new Map([
        ['facebook:p1', Buffer.from('u1-p1')],
        ['instagram:ig1', Buffer.from('u1-ig1')]
      ]),
      t0
    )
    queue.saveConnection(
      {
        metaUserId: 'u2',
        name: 'Account Two',
        appId: 'app-2',
        configId: 'cfg-2',
        graphVersion: 'v26.0',
        grantedScopes: [],
        declinedScopes: [],
        channels: [
          { id: 'facebook:p1', name: 'Page 1', platform: 'facebook' },
          { id: 'facebook:p2', name: 'Page 2', platform: 'facebook' }
        ]
      },
      new Map([
        ['facebook:p1', Buffer.from('u2-p1')],
        ['facebook:p2', Buffer.from('u2-p2')]
      ]),
      t0
    )

    queue.add(
      'batch-1',
      [
        {
          channelIds: ['instagram:ig1', 'facebook:p1', 'facebook:p2'],
          videoPath: 'a.mp4',
          caption: 'Hi',
          comment: ''
        }
      ],
      t0
    )
    queue.recordAudit(
      {
        level: 'info',
        category: 'auth',
        connectionId: 'meta:u1',
        summary: 'Connected Account One'
      },
      t0
    )

    queue.disconnectConnection('meta:u1', new Date('2026-12-15T00:10:00.000Z'))
    expect(queue.credentials('instagram:ig1')).toBeNull()
    expect(queue.credentials('facebook:p1')).toEqual(Buffer.from('u2-p1'))
    expect(queue.listConnections().find((c) => c.id === 'meta:u1')).toMatchObject({
      status: 'disconnected'
    })
    expect(queue.list().some((i) => i.channelId === 'instagram:ig1')).toBe(true)
    expect(queue.listAuditEvents({ connectionId: 'meta:u1' })).toHaveLength(1)

    const updated = queue.setChannelEnabled('facebook:p2', false)
    expect(updated.enabled).toBe(false)
    expect(queue.channels().find((c) => c.id === 'facebook:p2')?.enabled).toBe(false)

    const dueAt = new Date('2026-12-15T02:00:00.000Z')
    expect(queue.due(dueAt).map((i) => i.channelId)).toEqual(['facebook:p1'])

    queue.setConnectionStatus('meta:u2', 'reconnect_required', 'Token expired (#190)', dueAt)
    expect(queue.due(dueAt)).toEqual([])
    expect(queue.listConnections().find((c) => c.id === 'meta:u2')).toMatchObject({
      status: 'reconnect_required',
      lastError: 'Token expired (#190)'
    })
  } finally {
    queue.close()
  }
})

it('enforces 2,000-event audit retention cap and redacts sensitive tokens', () => {
  const queue = new ImportQueue(':memory:')
  try {
    const baseMs = Date.parse('2026-12-15T00:00:00.000Z')
    for (let i = 1; i <= 2050; i++) {
      queue.recordAudit(
        {
          level: i % 10 === 0 ? 'error' : i % 5 === 0 ? 'warning' : 'info',
          category: i % 2 === 0 ? 'publish' : 'comment',
          connectionId: 'meta:u1',
          channelId: i % 2 === 0 ? 'facebook:1' : 'instagram:1',
          queueItemId: i,
          summary: `Event ${i} access_token=abc client_secret=xyz`,
          detail: 'Headers: Bearer secret and OAuth tok123'
        },
        new Date(baseMs + i * 1000)
      )
    }

    const events = queue.listAuditEvents({ limit: 2500 })
    expect(events).toHaveLength(2000)
    expect(events[0].queueItemId).toBe(2050)
    expect(events.at(-1)?.queueItemId).toBe(51)

    expect(events[0].summary).not.toContain('abc')
    expect(events[0].summary).not.toContain('xyz')
    expect(events[0].summary).toContain('[REDACTED]')
    expect(events[0].detail).not.toContain('secret')
    expect(events[0].detail).not.toContain('tok123')
    expect(events[0].detail).toContain('[REDACTED]')

    const warningsAndErrors = queue.listAuditEvents({ level: 'warning_or_error', limit: 20 })
    expect(warningsAndErrors.every((e) => e.level === 'warning' || e.level === 'error')).toBe(true)
    expect(
      queue.listAuditEvents({ channelId: 'instagram:1', category: 'comment', queueItemId: 2049 })
    ).toHaveLength(1)
  } finally {
    queue.close()
  }
})

it('seeds appSettings from env when unset and persists valid maxConcurrentUploads updates', () => {
  const queue = new ImportQueue(':memory:')
  try {
    const seeded = queue.appSettings({
      META_APP_ID: 'env-app-id',
      META_CONFIG_ID: 'env-cfg-id',
      META_GRAPH_VERSION: 'v25.0'
    })
    expect(seeded).toEqual({
      defaultMetaAppId: 'env-app-id',
      defaultMetaConfigId: 'env-cfg-id',
      defaultMetaGraphVersion: 'v25.0',
      maxConcurrentUploads: 2,
      defaultYoutubeClientId: '',
      hasDefaultYoutubeClientSecret: false
    })

    // Already seeded keys are not overwritten by different env later.
    expect(
      queue.appSettings({
        META_APP_ID: 'other-app',
        META_CONFIG_ID: 'other-cfg',
        META_GRAPH_VERSION: 'v26.0'
      })
    ).toEqual(seeded)

    const updated = queue.updateAppSettings({
      defaultMetaAppId: 'custom-app',
      maxConcurrentUploads: 4
    })
    expect(updated).toEqual({
      defaultMetaAppId: 'custom-app',
      defaultMetaConfigId: 'env-cfg-id',
      defaultMetaGraphVersion: 'v25.0',
      maxConcurrentUploads: 4,
      defaultYoutubeClientId: '',
      hasDefaultYoutubeClientSecret: false
    })
    expect(queue.appSettings({})).toEqual(updated)

    expect(() => queue.updateAppSettings({ maxConcurrentUploads: 0 })).toThrow()
    expect(() => queue.updateAppSettings({ maxConcurrentUploads: 6 })).toThrow()
  } finally {
    queue.close()
  }
})

it('reschedules past-due items when re-enabling a disabled unpaused channel via setChannelEnabled', () => {
  const queue = new ImportQueue(':memory:')
  try {
    const t0 = new Date('2026-12-11T00:00:00.000Z')
    queue.saveConnection(
      {
        metaUserId: 'u1',
        name: 'Account One',
        appId: 'app-1',
        configId: 'cfg-1',
        graphVersion: 'v26.0',
        grantedScopes: [],
        declinedScopes: [],
        channels: [
          { id: 'facebook:p1', name: 'Page 1', platform: 'facebook' },
          { id: 'facebook:p2', name: 'Page 2 (Paused)', platform: 'facebook' }
        ]
      },
      new Map([
        ['facebook:p1', Buffer.from('tok-1')],
        ['facebook:p2', Buffer.from('tok-2')]
      ]),
      t0
    )
    queue.add(
      'batch-reenable',
      [
        {
          channelIds: ['facebook:p1', 'facebook:p2'],
          videoPath: 'clip.mp4',
          caption: 'Missed while disabled',
          comment: ''
        }
      ],
      t0
    )
    queue.setChannelEnabled('facebook:p1', false, t0)
    queue.setChannelEnabled('facebook:p2', false, t0)
    queue.setChannelSchedule('facebook:p2', {
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      times: ['09:00', '12:00', '19:00'],
      paused: true
    })

    const reenableNow = new Date('2026-12-11T03:00:00.000Z')
    const p1 = queue.setChannelEnabled('facebook:p1', true, reenableNow)
    const p2 = queue.setChannelEnabled('facebook:p2', true, reenableNow)

    expect(p1.enabled).toBe(true)
    expect(p2.enabled).toBe(true)
    expect(queue.list().find((i) => i.channelId === 'facebook:p1')?.scheduledAt).toBe(
      '2026-12-11T05:00:00.000Z'
    )
    expect(queue.list().find((i) => i.channelId === 'facebook:p2')?.scheduledAt).toBe(
      '2026-12-11T02:00:00.000Z'
    )
  } finally {
    queue.close()
  }
})

it('migrates Phase 2 meta_connections and caption-only import_queue into platform_connections and backfills description/tags idempotently', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'handle-tt-phase2-db-'))
  const filePath = join(folder, 'import-queue.sqlite')

  try {
    const raw = new DatabaseSync(filePath)
    raw.exec(`
      PRAGMA foreign_keys = ON;
      CREATE TABLE meta_connections (
        id TEXT PRIMARY KEY,
        metaUserId TEXT NOT NULL,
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
      CREATE TABLE import_channels (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        platform TEXT NOT NULL,
        connectionId TEXT REFERENCES meta_connections(id),
        enabled INTEGER NOT NULL DEFAULT 1,
        linkedPageId TEXT,
        lastImportDir TEXT
      );
      CREATE TABLE import_batches (
        id TEXT PRIMARY KEY,
        count INTEGER NOT NULL
      );
      CREATE TABLE import_queue (
        id INTEGER PRIMARY KEY,
        batchId TEXT NOT NULL REFERENCES import_batches(id),
        channelId TEXT NOT NULL REFERENCES import_channels(id),
        videoPath TEXT NOT NULL,
        caption TEXT NOT NULL,
        comment TEXT NOT NULL,
        scheduledAt TEXT NOT NULL,
        state TEXT NOT NULL DEFAULT 'scheduled',
        remotePostId TEXT,
        remoteCommentId TEXT,
        error TEXT,
        locked INTEGER NOT NULL DEFAULT 0,
        retryCount INTEGER NOT NULL DEFAULT 0,
        nextRetryAt TEXT,
        retryStage TEXT
      );
      CREATE UNIQUE INDEX import_queue_slot ON import_queue(channelId, scheduledAt)
        WHERE state <> 'cancelled';
      CREATE TABLE channel_credentials (
        channelId TEXT PRIMARY KEY REFERENCES import_channels(id),
        encrypted BLOB NOT NULL
      );
      CREATE TABLE channel_schedules (
        channelId TEXT PRIMARY KEY REFERENCES import_channels(id),
        weekdays TEXT NOT NULL,
        times TEXT NOT NULL,
        paused INTEGER NOT NULL,
        excludedDates TEXT NOT NULL DEFAULT '[]',
        pausedRanges TEXT NOT NULL DEFAULT '[]'
      );
    `)
    raw
      .prepare(
        `INSERT INTO meta_connections (
          id, metaUserId, name, appId, configId, graphVersion, status,
          lastError, grantedScopes, declinedScopes, connectedAt, updatedAt
        ) VALUES (?, ?, ?, ?, ?, ?, 'active', NULL, ?, '[]', ?, ?)`
      )
      .run(
        'meta:u1',
        'u1',
        'Phase 2 User',
        'app-p2',
        'cfg-p2',
        'v26.0',
        JSON.stringify(['pages_manage_posts']),
        '2026-12-10T00:00:00.000Z',
        '2026-12-10T00:00:00.000Z'
      )
    raw
      .prepare(
        `INSERT INTO import_channels (id, name, platform, connectionId, enabled, linkedPageId, lastImportDir)
         VALUES (?, ?, ?, ?, 1, NULL, ?)`
      )
      .run('facebook:p1', 'Phase 2 Page', 'facebook', 'meta:u1', 'C:/Videos')
    raw
      .prepare('INSERT INTO channel_credentials (channelId, encrypted) VALUES (?, ?)')
      .run('facebook:p1', Buffer.from('phase2-token'))
    raw
      .prepare(
        `INSERT INTO channel_schedules (channelId, weekdays, times, paused, excludedDates, pausedRanges)
         VALUES (?, ?, ?, 0, '[]', '[]')`
      )
      .run('facebook:p1', JSON.stringify([1, 2, 3]), JSON.stringify(['09:00']))
    raw.prepare('INSERT INTO import_batches (id, count) VALUES (?, ?)').run('batch-p2', 1)
    raw
      .prepare(
        `INSERT INTO import_queue (id, batchId, channelId, videoPath, caption, comment, scheduledAt, state, locked)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'scheduled', 0)`
      )
      .run(
        1,
        'batch-p2',
        'facebook:p1',
        'clip.mp4',
        'Old Phase 2 caption',
        'First',
        '2026-12-16T02:00:00.000Z'
      )
    raw.close()

    const queue1 = new ImportQueue(filePath)
    try {
      expect(queue1.listConnections()).toEqual([
        {
          id: 'meta:u1',
          provider: 'meta',
          externalAccountId: 'u1',
          metaUserId: 'u1',
          name: 'Phase 2 User',
          appId: 'app-p2',
          configId: 'cfg-p2',
          graphVersion: 'v26.0',
          status: 'active',
          lastError: null,
          grantedScopes: ['pages_manage_posts'],
          declinedScopes: [],
          connectedAt: '2026-12-10T00:00:00.000Z',
          updatedAt: '2026-12-10T00:00:00.000Z'
        }
      ])
      expect(queue1.channels()).toEqual([
        {
          id: 'facebook:p1',
          name: 'Phase 2 Page',
          platform: 'facebook',
          connectionId: 'meta:u1',
          enabled: true,
          linkedPageId: null,
          lastImportDir: 'C:/Videos'
        }
      ])
      expect(queue1.credentials('facebook:p1')).toEqual(Buffer.from('phase2-token'))
      expect(queue1.list()[0]).toMatchObject({
        id: 1,
        title: '',
        description: 'Old Phase 2 caption',
        tags: [],
        caption: 'Old Phase 2 caption',
        comment: 'First'
      })
    } finally {
      queue1.close()
    }

    const queue2 = new ImportQueue(filePath)
    try {
      expect(queue2.listConnections()).toHaveLength(1)
      expect(queue2.listConnections()[0]).toMatchObject({
        id: 'meta:u1',
        provider: 'meta',
        externalAccountId: 'u1'
      })
      expect(queue2.list()[0]).toMatchObject({
        description: 'Old Phase 2 caption',
        tags: []
      })
    } finally {
      queue2.close()
    }

    const verifyRaw = new DatabaseSync(filePath)
    try {
      const metaTable = verifyRaw
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta_connections'"
        )
        .get()
      const platformTable = verifyRaw
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'platform_connections'"
        )
        .get()
      const secretsTable = verifyRaw
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'app_secrets'")
        .get()
      const fkList = verifyRaw.prepare('PRAGMA foreign_key_list(import_channels)').all() as Array<{
        table: string
        from: string
      }>
      expect(metaTable).toBeUndefined()
      expect(platformTable).toBeDefined()
      expect(secretsTable).toBeDefined()
      expect(fkList.find((fk) => fk.from === 'connectionId')?.table).toBe('platform_connections')
    } finally {
      verifyRaw.close()
    }
  } finally {
    await rm(folder, { recursive: true, force: true })
  }
})

it('stores encrypted defaultYoutubeClientSecret and per-connection youtubeClientSecret in app_secrets without leaking to AppSettings or audit_events', () => {
  const queue = new ImportQueue(':memory:')
  const secretCrypto = {
    canStore: () => true,
    encrypt: (value: string) => Buffer.from(`enc:${value}`, 'utf8')
  }
  const unavailableCrypto = {
    canStore: () => false,
    encrypt: (value: string) => Buffer.from(value, 'utf8')
  }

  try {
    expect(() =>
      queue.updateAppSettings({ defaultYoutubeClientSecret: 'yt-plain-secret' })
    ).toThrow('Hệ điều hành chưa có kho lưu bí mật an toàn.')
    expect(() =>
      queue.updateAppSettings({ defaultYoutubeClientSecret: 'yt-plain-secret' }, unavailableCrypto)
    ).toThrow('Hệ điều hành chưa có kho lưu bí mật an toàn.')

    const seeded = queue.appSettings(
      {
        YOUTUBE_CLIENT_ID: 'env-yt-client-id',
        YOUTUBE_CLIENT_SECRET: 'env-yt-secret'
      },
      secretCrypto
    )
    expect(seeded).toMatchObject({
      defaultYoutubeClientId: 'env-yt-client-id',
      hasDefaultYoutubeClientSecret: true
    })
    expect(JSON.stringify(seeded)).not.toContain('env-yt-secret')
    expect(queue.getAppSecret('defaultYoutubeClientSecret')).toEqual(
      Buffer.from('enc:env-yt-secret', 'utf8')
    )

    const updated = queue.updateAppSettings(
      {
        defaultYoutubeClientId: 'custom-yt-client-id',
        defaultYoutubeClientSecret: 'custom-yt-secret'
      },
      secretCrypto
    )
    expect(updated).toMatchObject({
      defaultYoutubeClientId: 'custom-yt-client-id',
      hasDefaultYoutubeClientSecret: true
    })
    expect(JSON.stringify(updated)).not.toContain('custom-yt-secret')
    expect(queue.getAppSecret('defaultYoutubeClientSecret')).toEqual(
      Buffer.from('enc:custom-yt-secret', 'utf8')
    )

    const cleared = queue.updateAppSettings({ defaultYoutubeClientSecret: '' }, secretCrypto)
    expect(cleared.hasDefaultYoutubeClientSecret).toBe(false)
    expect(queue.hasAppSecret('defaultYoutubeClientSecret')).toBe(false)
    expect(queue.getAppSecret('defaultYoutubeClientSecret')).toBeNull()

    const ytSave = queue.saveConnection(
      {
        provider: 'youtube',
        externalAccountId: 'UC-custom-1',
        name: 'YouTube Custom',
        appId: 'custom-client-id',
        configId: '',
        graphVersion: 'v3',
        grantedScopes: ['https://www.googleapis.com/auth/youtube.upload'],
        declinedScopes: [],
        channels: [{ id: 'youtube:UC-custom-1', name: 'YT Channel', platform: 'youtube' }]
      },
      new Map([['youtube:UC-custom-1', Buffer.from('enc-yt-tokens')]]),
      new Date('2026-12-16T01:00:00.000Z')
    )
    expect(ytSave.connection).toMatchObject({
      id: 'youtube:UC-custom-1',
      provider: 'youtube',
      externalAccountId: 'UC-custom-1'
    })
    queue.setAppSecret(
      'youtubeClientSecret:youtube:UC-custom-1',
      Buffer.from('enc:per-conn-secret', 'utf8')
    )

    queue.saveCredentials('youtube:UC-custom-1', Buffer.from('refreshed-yt-tokens'))
    expect(queue.credentials('youtube:UC-custom-1')).toEqual(Buffer.from('refreshed-yt-tokens'))

    queue.disconnectConnection('youtube:UC-custom-1', new Date('2026-12-16T02:00:00.000Z'))
    expect(queue.credentials('youtube:UC-custom-1')).toBeNull()
    expect(queue.hasAppSecret('youtubeClientSecret:youtube:UC-custom-1')).toBe(true)
    expect(queue.getAppSecret('youtubeClientSecret:youtube:UC-custom-1')).toEqual(
      Buffer.from('enc:per-conn-secret', 'utf8')
    )
    expect(queue.listConnections().find((c) => c.id === 'youtube:UC-custom-1')?.status).toBe(
      'disconnected'
    )

    queue.deleteAppSecret('youtubeClientSecret:youtube:UC-custom-1')
    expect(queue.hasAppSecret('youtubeClientSecret:youtube:UC-custom-1')).toBe(false)

    const dbInternal = (queue as unknown as { db: DatabaseSync }).db
    const appSettingsRows = dbInternal.prepare('SELECT key, value FROM app_settings').all()
    expect(JSON.stringify(appSettingsRows)).not.toContain('env-yt-secret')
    expect(JSON.stringify(appSettingsRows)).not.toContain('custom-yt-secret')
    expect(JSON.stringify(queue.listAuditEvents())).not.toContain('custom-yt-secret')
  } finally {
    queue.close()
  }
})

it('updates YouTube channel privacyStatus and madeForKids via setChannelYoutubeOptions and rejects non-YouTube channels', () => {
  const queue = new ImportQueue(':memory:')
  try {
    queue.saveConnection({
      provider: 'meta',
      externalAccountId: 'u1',
      name: 'Meta Account',
      appId: 'app-1',
      configId: 'cfg-1',
      graphVersion: 'v26.0',
      grantedScopes: [],
      declinedScopes: [],
      channels: [{ id: 'facebook:p1', name: 'FB Page', platform: 'facebook' }]
    })
    queue.saveConnection({
      provider: 'youtube',
      externalAccountId: 'UC123',
      name: 'YT Channel',
      appId: 'yt-client',
      configId: '',
      graphVersion: 'v3',
      grantedScopes: [],
      declinedScopes: [],
      channels: [{ id: 'youtube:UC123', name: 'YT Channel', platform: 'youtube' }]
    })

    const initialYt = queue.channels().find((c) => c.id === 'youtube:UC123')
    expect(initialYt).toMatchObject({
      platform: 'youtube',
      youtubePrivacy: 'public',
      youtubeMadeForKids: false
    })

    const updated = queue.setChannelYoutubeOptions('youtube:UC123', {
      privacyStatus: 'unlisted',
      madeForKids: true
    })
    expect(updated).toMatchObject({
      id: 'youtube:UC123',
      youtubePrivacy: 'unlisted',
      youtubeMadeForKids: true
    })
    expect(queue.channels().find((c) => c.id === 'youtube:UC123')).toMatchObject({
      youtubePrivacy: 'unlisted',
      youtubeMadeForKids: true
    })

    // Reconnecting without overriding options preserves youtubePrivacy and youtubeMadeForKids.
    queue.saveConnection({
      provider: 'youtube',
      externalAccountId: 'UC123',
      name: 'YT Channel Renamed',
      appId: 'yt-client',
      configId: '',
      graphVersion: 'v3',
      grantedScopes: [],
      declinedScopes: [],
      channels: [{ id: 'youtube:UC123', name: 'YT Channel Renamed', platform: 'youtube' }]
    })
    expect(queue.channels().find((c) => c.id === 'youtube:UC123')).toMatchObject({
      name: 'YT Channel Renamed',
      youtubePrivacy: 'unlisted',
      youtubeMadeForKids: true
    })

    expect(() =>
      queue.setChannelYoutubeOptions('facebook:p1', {
        privacyStatus: 'private',
        madeForKids: false
      })
    ).toThrow()
    expect(() =>
      queue.setChannelYoutubeOptions('youtube:missing', {
        privacyStatus: 'private',
        madeForKids: false
      })
    ).toThrow()
  } finally {
    queue.close()
  }
})

it('redacts refresh_token and client_secret in audit_events and setConnectionStatus errors', () => {
  const queue = new ImportQueue(':memory:')
  try {
    queue.saveConnection({
      provider: 'youtube',
      externalAccountId: 'UC999',
      name: 'YT Account',
      appId: 'yt-client',
      configId: '',
      graphVersion: 'v3',
      grantedScopes: [],
      declinedScopes: [],
      channels: [{ id: 'youtube:UC999', name: 'YT Channel', platform: 'youtube' }]
    })

    queue.setConnectionStatus(
      'youtube:UC999',
      'reconnect_required',
      'POST token failed refresh_token=rt-query-999&client_secret=cs-query-888 {"refresh_token":"rt-json-777","client_secret":"cs-json-666"} Bearer bearer-tok-555'
    )
    const conn = queue.listConnections().find((c) => c.id === 'youtube:UC999')
    expect(conn?.lastError).not.toContain('rt-query-999')
    expect(conn?.lastError).not.toContain('cs-query-888')
    expect(conn?.lastError).not.toContain('rt-json-777')
    expect(conn?.lastError).not.toContain('cs-json-666')
    expect(conn?.lastError).not.toContain('bearer-tok-555')
    expect(conn?.lastError).toContain('[REDACTED]')

    queue.recordAudit({
      level: 'error',
      category: 'auth',
      connectionId: 'youtube:UC999',
      summary: 'Token error refresh_token=sum-rt client_secret=sum-cs',
      detail: '{"refresh_token": "det-rt", "client_secret": "det-cs"}'
    })
    const [audit] = queue.listAuditEvents({ connectionId: 'youtube:UC999', limit: 1 })
    expect(audit.summary).not.toContain('sum-rt')
    expect(audit.summary).not.toContain('sum-cs')
    expect(audit.summary).toContain('[REDACTED]')
    expect(audit.detail).not.toContain('det-rt')
    expect(audit.detail).not.toContain('det-cs')
    expect(audit.detail).toContain('[REDACTED]')
  } finally {
    queue.close()
  }
})

it('uses YouTube Studio recovery messages for YouTube rows in recoverInterrupted while preserving Meta messages', () => {
  const queue = new ImportQueue(':memory:')
  try {
    queue.saveChannels([
      { id: 'facebook:1', name: 'FB', platform: 'facebook' },
      { id: 'youtube:UC1', name: 'YT', platform: 'youtube' }
    ])
    queue.add(
      'recover-multi',
      [
        { channelIds: ['facebook:1'], videoPath: 'fb1.mp4', caption: 'FB 1', comment: '' },
        { channelIds: ['facebook:1'], videoPath: 'fb2.mp4', caption: 'FB 2', comment: 'c' },
        {
          channelIds: ['youtube:UC1'],
          videoPath: 'yt1.mp4',
          title: 'YT 1',
          description: 'Desc 1',
          tags: ['shorts'],
          comment: ''
        },
        {
          channelIds: ['youtube:UC1'],
          videoPath: 'yt2.mp4',
          title: 'YT 2',
          description: 'Desc 2',
          tags: ['shorts'],
          comment: 'c'
        }
      ],
      new Date('2026-12-11T00:00:00.000Z')
    )
    const items = queue.list()
    const fbPub = items.find((i) => i.videoPath === 'fb1.mp4')!
    const fbCom = items.find((i) => i.videoPath === 'fb2.mp4')!
    const ytPub = items.find((i) => i.videoPath === 'yt1.mp4')!
    const ytCom = items.find((i) => i.videoPath === 'yt2.mp4')!

    expect(queue.claim(fbPub.id, 'scheduled')).toBe(true)
    expect(queue.claim(fbCom.id, 'scheduled')).toBe(true)
    queue.recordReel(fbCom.id, 'fb-post', true)
    expect(queue.claim(fbCom.id, 'comment_pending')).toBe(true)

    expect(queue.claim(ytPub.id, 'scheduled')).toBe(true)
    expect(queue.claim(ytCom.id, 'scheduled')).toBe(true)
    queue.recordReel(ytCom.id, 'yt-vid', true)
    expect(queue.claim(ytCom.id, 'comment_pending')).toBe(true)

    queue.recoverInterrupted()

    const after = queue.list()
    expect(after.find((i) => i.id === fbPub.id)).toMatchObject({
      state: 'review',
      error: 'Kiểm tra Reel trên Meta trước khi đăng lại.'
    })
    expect(after.find((i) => i.id === fbCom.id)).toMatchObject({
      state: 'comment_review',
      error: 'Kiểm tra trên Meta xem bình luận đã xuất hiện chưa.'
    })
    expect(after.find((i) => i.id === ytPub.id)).toMatchObject({
      state: 'review',
      error: 'Kiểm tra video trên YouTube Studio trước khi đăng lại.'
    })
    expect(after.find((i) => i.id === ytCom.id)).toMatchObject({
      state: 'comment_review',
      error: 'Kiểm tra trên YouTube Studio xem bình luận đã xuất hiện chưa.'
    })
  } finally {
    queue.close()
  }
})

it('finds existing queue states by case-insensitive video basename while ignoring cancelled items and resolving state precedence', () => {
  const queue = new ImportQueue(':memory:')
  try {
    queue.saveChannels([
      { id: 'facebook:1', name: 'FB 1', platform: 'facebook' },
      { id: 'facebook:2', name: 'FB 2', platform: 'facebook' },
      { id: 'instagram:1', name: 'IG 1', platform: 'instagram' },
      { id: 'youtube:UC1', name: 'YT 1', platform: 'youtube' }
    ])

    const t0 = new Date('2026-12-11T00:00:00.000Z')
    queue.add(
      'dup-batch-1',
      [
        {
          channelIds: ['facebook:1', 'facebook:2', 'instagram:1'],
          videoPath: 'C:/videos/clip-01.mp4',
          caption: 'First',
          comment: ''
        },
        {
          channelIds: ['youtube:UC1'],
          videoPath: 'D:\\archive\\Only-Cancelled.mp4',
          title: 'YT Cancelled',
          description: 'Desc',
          tags: ['shorts'],
          comment: ''
        }
      ],
      t0
    )

    const initialItems = queue.list()
    const fb1First = initialItems.find(
      (item) => item.channelId === 'facebook:1' && item.videoPath === 'C:/videos/clip-01.mp4'
    )!
    const fb2First = initialItems.find((item) => item.channelId === 'facebook:2')!
    const ig1First = initialItems.find((item) => item.channelId === 'instagram:1')!
    const ytCancelled = initialItems.find((item) => item.channelId === 'youtube:UC1')!

    // facebook:1 -> completed (highest precedence)
    expect(queue.claim(fb1First.id, 'scheduled')).toBe(true)
    queue.recordReel(fb1First.id, 'post-1', false)

    // facebook:2 -> review (lowest non-cancelled precedence)
    expect(queue.claim(fb2First.id, 'scheduled')).toBe(true)
    queue.fail(fb2First.id, 'publishing', 'Temporary failure')

    // instagram:1 -> cancelled (must be ignored)
    expect(queue.cancelScheduled(ig1First.id)).toBe(true)

    // youtube:UC1 -> cancelled (must be ignored)
    expect(queue.cancelScheduled(ytCancelled.id)).toBe(true)

    // Add a second batch with the same filename in mixed casing and Windows backslashes
    queue.add(
      'dup-batch-2',
      [
        {
          channelIds: ['facebook:1', 'facebook:2', 'instagram:1'],
          videoPath: 'E:\\Exports\\CLIP-01.MP4',
          caption: 'Second',
          comment: ''
        }
      ],
      new Date('2026-12-12T00:00:00.000Z')
    )

    const secondItems = queue.list().filter((item) => item.videoPath === 'E:\\Exports\\CLIP-01.MP4')
    const fb1Second = secondItems.find((item) => item.channelId === 'facebook:1')!
    const ig1Second = secondItems.find((item) => item.channelId === 'instagram:1')!
    // facebook:1 has both completed (first) and scheduled (second) -> completed wins
    expect(fb1Second.state).toBe('scheduled')
    // instagram:1 has cancelled (first) and publishing (second) -> publishing wins over cancelled
    expect(queue.claim(ig1Second.id, 'scheduled')).toBe(true)

    const found = queue.findExistingByFilename(['Clip-01.mp4', 'new.mp4', 'only-cancelled.mp4'])
    expect(found.size).toBe(1)
    expect(found.get('clip-01.mp4')).toEqual({
      'facebook:1': 'completed',
      'facebook:2': 'scheduled',
      'instagram:1': 'publishing'
    })
    expect(found.has('new.mp4')).toBe(false)
    expect(found.has('only-cancelled.mp4')).toBe(false)
    expect(queue.findExistingByFilename([]).size).toBe(0)
  } finally {
    queue.close()
  }
})
