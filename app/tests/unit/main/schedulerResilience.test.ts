import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const electronMock = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, input: unknown) => unknown>(),
  notifications: [] as Array<{ title: string; body: string; silent?: boolean }>,
  showCalls: 0
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getLoginItemSettings: () => ({ openAtLogin: false }),
    setLoginItemSettings: () => undefined
  },
  dialog: {
    showOpenDialog: async () => ({ canceled: true, filePaths: [] })
  },
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, input: unknown) => unknown) => {
      electronMock.handlers.set(channel, handler)
    }
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (value: string) => Buffer.from(`enc:${value}`, 'utf8'),
    decryptString: (buffer: Buffer) => {
      const text = buffer.toString('utf8')
      if (!text.startsWith('enc:')) throw new Error('Invalid cipher')
      return text.slice(4)
    }
  },
  Notification: class MockNotification {
    static isSupported = (): boolean => true
    constructor(options: { title: string; body: string; silent?: boolean }) {
      electronMock.notifications.push(options)
    }
    once(): this {
      return this
    }
    show(): void {
      electronMock.showCalls++
    }
  },
  BrowserWindow: class {}
}))

vi.mock('../../../src/main/meta/electronOAuthWindow', () => ({
  authorizeMetaInElectron: vi.fn()
}))

import { createDesktopNotifier } from '../../../src/main/desktopNotifications'
import { ImportQueue } from '../../../src/main/import/importQueue'
import { registerImport } from '../../../src/main/import/registerImport'
import { connectMetaAccount } from '../../../src/main/meta/connectAccount'
import { MetaApiError } from '../../../src/main/meta/graphClient'
import { publishDispatcher } from '../../../src/main/scheduler/publishDispatcher'
import { Scheduler, type SchedulerEvent } from '../../../src/main/scheduler/scheduler'
import { YouTubeApiError } from '../../../src/main/youtube/youtubeClient'

