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
      maxConcurrentUploads: 2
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
      maxConcurrentUploads: 4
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