function seedConnection(
  queue: ImportQueue,
  options: {
    metaUserId: string
    name: string
    channels: Array<{ id: string; name: string; platform: 'facebook' | 'instagram' }>
  }
): void {
  const credentials = new Map(
    options.channels.map((channel) => [channel.id, Buffer.from(`enc:${channel.id}`)])
  )
  queue.saveConnection(
    {
      metaUserId: options.metaUserId,
      name: options.name,
      appId: 'app-1',
      configId: 'cfg-1',
      graphVersion: 'v26.0',
      grantedScopes: ['pages_show_list', 'pages_manage_posts'],
      declinedScopes: [],
      channels: options.channels
    },
    credentials,
    new Date('2026-12-10T00:00:00Z')
  )
}

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
} {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('scheduler resilience', () => {
  beforeEach(() => {
    electronMock.handlers.clear()
    electronMock.notifications = []
    electronMock.showCalls = 0
  })

  it('auto-retries transient publish and comment errors at 1m, 5m, 15m and honors Retry-After', async () => {
    const queue = new ImportQueue(':memory:')
    try {
      seedConnection(queue, {
        metaUserId: 'u1',
        name: 'Account One',
        channels: [{ id: 'facebook:101', name: 'Page 101', platform: 'facebook' }]
      })
      queue.add(
        'publish-retry',
        [{ channelIds: ['facebook:101'], videoPath: 'a.mp4', caption: 'Cap', comment: '' }],
        new Date('2026-12-11T00:00:00Z')
      )
      queue.setSchedulerEnabled(true)

      const transient503 = new MetaApiError('Meta request failed (503) at /101/video_reels', {
        statusCode: 503,
        endpoint: '/101/video_reels'
      })
      const publish = vi.fn(async () => {
        throw transient503
      })
      const comment = vi.fn(async () => 'c-1')
      const events: SchedulerEvent[] = []
      const scheduler = new Scheduler(
        queue,
        () => ({ publish, comment }),
        (event) => events.push(event)
      )

      // Initial attempt -> retry_wait (+60s)
      await scheduler.tick(new Date('2026-12-11T02:00:00Z'))
      expect(publish).toHaveBeenCalledTimes(1)
      expect(queue.list()[0]).toMatchObject({
        state: 'retry_wait',
        retryCount: 1,
        retryStage: 'publish',
        nextRetryAt: '2026-12-11T02:01:00.000Z'
      })
      expect(events).toEqual([])

      // Before nextRetryAt: must NOT claim
      await scheduler.tick(new Date('2026-12-11T02:00:59Z'))
      expect(publish).toHaveBeenCalledTimes(1)

      // Retry 1 at +60s -> retry_wait (+300s)
      await scheduler.tick(new Date('2026-12-11T02:01:00Z'))
      expect(publish).toHaveBeenCalledTimes(2)
      expect(queue.list()[0]).toMatchObject({
        state: 'retry_wait',
        retryCount: 2,
        retryStage: 'publish',
        nextRetryAt: '2026-12-11T02:06:00.000Z'
      })

      // Retry 2 at +300s -> retry_wait (+900s)
      await scheduler.tick(new Date('2026-12-11T02:06:00Z'))
      expect(publish).toHaveBeenCalledTimes(3)
      expect(queue.list()[0]).toMatchObject({
        state: 'retry_wait',
        retryCount: 3,
        retryStage: 'publish',
        nextRetryAt: '2026-12-11T02:21:00.000Z'
      })

      // Before +900s: must NOT claim
      await scheduler.tick(new Date('2026-12-11T02:20:59Z'))
      expect(publish).toHaveBeenCalledTimes(3)

      // Retry 3 at +900s -> exhausted -> review + notification + error audit
      await scheduler.tick(new Date('2026-12-11T02:21:00Z'))
      expect(publish).toHaveBeenCalledTimes(4)
      expect(queue.list()[0]).toMatchObject({
        state: 'review',
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      })
      expect(events).toEqual([{ kind: 'publication_failed', itemId: 1 }])
      const publishAudits = queue.listAuditEvents({ category: 'publish', queueItemId: 1 })
      expect(publishAudits.some((e) => e.level === 'warning')).toBe(true)
      expect(publishAudits[0].level).toBe('error')

      // Comment-stage 3-retry flow retaining remotePostId and calling publish once total
      queue.add(
        'comment-retry',
        [{ channelIds: ['facebook:101'], videoPath: 'b.mp4', caption: 'Cap2', comment: 'Link' }],
        new Date('2026-12-11T04:00:00Z')
      )
      const publish2 = vi.fn(async () => 'post-2')
      const comment2 = vi.fn(async () => {
        throw new MetaApiError('Meta request failed (503) at /post-2/comments', {
          statusCode: 503,
          endpoint: '/post-2/comments'
        })
      })
      const commentEvents: SchedulerEvent[] = []
      const scheduler2 = new Scheduler(
        queue,
        () => ({ publish: publish2, comment: comment2 }),
        (e) => commentEvents.push(e)
      )

      await scheduler2.tick(new Date('2026-12-11T05:00:00Z'))
      expect(publish2).toHaveBeenCalledTimes(1)
      expect(comment2).toHaveBeenCalledTimes(1)
      expect(queue.list()[1]).toMatchObject({
        state: 'retry_wait',
        remotePostId: 'post-2',
        retryCount: 1,
        retryStage: 'comment',
        nextRetryAt: '2026-12-11T05:01:00.000Z'
      })

      await scheduler2.tick(new Date('2026-12-11T05:00:30Z'))
      expect(comment2).toHaveBeenCalledTimes(1)

      await scheduler2.tick(new Date('2026-12-11T05:01:00Z'))
      expect(queue.list()[1]).toMatchObject({
        state: 'retry_wait',
        remotePostId: 'post-2',
        retryCount: 2,
        retryStage: 'comment',
        nextRetryAt: '2026-12-11T05:06:00.000Z'
      })

      await scheduler2.tick(new Date('2026-12-11T05:06:00Z'))
      expect(queue.list()[1]).toMatchObject({
        state: 'retry_wait',
        remotePostId: 'post-2',
        retryCount: 3,
        retryStage: 'comment',
        nextRetryAt: '2026-12-11T05:21:00.000Z'
      })

      await scheduler2.tick(new Date('2026-12-11T05:21:00Z'))
      expect(publish2).toHaveBeenCalledTimes(1)
      expect(comment2).toHaveBeenCalledTimes(4)
      expect(queue.list()[1]).toMatchObject({
        state: 'comment_failed',
        remotePostId: 'post-2',
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      })
      expect(commentEvents).toEqual([{ kind: 'comment_failed', itemId: 2 }])
      expect(queue.listAuditEvents({ category: 'comment', queueItemId: 2 })[0].level).toBe('error')

      // Retry-After: 180 extends first retry delay to +180s
      queue.add(
        'retry-after',
        [{ channelIds: ['facebook:101'], videoPath: 'c.mp4', caption: 'Cap3', comment: '' }],
        new Date('2026-12-11T10:00:00Z')
      )
      const publish3 = vi
        .fn()
        .mockRejectedValueOnce(
          new MetaApiError('Meta request failed (429) at /101/video_reels', {
            statusCode: 429,
            retryAfterSec: 180,
            endpoint: '/101/video_reels'
          })
        )
        .mockResolvedValueOnce('post-3')
      const scheduler3 = new Scheduler(queue, () => ({ publish: publish3, comment: vi.fn() }))

      await scheduler3.tick(new Date('2026-12-11T12:00:00Z'))
      expect(queue.list()[2]).toMatchObject({
        state: 'retry_wait',
        retryCount: 1,
        nextRetryAt: '2026-12-11T12:03:00.000Z'
      })
      await scheduler3.tick(new Date('2026-12-11T12:02:59Z'))
      expect(publish3).toHaveBeenCalledTimes(1)
      await scheduler3.tick(new Date('2026-12-11T12:03:00Z'))
      expect(publish3).toHaveBeenCalledTimes(2)
      expect(queue.list()[2]).toMatchObject({
        state: 'completed',
        remotePostId: 'post-3',
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      })
    } finally {
      queue.close()
    }
  })

  it('never auto-retries ambiguous publish errors', async () => {
    const queue = new ImportQueue(':memory:')
    try {
      seedConnection(queue, {
        metaUserId: 'u1',
        name: 'Account One',
        channels: [{ id: 'instagram:201', name: 'IG 201', platform: 'instagram' }]
      })
      queue.add(
        'ambiguous',
        [{ channelIds: ['instagram:201'], videoPath: 'ig.mp4', caption: 'Cap', comment: '' }],
        new Date('2026-12-11T00:00:00Z')
      )
      queue.setSchedulerEnabled(true)

      const ambiguousErr = new MetaApiError(
        'https://rupload.facebook.com/ig-api-upload/v26.0/1789000123: fetch failed',
        {
          endpoint: '/201/media_publish',
          ambiguousPublish: true,
          cause: new TypeError('fetch failed')
        }
      )
      const publish = vi.fn(async () => {
        throw ambiguousErr
      })
      const events: SchedulerEvent[] = []
      const scheduler = new Scheduler(
        queue,
        () => ({ publish, comment: vi.fn() }),
        (event) => events.push(event)
      )

      await scheduler.tick(new Date('2026-12-11T02:00:00Z'))
      await scheduler.tick(new Date('2026-12-11T02:05:00Z'))

      expect(publish).toHaveBeenCalledTimes(1)
      expect(queue.list()[0]).toMatchObject({
        state: 'review',
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      })
      expect(queue.list()[0].error).toContain('1789000123')
      expect(events).toEqual([{ kind: 'publication_failed', itemId: 1 }])
      const audits = queue.listAuditEvents({ category: 'publish', queueItemId: 1 })
      expect(audits).toHaveLength(1)
    } finally {
      queue.close()
    }
  })

  it('isolates #190 auth expiration to the affected connection without corrupting manual pause', async () => {
    const queue = new ImportQueue(':memory:')
    try {
      seedConnection(queue, {
        metaUserId: 'u1',
        name: 'Tài khoản Một',
        channels: [
          { id: 'facebook:101', name: 'Page 101', platform: 'facebook' },
          { id: 'instagram:101', name: 'IG 101', platform: 'instagram' }
        ]
      })
      seedConnection(queue, {
        metaUserId: 'u2',
        name: 'Tài khoản Hai',
        channels: [{ id: 'facebook:102', name: 'Page 102', platform: 'facebook' }]
      })
      queue.add(
        'auth-iso',
        [
          { channelIds: ['facebook:101'], videoPath: 'a.mp4', caption: 'A', comment: '' },
          { channelIds: ['instagram:101'], videoPath: 'b.mp4', caption: 'B', comment: '' },
          { channelIds: ['facebook:102'], videoPath: 'c.mp4', caption: 'C', comment: '' }
        ],
        new Date('2026-12-11T00:00:00Z')
      )
      queue.updateAppSettings({ maxConcurrentUploads: 5 })
      queue.setSchedulerEnabled(true)

      const events: SchedulerEvent[] = []
      const desktopNotify = createDesktopNotifier(
        () => true,
        () => undefined
      )
      const scheduler = new Scheduler(
        queue,
        (channelId) => ({
          publish: async () => {
            if (channelId === 'facebook:101' || channelId === 'instagram:101') {
              throw new MetaApiError(
                'Error validating access token (#190) access_token=secret-tok',
                {
                  statusCode: 401,
                  graphCode: 190,
                  endpoint: '/101/video_reels'
                }
              )
            }
            return 'post-102'
          },
          comment: async () => 'c-102'
        }),
        (event) => {
          events.push(event)
          desktopNotify(event)
        }
      )

      await scheduler.tick(new Date('2026-12-11T02:00:00Z'))

      const u1Connection = queue.listConnections().find((c) => c.id === 'meta:u1')
      expect(u1Connection).toMatchObject({ status: 'reconnect_required' })
      expect(u1Connection?.lastError).not.toContain('secret-tok')
      expect(queue.listConnections().find((c) => c.id === 'meta:u2')).toMatchObject({
        status: 'active'
      })

      const [item101, itemIg101, item102] = queue.list()
      expect(item101).toMatchObject({
        channelId: 'facebook:101',
        state: 'scheduled',
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      })
      expect(item101.error).not.toContain('secret-tok')
      expect(itemIg101).toMatchObject({
        channelId: 'instagram:101',
        state: 'scheduled'
      })
      expect(queue.channelSchedule('facebook:101').paused).toBe(false)
      expect(item102).toMatchObject({
        channelId: 'facebook:102',
        state: 'completed',
        remotePostId: 'post-102'
      })

      // Single reconnect notification per connection outage even when multiple channels fail
      expect(events).toEqual([
        { kind: 'reconnect', channelId: 'facebook:101', connectionName: 'Tài khoản Một' }
      ])
      expect(electronMock.notifications[0]?.body).toContain('Tài khoản "Tài khoản Một"')

      const authAudits = queue.listAuditEvents({ category: 'auth', connectionId: 'meta:u1' })
      expect(authAudits).toHaveLength(2)
      expect(authAudits[0].level).toBe('error')
      expect(JSON.stringify(authAudits)).not.toContain('secret-tok')

      // Comment-stage #190 releases back to comment_pending retaining remotePostId
      queue.add(
        'comment-auth',
        [{ channelIds: ['facebook:102'], videoPath: 'd.mp4', caption: 'D', comment: 'Hi' }],
        new Date('2026-12-11T04:00:00Z')
      )
      const [commentAuthItem] = queue.list().slice(-1)
      expect(queue.claim(commentAuthItem.id, 'scheduled')).toBe(true)
      queue.recordReel(commentAuthItem.id, 'post-auth', true)
      const schedulerCommentAuth = new Scheduler(queue, () => ({
        publish: async () => 'unexpected',
        comment: async () => {
          throw new MetaApiError('Session expired (#190)', {
            statusCode: 401,
            graphCode: 190,
            endpoint: '/post-auth/comments'
          })
        }
      }))
      await schedulerCommentAuth.tick(new Date('2026-12-11T05:00:00Z'))
      expect(queue.list().find((i) => i.id === commentAuthItem.id)).toMatchObject({
        state: 'comment_pending',
        remotePostId: 'post-auth'
      })
      expect(queue.listConnections().find((c) => c.id === 'meta:u2')?.status).toBe(
        'reconnect_required'
      )
    } finally {
      queue.close()
    }
  })

  it('caps concurrent uploads fairly across connections and skips false missed-reschedule while running', async () => {
    const queue = new ImportQueue(':memory:')
    try {
      const u1Channels = Array.from({ length: 5 }, (_, i) => ({
        id: `facebook:10${i + 1}`,
        name: `U1 Page ${i + 1}`,
        platform: 'facebook' as const
      }))
      const u2Channels = Array.from({ length: 5 }, (_, i) => ({
        id: `facebook:20${i + 1}`,
        name: `U2 Page ${i + 1}`,
        platform: 'facebook' as const
      }))
      seedConnection(queue, { metaUserId: 'u1', name: 'Acc 1', channels: u1Channels })
      seedConnection(queue, { metaUserId: 'u2', name: 'Acc 2', channels: u2Channels })
      seedConnection(queue, {
        metaUserId: 'u4',
        name: 'Acc 4',
        channels: [{ id: 'facebook:401', name: 'U4 Comment Page', platform: 'facebook' }]
      })
      expect(queue.appSettings({}).maxConcurrentUploads).toBe(2)

      const allChannels = [...u1Channels, ...u2Channels].map((c) => c.id)
      queue.add(
        'burst-10',
        [{ channelIds: allChannels, videoPath: 'clip.mp4', caption: 'Burst', comment: '' }],
        new Date('2026-12-11T06:00:00Z')
      )
      queue.add(
        'lightweight-comment',
        [{ channelIds: ['facebook:401'], videoPath: 'c.mp4', caption: 'C', comment: 'Link' }],
        new Date('2026-12-11T06:00:00Z')
      )
      const commentPendingItem = queue.list().find((item) => item.channelId === 'facebook:401')!
      expect(queue.claim(commentPendingItem.id, 'scheduled')).toBe(true)
      queue.recordReel(commentPendingItem.id, 'post-401', true)

      expect(
        queue
          .list()
          .filter((item) => item.state === 'scheduled')
          .every((item) => item.scheduledAt === '2026-12-11T12:00:00.000Z')
      ).toBe(true)
      queue.setSchedulerEnabled(true)

      let inFlight = 0
      let maxInFlight = 0
      const batch1Deferred: Array<ReturnType<typeof deferred<string>>> = []
      const batch1Started: string[] = []
      const commentCalls: string[] = []
      let holdFirstBatch = true

      const events: SchedulerEvent[] = []
      const scheduler = new Scheduler(
        queue,
        (channelId) => ({
          publish: async () => {
            inFlight++
            maxInFlight = Math.max(maxInFlight, inFlight)
            try {
              if (holdFirstBatch) {
                batch1Started.push(channelId)
                const d = deferred<string>()
                batch1Deferred.push(d)
                return await d.promise
              }
              return `post-${channelId}`
            } finally {
              inFlight--
            }
          },
          comment: async (postId) => {
            commentCalls.push(postId)
            return `c-${postId}`
          }
        }),
        (event) => events.push(event)
      )

      // Tick 1 at 12:00:00Z: starts only 2 concurrent uploads (1 u1 + 1 u2) plus lightweight comment job
      const tick1 = scheduler.tick(new Date('2026-12-11T12:00:00Z'))
      await vi.waitFor(() => {
        expect(batch1Started).toHaveLength(2)
        expect(commentCalls).toEqual(['post-401'])
      })
      expect(maxInFlight).toBe(2)
      expect(batch1Started.filter((id) => id.startsWith('facebook:10'))).toHaveLength(1)
      expect(batch1Started.filter((id) => id.startsWith('facebook:20'))).toHaveLength(1)

      batch1Deferred.forEach((d, idx) => d.resolve(`post-${idx + 1}`))
      await tick1

      holdFirstBatch = false

      // Continuous ticks at 12:01, 12:02, 12:03 (<120s gap each, >60s missedGraceMs at 12:03)
      await scheduler.tick(new Date('2026-12-11T12:01:00Z'))
      await scheduler.tick(new Date('2026-12-11T12:02:00Z'))
      const beforeTick4 = queue.list().filter((item) => item.state === 'scheduled')
      expect(beforeTick4).toHaveLength(4)
      expect(beforeTick4.every((item) => item.scheduledAt === '2026-12-11T12:00:00.000Z')).toBe(
        true
      )

      await scheduler.tick(new Date('2026-12-11T12:03:00Z'))
      const afterTick4Waiting = queue.list().filter((item) => item.state === 'scheduled')
      expect(afterTick4Waiting).toHaveLength(2)
      expect(
        afterTick4Waiting.every((item) => item.scheduledAt === '2026-12-11T12:00:00.000Z')
      ).toBe(true)

      await scheduler.tick(new Date('2026-12-11T12:04:00Z'))
      expect(queue.list().every((item) => item.state === 'completed')).toBe(true)
      expect(events).toEqual([])

      // Verify onResume() triggers rescheduleMissed even with <120s gap on fresh channels
      seedConnection(queue, {
        metaUserId: 'u3',
        name: 'Acc 3',
        channels: [
          { id: 'facebook:301', name: 'U3 Page 1', platform: 'facebook' },
          { id: 'facebook:302', name: 'U3 Page 2', platform: 'facebook' }
        ]
      })
      queue.add(
        'resume-test',
        [{ channelIds: ['facebook:301'], videoPath: 'r1.mp4', caption: 'R1', comment: '' }],
        new Date('2026-12-11T06:00:00Z')
      )
      // At 12:04:00Z item is already >60s past 12:00:00Z; calling onResume() forces reschedule on next tick at 12:04:30Z
      scheduler.onResume()
      await scheduler.tick(new Date('2026-12-11T12:04:30Z'))
      const resumedItem = queue.list().find((item) => item.channelId === 'facebook:301')!
      expect(resumedItem.scheduledAt > '2026-12-11T12:04:30.000Z').toBe(true)
      expect(events.some((e) => e.kind === 'rescheduled')).toBe(true)

      // Verify >120s gap between ticks triggers rescheduleMissed without onResume()
      queue.add(
        'sleep-gap-test',
        [{ channelIds: ['facebook:302'], videoPath: 'r2.mp4', caption: 'R2', comment: '' }],
        new Date('2026-12-11T06:00:00Z')
      )
      await scheduler.tick(new Date('2026-12-11T12:10:00Z'))
      const sleepItem = queue.list().find((item) => item.channelId === 'facebook:302')!
      expect(sleepItem.scheduledAt > '2026-12-11T12:10:00.000Z').toBe(true)
    } finally {
      queue.close()
    }
  })

  it('preserves retry_wait across recoverInterrupted while moving publishing/commenting to review', async () => {
    const queue = new ImportQueue(':memory:')
    try {
      seedConnection(queue, {
        metaUserId: 'u1',
        name: 'Acc 1',
        channels: [
          { id: 'facebook:101', name: 'Page 1', platform: 'facebook' },
          { id: 'facebook:102', name: 'Page 2', platform: 'facebook' },
          { id: 'facebook:103', name: 'Page 3', platform: 'facebook' },
          { id: 'facebook:104', name: 'Page 4', platform: 'facebook' }
        ]
      })
      queue.add(
        'recover-batch',
        [
          { channelIds: ['facebook:101'], videoPath: '1.mp4', caption: '1', comment: '' },
          { channelIds: ['facebook:102'], videoPath: '2.mp4', caption: '2', comment: 'c2' },
          { channelIds: ['facebook:103'], videoPath: '3.mp4', caption: '3', comment: '' },
          { channelIds: ['facebook:104'], videoPath: '4.mp4', caption: '4', comment: 'c4' }
        ],
        new Date('2026-12-11T00:00:00Z')
      )
      const [item1, item2, item3, item4] = queue.list()

      expect(queue.claim(item1.id, 'scheduled')).toBe(true)

      expect(queue.claim(item2.id, 'scheduled')).toBe(true)
      queue.recordReel(item2.id, 'post-2', true)
      expect(queue.claim(item2.id, 'comment_pending')).toBe(true)

      expect(queue.claim(item3.id, 'scheduled')).toBe(true)
      expect(
        queue.scheduleRetry(
          item3.id,
          'publishing',
          'publish',
          '2026-12-11T02:05:00.000Z',
          'HTTP 503'
        )
      ).toBe(true)

      expect(queue.claim(item4.id, 'scheduled')).toBe(true)
      queue.recordReel(item4.id, 'post-4', true)
      expect(queue.claim(item4.id, 'comment_pending')).toBe(true)
      expect(
        queue.scheduleRetry(
          item4.id,
          'commenting',
          'comment',
          '2026-12-11T02:06:00.000Z',
          'HTTP 503'
        )
      ).toBe(true)

      queue.recoverInterrupted()

      const afterRecover = queue.list()
      expect(afterRecover.find((i) => i.id === item1.id)?.state).toBe('review')
      expect(afterRecover.find((i) => i.id === item2.id)?.state).toBe('comment_review')
      expect(afterRecover.find((i) => i.id === item3.id)).toMatchObject({
        state: 'retry_wait',
        retryStage: 'publish',
        nextRetryAt: '2026-12-11T02:05:00.000Z',
        retryCount: 1
      })
      expect(afterRecover.find((i) => i.id === item4.id)).toMatchObject({
        state: 'retry_wait',
        retryStage: 'comment',
        nextRetryAt: '2026-12-11T02:06:00.000Z',
        retryCount: 1,
        remotePostId: 'post-4'
      })

      const systemAudits = queue.listAuditEvents({ category: 'system' })
      expect(systemAudits).toHaveLength(2)
      expect(systemAudits.map((a) => a.queueItemId).sort()).toEqual([item1.id, item2.id].sort())

      queue.setSchedulerEnabled(true)
      const publish = vi.fn(async () => 'post-3')
      const comment = vi.fn(async () => 'comment-4')
      const scheduler = new Scheduler(queue, () => ({ publish, comment }))

      await scheduler.tick(new Date('2026-12-11T02:05:00Z'))
      expect(publish).toHaveBeenCalledTimes(1)
      expect(comment).toHaveBeenCalledTimes(0)
      expect(queue.list().find((i) => i.id === item3.id)).toMatchObject({
        state: 'completed',
        remotePostId: 'post-3',
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      })

      await scheduler.tick(new Date('2026-12-11T02:06:00Z'))
      expect(publish).toHaveBeenCalledTimes(1)
      expect(comment).toHaveBeenCalledTimes(1)
      expect(comment).toHaveBeenCalledWith('post-4', 'c4')
      expect(queue.list().find((i) => i.id === item4.id)).toMatchObject({
        state: 'completed',
        remotePostId: 'post-4',
        remoteCommentId: 'comment-4',
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      })
    } finally {
      queue.close()
    }
  })

  it('calls onResumeScheduler when enabling scheduler via IPC and reschedules missed items on reconnect', async () => {
    const queue = new ImportQueue(':memory:')
    const fakeWindow = { webContents: { mainFrame: {} } }
    const onResume = vi.fn()
    const originalFetch = globalThis.fetch

    try {
      seedConnection(queue, {
        metaUserId: 'u1',
        name: 'Acc 1',
        channels: [{ id: 'facebook:101', name: 'Page 101', platform: 'facebook' }]
      })
      queue.add(
        'missed-on-reconnect',
        [{ channelIds: ['facebook:101'], videoPath: 'x.mp4', caption: 'X', comment: '' }],
        new Date('2020-01-01T00:00:00Z')
      )
      queue.setConnectionStatus('meta:u1', 'reconnect_required', 'Expired')

      registerImport(
        queue,
        () => fakeWindow as never,
        false,
        () => undefined,
        onResume
      )
      const setScheduler = electronMock.handlers.get('import:setScheduler')!
      await setScheduler(
        { sender: fakeWindow.webContents, senderFrame: fakeWindow.webContents.mainFrame },
        true
      )
      expect(onResume).toHaveBeenCalledTimes(1)

      globalThis.fetch = async (input) => {
        const url = new URL(input.toString())
        if (url.pathname.endsWith('/me')) return Response.json({ id: 'u1', name: 'Acc 1' })
        if (url.pathname.endsWith('/me/permissions')) {
          return Response.json({ data: [{ permission: 'pages_manage_posts', status: 'granted' }] })
        }
        if (url.pathname.endsWith('/me/accounts')) {
          return Response.json({
            data: [{ id: '101', name: 'Page 101', access_token: 'new-page-token' }]
          })
        }
        return Response.json({}, { status: 404 })
      }

      await connectMetaAccount(queue, {
        connectionId: 'meta:u1',
        authorize: async () => 'new-user-token'
      })

      const [rescheduled] = queue.list()
      expect(rescheduled.state).toBe('scheduled')
      expect(Date.parse(rescheduled.scheduledAt)).toBeGreaterThan(Date.now() - 60_000)

      // rescheduleMissedForConnection skips paused, disabled, and other-connection channels
      seedConnection(queue, {
        metaUserId: 'u2',
        name: 'Acc 2',
        channels: [
          { id: 'facebook:201', name: 'U2 Enabled', platform: 'facebook' },
          { id: 'facebook:202', name: 'U2 Disabled', platform: 'facebook' },
          { id: 'facebook:203', name: 'U2 Paused', platform: 'facebook' }
        ]
      })
      const pastNow = new Date('2026-12-11T00:00:00Z')
      queue.add(
        'filter-check',
        [
          {
            channelIds: ['facebook:201', 'facebook:202', 'facebook:203'],
            videoPath: 'y.mp4',
            caption: 'Y',
            comment: ''
          }
        ],
        pastNow
      )
      queue.setChannelEnabled('facebook:202', false)
      queue.setChannelSchedule('facebook:203', {
        weekdays: [0, 1, 2, 3, 4, 5, 6],
        times: ['09:00', '12:00', '19:00'],
        paused: true
      })
      const moved = queue.rescheduleMissedForConnection('meta:u2', new Date('2026-12-11T03:00:00Z'))
      expect(moved).toBe(1)
      const byChannel = new Map(queue.list().map((item) => [item.channelId, item.scheduledAt]))
      expect(byChannel.get('facebook:201')).toBe('2026-12-11T05:00:00.000Z')
      expect(byChannel.get('facebook:202')).toBe('2026-12-11T02:00:00.000Z')
      expect(byChannel.get('facebook:203')).toBe('2026-12-11T02:00:00.000Z')
    } finally {
      globalThis.fetch = originalFetch
      queue.close()
    }
  })

  it('does not trigger false missed-slot rescheduling after a slow >120s upload batch', async () => {
    const queue = new ImportQueue(':memory:')
    let wallNow = Date.parse('2026-12-11T12:00:00.000Z')
    const dateNowSpy = vi.spyOn(Date, 'now').mockImplementation(() => wallNow)

    try {
      seedConnection(queue, {
        metaUserId: 'u1',
        name: 'Acc 1',
        channels: [
          { id: 'facebook:101', name: 'U1 Page 1', platform: 'facebook' },
          { id: 'facebook:102', name: 'U1 Page 2', platform: 'facebook' }
        ]
      })
      seedConnection(queue, {
        metaUserId: 'u2',
        name: 'Acc 2',
        channels: [
          { id: 'facebook:201', name: 'U2 Page 1', platform: 'facebook' },
          { id: 'facebook:202', name: 'U2 Page 2', platform: 'facebook' }
        ]
      })
      queue.add(
        'slow-batch',
        [
          {
            channelIds: ['facebook:101', 'facebook:102', 'facebook:201', 'facebook:202'],
            videoPath: 'slow.mp4',
            caption: 'Slow',
            comment: ''
          }
        ],
        new Date('2026-12-11T06:00:00Z')
      )
      queue.setSchedulerEnabled(true)

      const events: SchedulerEvent[] = []
      let batch = 0
      const publish = vi.fn(async (item: { channelId: string }) => {
        if (batch === 0) {
          // Simulate a slow upload batch taking 180s (>120s WAKE_GAP_MS) before finishing.
          wallNow = Date.parse('2026-12-11T12:03:00.000Z')
        }
        return `post-${item.channelId}`
      })
      const scheduler = new Scheduler(
        queue,
        () => ({ publish, comment: async () => 'c' }),
        (event) => events.push(event)
      )

      await scheduler.tick(new Date(wallNow))
      batch = 1
      expect(publish).toHaveBeenCalledTimes(2)
      expect(queue.list().filter((item) => item.state === 'scheduled')).toHaveLength(2)

      // Next normal 5s tick runs after the 180s upload finished; must NOT reschedule waiting items.
      wallNow = Date.parse('2026-12-11T12:03:05.000Z')
      await scheduler.tick(new Date(wallNow))

      expect(events).toEqual([])
      expect(publish).toHaveBeenCalledTimes(4)
      expect(queue.list().every((item) => item.state === 'completed')).toBe(true)
      expect(queue.list().every((item) => item.scheduledAt === '2026-12-11T12:00:00.000Z')).toBe(
        true
      )
    } finally {
      dateNowSpy.mockRestore()
      queue.close()
    }
  })

  it('reschedules missed items when re-adding an expired account via connectMetaAccount without connectionId', async () => {
    const queue = new ImportQueue(':memory:')
    const originalFetch = globalThis.fetch

    try {
      seedConnection(queue, {
        metaUserId: 'u1',
        name: 'Acc 1',
        channels: [{ id: 'facebook:101', name: 'Page 101', platform: 'facebook' }]
      })
      queue.add(
        'missed-without-id',
        [{ channelIds: ['facebook:101'], videoPath: 'x.mp4', caption: 'X', comment: '' }],
        new Date('2020-01-01T00:00:00Z')
      )
      queue.setConnectionStatus('meta:u1', 'reconnect_required', 'Expired')

      globalThis.fetch = async (input) => {
        const url = new URL(input.toString())
        if (url.pathname.endsWith('/me')) return Response.json({ id: 'u1', name: 'Acc 1' })
        if (url.pathname.endsWith('/me/permissions')) {
          return Response.json({ data: [{ permission: 'pages_manage_posts', status: 'granted' }] })
        }
        if (url.pathname.endsWith('/me/accounts')) {
          return Response.json({
            data: [{ id: '101', name: 'Page 101', access_token: 'refreshed-page-token' }]
          })
        }
        return Response.json({}, { status: 404 })
      }

      const reconnected = await connectMetaAccount(queue, {
        config: { appId: 'app-1', configId: 'cfg-1', graphVersion: 'v26.0' },
        authorize: async () => 'refreshed-user-token'
      })

      expect(reconnected.connection.status).toBe('active')
      const [rescheduled] = queue.list()
      expect(rescheduled.state).toBe('scheduled')
      expect(Date.parse(rescheduled.scheduledAt)).toBeGreaterThan(Date.now())
      expect(queue.listAuditEvents({ category: 'schedule', connectionId: 'meta:u1' })).toHaveLength(
        1
      )
    } finally {
      globalThis.fetch = originalFetch
      queue.close()
    }
  })

  it('does not starve healthy channels when another active connection channel returns null publisher even with maxConcurrentUploads = 1', async () => {
    const queue = new ImportQueue(':memory:')
    try {
      seedConnection(queue, {
        metaUserId: 'u1',
        name: 'Broken Account',
        channels: [
          { id: 'facebook:101', name: 'Broken Page 1', platform: 'facebook' },
          { id: 'instagram:101', name: 'Broken IG 1', platform: 'instagram' }
        ]
      })
      seedConnection(queue, {
        metaUserId: 'u2',
        name: 'Healthy Account',
        channels: [{ id: 'facebook:201', name: 'Healthy Page 2', platform: 'facebook' }]
      })
      queue.add(
        'starvation-check',
        [
          {
            channelIds: ['facebook:101', 'instagram:101', 'facebook:201'],
            videoPath: 'clip.mp4',
            caption: 'Cap',
            comment: ''
          }
        ],
        new Date('2026-12-11T00:00:00Z')
      )
      queue.updateAppSettings({ maxConcurrentUploads: 1 })
      queue.setSchedulerEnabled(true)

      const events: SchedulerEvent[] = []
      const publish = vi.fn(async (item: { channelId: string }) => `post-${item.channelId}`)
      const scheduler = new Scheduler(
        queue,
        (channelId) => (channelId === 'facebook:201' ? { publish, comment: vi.fn() } : null),
        (event) => events.push(event)
      )

      await scheduler.tick(new Date('2026-12-11T02:00:00Z'))
      await scheduler.tick(new Date('2026-12-11T02:00:05Z'))

      expect(publish).toHaveBeenCalledTimes(1)
      expect(queue.list().find((i) => i.channelId === 'facebook:201')).toMatchObject({
        state: 'completed',
        remotePostId: 'post-facebook:201'
      })
      expect(queue.listConnections().find((c) => c.id === 'meta:u1')).toMatchObject({
        status: 'reconnect_required'
      })
      expect(events).toEqual([
        { kind: 'reconnect', channelId: 'facebook:101', connectionName: 'Broken Account' }
      ])
      expect(
        queue.listAuditEvents({ category: 'auth', level: 'error', connectionId: 'meta:u1' })
      ).toHaveLength(1)

      // Also verify an unattached channel (connectionId = null) with null publisher never starves healthy channel
      queue.saveChannels([{ id: 'facebook:orphan', name: 'Orphan Page', platform: 'facebook' }])
      queue.add(
        'orphan-starvation',
        [
          {
            channelIds: ['facebook:orphan', 'facebook:201'],
            videoPath: 'c2.mp4',
            caption: 'C2',
            comment: ''
          }
        ],
        new Date('2026-12-11T03:00:00Z')
      )
      await scheduler.tick(new Date('2026-12-11T05:00:00Z'))
      await scheduler.tick(new Date('2026-12-11T05:00:05Z'))
      await scheduler.tick(new Date('2026-12-11T05:00:10Z'))

      expect(
        queue.list().filter((i) => i.channelId === 'facebook:201' && i.state === 'completed')
      ).toHaveLength(2)
    } finally {
      queue.close()
    }
  })

  it('reschedules missed items when connectMetaAccount implicitly reassigns a channel from an inactive connection', async () => {
    const queue = new ImportQueue(':memory:')
    const originalFetch = globalThis.fetch

    try {
      seedConnection(queue, {
        metaUserId: 'u1',
        name: 'Inactive Owner',
        channels: [{ id: 'facebook:101', name: 'Shared Page', platform: 'facebook' }]
      })
      queue.add(
        'missed-on-reassign',
        [{ channelIds: ['facebook:101'], videoPath: 'x.mp4', caption: 'X', comment: '' }],
        new Date('2020-01-01T00:00:00Z')
      )
      queue.setConnectionStatus('meta:u1', 'reconnect_required', 'Expired')

      globalThis.fetch = async (input) => {
        const url = new URL(input.toString())
        if (url.pathname.endsWith('/me')) return Response.json({ id: 'u2', name: 'New Owner' })
        if (url.pathname.endsWith('/me/permissions')) {
          return Response.json({ data: [{ permission: 'pages_manage_posts', status: 'granted' }] })
        }
        if (url.pathname.endsWith('/me/accounts')) {
          return Response.json({
            data: [{ id: '101', name: 'Shared Page', access_token: 'new-owner-token' }]
          })
        }
        return Response.json({}, { status: 404 })
      }

      const result = await connectMetaAccount(queue, {
        config: { appId: 'app-2', configId: 'cfg-2', graphVersion: 'v26.0' },
        authorize: async () => 'new-owner-user-token'
      })

      expect(result.connection.id).toBe('meta:u2')
      expect(result.reassignedChannelIds).toEqual(['facebook:101'])
      const [rescheduled] = queue.list()
      expect(rescheduled.state).toBe('scheduled')
      expect(Date.parse(rescheduled.scheduledAt)).toBeGreaterThan(Date.now())
      expect(queue.listAuditEvents({ category: 'schedule', connectionId: 'meta:u2' })).toHaveLength(
        1
      )
    } finally {
      globalThis.fetch = originalFetch
      queue.close()
    }
  })

  it('resets retryCount in releaseAuthBlocked and computes retry backoff from failure wall time after slow uploads', async () => {
    const queue = new ImportQueue(':memory:')
    let wallNow = Date.parse('2026-12-11T02:00:00.000Z')
    const dateNowSpy = vi.spyOn(Date, 'now').mockImplementation(() => wallNow)

    try {
      seedConnection(queue, {
        metaUserId: 'u1',
        name: 'Acc 1',
        channels: [
          { id: 'facebook:101', name: 'Page 101', platform: 'facebook' },
          { id: 'facebook:102', name: 'Page 102', platform: 'facebook' }
        ]
      })
      queue.add(
        'retry-budget-and-wall',
        [
          { channelIds: ['facebook:101'], videoPath: 'a.mp4', caption: 'A', comment: '' },
          { channelIds: ['facebook:102'], videoPath: 'b.mp4', caption: 'B', comment: '' }
        ],
        new Date('2026-12-11T00:00:00Z')
      )
      const [item1, item2] = queue.list()

      // Simulate item1 having 2 prior transient retries before hitting #190
      expect(queue.claim(item1.id, 'scheduled')).toBe(true)
      queue.scheduleRetry(item1.id, 'publishing', 'publish', '2026-12-11T02:01:00.000Z', '503')
      expect(queue.claim(item1.id, 'retry_wait')).toBe(true)
      queue.scheduleRetry(item1.id, 'publishing', 'publish', '2026-12-11T02:06:00.000Z', '503')
      expect(queue.claim(item1.id, 'retry_wait')).toBe(true)
      expect(queue.releaseAuthBlocked(item1.id, 'publishing', 'publish', 'Token expired')).toBe(
        true
      )
      expect(queue.list().find((i) => i.id === item1.id)).toMatchObject({
        state: 'scheduled',
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      })

      // Item 2 simulates a 90s slow upload that fails with 503 -> nextRetryAt = now + 90s + 60s
      queue.setChannelEnabled('facebook:101', false, new Date(wallNow))
      queue.setSchedulerEnabled(true)
      const scheduler = new Scheduler(queue, () => ({
        publish: async () => {
          wallNow += 90_000
          throw new MetaApiError('HTTP 503', { statusCode: 503, endpoint: '/102/video_reels' })
        },
        comment: vi.fn()
      }))

      await scheduler.tick(new Date('2026-12-11T02:00:00.000Z'))
      expect(queue.list().find((i) => i.id === item2.id)).toMatchObject({
        state: 'retry_wait',
        retryCount: 1,
        nextRetryAt: '2026-12-11T02:02:30.000Z'
      })
    } finally {
      dateNowSpy.mockRestore()
      queue.close()
    }
  })

  it('isolates YouTube auth_expired to the affected connection while Meta connections continue running', async () => {
    const queue = new ImportQueue(':memory:')
    try {
      queue.saveConnection(
        {
          id: 'youtube:UC1',
          provider: 'youtube',
          externalAccountId: 'UC1',
          name: 'Kênh YouTube Một',
          appId: 'yt-client-1',
          configId: '',
          graphVersion: 'v3',
          grantedScopes: ['https://www.googleapis.com/auth/youtube.upload'],
          declinedScopes: [],
          channels: [{ id: 'youtube:UC1', name: 'YT Channel 1', platform: 'youtube' }]
        },
        new Map([['youtube:UC1', Buffer.from('enc:yt-creds')]]),
        new Date('2026-12-10T00:00:00Z')
      )
      seedConnection(queue, {
        metaUserId: 'u2',
        name: 'Meta Account',
        channels: [{ id: 'facebook:202', name: 'FB Page 202', platform: 'facebook' }]
      })
      queue.add(
        'yt-auth-iso',
        [
          {
            channelIds: ['youtube:UC1'],
            videoPath: 'short.mp4',
            title: 'YT Short',
            description: 'Desc',
            tags: ['shorts'],
            comment: ''
          },
          {
            channelIds: ['facebook:202'],
            videoPath: 'reel.mp4',
            title: 'FB Title',
            description: 'FB Desc',
            tags: ['fb'],
            comment: ''
          }
        ],
        new Date('2026-12-11T00:00:00Z')
      )
      queue.updateAppSettings({ maxConcurrentUploads: 5 })
      queue.setSchedulerEnabled(true)

      const events: SchedulerEvent[] = []
      const desktopNotify = createDesktopNotifier(
        () => true,
        () => undefined
      )
      const scheduler = new Scheduler(
        queue,
        (channelId) => ({
          publish: async () => {
            if (channelId === 'youtube:UC1') {
              throw new YouTubeApiError(
                'Google OAuth token refresh failed (400): invalid_grant refresh_token=yt-secret-tok',
                {
                  statusCode: 400,
                  reason: 'invalid_grant',
                  isAuthError: true,
                  endpoint: 'https://oauth2.googleapis.com/token',
                  secrets: ['yt-secret-tok']
                }
              )
            }
            return 'fb-post-202'
          },
          comment: async () => 'c-1'
        }),
        (event) => {
          events.push(event)
          desktopNotify(event)
        }
      )

      await scheduler.tick(new Date('2026-12-11T02:00:00Z'))

      const ytConn = queue.listConnections().find((c) => c.id === 'youtube:UC1')
      expect(ytConn).toMatchObject({ status: 'reconnect_required' })
      expect(ytConn?.lastError).not.toContain('yt-secret-tok')
      expect(queue.listConnections().find((c) => c.id === 'meta:u2')?.status).toBe('active')

      const ytItem = queue.list().find((i) => i.channelId === 'youtube:UC1')!
      const fbItem = queue.list().find((i) => i.channelId === 'facebook:202')!
      expect(ytItem).toMatchObject({
        state: 'scheduled',
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      })
      expect(fbItem).toMatchObject({
        state: 'completed',
        remotePostId: 'fb-post-202'
      })
      expect(events).toEqual([
        { kind: 'reconnect', channelId: 'youtube:UC1', connectionName: 'Kênh YouTube Một' }
      ])
      expect(electronMock.notifications[0]?.body).toContain('YouTube')

      const ytAuthAudits = queue.listAuditEvents({ category: 'auth', connectionId: 'youtube:UC1' })
      expect(ytAuthAudits).toHaveLength(1)
      expect(ytAuthAudits[0].summary).toContain('Phiên YouTube hết hạn')
    } finally {
      queue.close()
    }
  })

  it('stops immediately without retries on YouTube quotaExceeded and final-chunk ambiguous_publish', async () => {
    const queue = new ImportQueue(':memory:')
    try {
      queue.saveConnection(
        {
          id: 'youtube:UC_QUOTA',
          provider: 'youtube',
          externalAccountId: 'UC_QUOTA',
          name: 'YouTube Quota',
          appId: 'yt-client-1',
          configId: '',
          graphVersion: 'v3',
          grantedScopes: ['https://www.googleapis.com/auth/youtube.upload'],
          declinedScopes: [],
          channels: [{ id: 'youtube:UC_QUOTA', name: 'YT Quota', platform: 'youtube' }]
        },
        new Map([['youtube:UC_QUOTA', Buffer.from('enc:yt-1')]]),
        new Date('2026-12-10T00:00:00Z')
      )
      queue.saveConnection(
        {
          id: 'youtube:UC_AMBIG',
          provider: 'youtube',
          externalAccountId: 'UC_AMBIG',
          name: 'YouTube Ambiguous',
          appId: 'yt-client-2',
          configId: '',
          graphVersion: 'v3',
          grantedScopes: ['https://www.googleapis.com/auth/youtube.upload'],
          declinedScopes: [],
          channels: [{ id: 'youtube:UC_AMBIG', name: 'YT Ambiguous', platform: 'youtube' }]
        },
        new Map([['youtube:UC_AMBIG', Buffer.from('enc:yt-2')]]),
        new Date('2026-12-10T00:00:00Z')
      )
      queue.add(
        'yt-stop-cases',
        [
          {
            channelIds: ['youtube:UC_QUOTA'],
            videoPath: 'q.mp4',
            title: 'Quota Short',
            description: 'Desc',
            tags: [],
            comment: ''
          },
          {
            channelIds: ['youtube:UC_AMBIG'],
            videoPath: 'a.mp4',
            title: 'Ambig Short',
            description: 'Desc',
            tags: [],
            comment: ''
          }
        ],
        new Date('2026-12-11T00:00:00Z')
      )
      queue.updateAppSettings({ maxConcurrentUploads: 5 })
      queue.setSchedulerEnabled(true)

      const publishQuota = vi.fn(async () => {
        throw new YouTubeApiError('Quota exceeded', {
          statusCode: 403,
          reason: 'quotaExceeded',
          isQuotaError: true,
          endpoint: 'https://www.googleapis.com/upload/youtube/v3/videos'
        })
      })
      const publishAmbig = vi.fn(async () => {
        throw new YouTubeApiError('Final chunk transport failure', {
          isTransient: false,
          ambiguousPublish: true,
          endpoint: 'https://upload.example.com/resumable'
        })
      })
      const events: SchedulerEvent[] = []
      const scheduler = new Scheduler(
        queue,
        (channelId) => ({
          publish: channelId === 'youtube:UC_QUOTA' ? publishQuota : publishAmbig,
          comment: vi.fn()
        }),
        (event) => events.push(event)
      )

      await scheduler.tick(new Date('2026-12-11T02:00:00Z'))
      await scheduler.tick(new Date('2026-12-11T02:05:00Z'))

      expect(publishQuota).toHaveBeenCalledTimes(1)
      expect(publishAmbig).toHaveBeenCalledTimes(1)

      const quotaItem = queue.list().find((i) => i.channelId === 'youtube:UC_QUOTA')!
      const ambigItem = queue.list().find((i) => i.channelId === 'youtube:UC_AMBIG')!
      expect(quotaItem).toMatchObject({
        state: 'review',
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null,
        error: 'Đã chạm hạn mức YouTube API trong ngày. Thử lại sau khi reset quota.'
      })
      expect(ambigItem).toMatchObject({
        state: 'review',
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null,
        error: 'Final chunk transport failure'
      })
      expect(events).toHaveLength(2)
      expect(events).toEqual(
        expect.arrayContaining([
          { kind: 'publication_failed', itemId: quotaItem.id },
          { kind: 'publication_failed', itemId: ambigItem.id }
        ])
      )
      const ambigAudit = queue.listAuditEvents({
        category: 'publish',
        queueItemId: ambigItem.id
      })[0]
      expect(ambigAudit.summary).toContain('YouTube')
    } finally {
      queue.close()
    }
  })

  it('dispatches YouTube and Meta jobs via publishDispatcher, refreshes expired YouTube tokens, and composes Meta captions', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'handle-tt-dispatcher-'))
    const videoPath = join(dir, 'clip.mp4')
    await writeFile(videoPath, Buffer.alloc(1024, 5))

    const queue = new ImportQueue(':memory:')
    const originalFetch = globalThis.fetch

    try {
      queue.saveConnection(
        {
          id: 'youtube:UC_DISP',
          provider: 'youtube',
          externalAccountId: 'UC_DISP',
          name: 'YouTube Dispatch',
          appId: 'yt-client-1',
          configId: '',
          graphVersion: 'v3',
          grantedScopes: ['https://www.googleapis.com/auth/youtube.upload'],
          declinedScopes: [],
          channels: [
            {
              id: 'youtube:UC_DISP',
              name: 'YT Dispatch Channel',
              platform: 'youtube',
              youtubePrivacy: 'unlisted',
              youtubeMadeForKids: true
            }
          ]
        },
        new Map([
          [
            'youtube:UC_DISP',
            Buffer.from(
              `enc:${JSON.stringify({
                provider: 'youtube',
                clientId: 'yt-client-1',
                clientSecret: 'yt-secret-1',
                accessToken: 'yt-access-expired',
                refreshToken: 'yt-refresh-1',
                expiresAt: '2026-12-11T01:00:00.000Z'
              })}`,
              'utf8'
            )
          ]
        ]),
        new Date('2026-12-10T00:00:00Z')
      )
      queue.saveConnection(
        {
          id: 'meta:u1',
          provider: 'meta',
          externalAccountId: 'u1',
          name: 'Meta Dispatch',
          appId: 'app-1',
          configId: 'cfg-1',
          graphVersion: 'v26.0',
          grantedScopes: ['pages_manage_posts'],
          declinedScopes: [],
          channels: [{ id: 'facebook:999', name: 'FB Dispatch Page', platform: 'facebook' }]
        },
        new Map([
          [
            'facebook:999',
            Buffer.from(
              `enc:${JSON.stringify({
                graphVersion: 'v26.0',
                pageToken: 'fb-page-tok',
                userToken: 'fb-user-tok'
              })}`,
              'utf8'
            )
          ]
        ]),
        new Date('2026-12-10T00:00:00Z')
      )

      queue.add(
        'dispatch-batch',
        [
          {
            channelIds: ['youtube:UC_DISP', 'facebook:999'],
            videoPath,
            title: 'Short Title',
            description: 'Short description',
            tags: ['gia dung', 'review'],
            comment: 'First comment'
          }
        ],
        new Date('2026-12-11T00:00:00Z')
      )
      queue.setSchedulerEnabled(true)

      let ytSnippetPayload: Record<string, unknown> | null = null
      let ytStatusPayload: Record<string, unknown> | null = null
      let fbFinishDescription = ''

      globalThis.fetch = async (input, init) => {
        const url = input.toString()
        if (url === 'https://oauth2.googleapis.com/token') {
          return Response.json({
            access_token: 'yt-access-refreshed',
            expires_in: 3600
          })
        }
        if (url.startsWith('https://www.googleapis.com/upload/youtube/v3/videos')) {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as {
            snippet: Record<string, unknown>
            status: Record<string, unknown>
          }
          ytSnippetPayload = parsed.snippet
          ytStatusPayload = parsed.status
          return new Response(null, {
            status: 200,
            headers: { Location: 'https://upload.example.com/yt-sess-1' }
          })
        }
        if (url === 'https://upload.example.com/yt-sess-1') {
          return Response.json({ id: 'yt-short-123' }, { status: 200 })
        }
        if (url.startsWith('https://www.googleapis.com/youtube/v3/commentThreads')) {
          return Response.json({ id: 'yt-comment-123' })
        }
        if (url.includes('/999/video_reels')) {
          if (url.includes('upload_phase=start')) {
            return Response.json({
              video_id: 'fb-vid-1',
              upload_url: 'https://rupload.facebook.com/fb-upload/1'
            })
          }
          const bodyStr = init?.body instanceof URLSearchParams ? init.body.toString() : ''
          const params = new URLSearchParams(bodyStr)
          fbFinishDescription = params.get('description') ?? ''
          return Response.json({ success: true, post_id: 'fb-post-999' })
        }
        if (url === 'https://rupload.facebook.com/fb-upload/1') {
          return Response.json({ success: true })
        }
        if (url.includes('/fb-vid-1')) {
          return Response.json({ status: { video_status: 'published' } })
        }
        if (url.includes('/comments')) {
          return Response.json({ id: 'fb-comment-999' })
        }
        return Response.json({}, { status: 404 })
      }

      const scheduler = new Scheduler(queue, (id) => publishDispatcher(queue, id))
      await scheduler.tick(new Date('2026-12-11T02:00:00Z'))

      const ytItem = queue.list().find((i) => i.channelId === 'youtube:UC_DISP')!
      const fbItem = queue.list().find((i) => i.channelId === 'facebook:999')!
      expect(ytItem).toMatchObject({
        state: 'completed',
        remotePostId: 'yt-short-123',
        remoteCommentId: 'yt-comment-123'
      })
      expect(fbItem).toMatchObject({
        state: 'completed',
        remotePostId: 'fb-post-999',
        remoteCommentId: 'fb-comment-999'
      })
      expect(ytSnippetPayload).toMatchObject({
        title: 'Short Title',
        description: 'Short description',
        tags: ['gia dung', 'review']
      })
      expect(ytStatusPayload).toEqual({
        privacyStatus: 'unlisted',
        selfDeclaredMadeForKids: true
      })
      expect(fbFinishDescription).toBe('Short Title\n\nShort description\n\n#giadung #review')

      const updatedCredsRaw = queue.credentials('youtube:UC_DISP')!.toString('utf8')
      expect(updatedCredsRaw).toContain('yt-access-refreshed')

      // Legacy 3-column item (empty title, populated description/caption) derives YouTube title from first line
      queue.add(
        'dispatch-legacy-yt',
        [
          {
            channelIds: ['youtube:UC_DISP'],
            videoPath,
            caption: 'Derived First Line\nSecond line details',
            comment: ''
          }
        ],
        new Date('2026-12-11T00:00:00Z')
      )
      await scheduler.tick(new Date('2026-12-11T05:00:00Z'))
      expect(ytSnippetPayload).toMatchObject({
        title: 'Derived First Line',
        description: 'Derived First Line\nSecond line details'
      })

      expect(publishDispatcher(queue, 'youtube:missing')).toBeNull()
      queue.setChannelEnabled('youtube:UC_DISP', false)
      expect(publishDispatcher(queue, 'youtube:UC_DISP')).toBeNull()
    } finally {
      globalThis.fetch = originalFetch
      queue.close()
      await rm(dir, { recursive: true, force: true })
    }
  })
})
