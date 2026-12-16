import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import ExcelJS from 'exceljs'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const electronMock = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, input: unknown) => unknown>(),
  showOpenDialog:
    vi.fn<
      (
        window: unknown,
        options: { defaultPath?: string; properties?: string[]; title?: string }
      ) => Promise<{ canceled: boolean; filePaths: string[] }>
    >()
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getLoginItemSettings: () => ({ openAtLogin: false }),
    setLoginItemSettings: () => undefined
  },
  dialog: {
    showOpenDialog: electronMock.showOpenDialog
  },
  ipcMain: {
    handle: (channel: string, handler: (event: unknown, input: unknown) => unknown) => {
      electronMock.handlers.set(channel, handler)
    }
  },
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (value: string) => Buffer.from(value, 'utf8'),
    decryptString: (buffer: Buffer) => buffer.toString('utf8')
  },
  BrowserWindow: class {}
}))

import { ImportQueue } from '../../../src/main/import/importQueue'
import { registerImport } from '../../../src/main/import/registerImport'

const now = new Date('2026-12-11T00:00:00.000Z')
const fb1 = 'facebook:1'
const fb2 = 'facebook:2'
const ig1 = 'instagram:1'

function seedChannels(queue: ImportQueue): void {
  queue.saveConnection(
    {
      metaUserId: 'u1',
      name: 'Account One',
      appId: 'app-1',
      configId: 'cfg-1',
      graphVersion: 'v26.0',
      grantedScopes: ['pages_manage_posts'],
      declinedScopes: [],
      channels: [
        { id: fb1, name: 'Page 1', platform: 'facebook' },
        { id: fb2, name: 'Page 2', platform: 'facebook' },
        { id: ig1, name: 'IG 1', platform: 'instagram', linkedPageId: '1' }
      ]
    },
    new Map([
      [fb1, Buffer.from('tok-fb1')],
      [fb2, Buffer.from('tok-fb2')],
      [ig1, Buffer.from('tok-ig1')]
    ]),
    now
  )
}

describe('queue waiting-item controls, bulk schedules, and lastImportDir', () => {
  beforeEach(() => {
    electronMock.handlers.clear()
    electronMock.showOpenDialog.mockReset()
  })

  it('updates caption and comment on scheduled items, enforces caption rules, and rejects non-scheduled items', () => {
    const queue = new ImportQueue(':memory:')
    try {
      seedChannels(queue)
      queue.add(
        'b1',
        [
          { channelIds: [fb1], videoPath: 'a.mp4', caption: 'Old caption', comment: 'Old comment' },
          { channelIds: [fb1], videoPath: 'b.mp4', caption: 'Second', comment: '' }
        ],
        now
      )
      const [first, second] = queue.list()

      const updated = queue.updateScheduledItem(first.id, {
        caption: '  New caption  ',
        comment: '  https://shop.vn/1  '
      })
      expect(updated.caption).toBe('New caption')
      expect(updated.comment).toBe('https://shop.vn/1')
      expect(queue.list().find((i) => i.id === first.id)).toMatchObject({
        caption: 'New caption',
        comment: 'https://shop.vn/1'
      })

      const scheduleAudits = queue.listAuditEvents({
        category: 'schedule',
        queueItemId: first.id
      })
      expect(scheduleAudits.length).toBeGreaterThanOrEqual(1)

      expect(() => queue.updateScheduledItem(first.id, { caption: '   ', comment: 'Ok' })).toThrow()
      expect(() =>
        queue.updateScheduledItem(first.id, { caption: 'x'.repeat(2201), comment: '' })
      ).toThrow()

      expect(queue.claim(first.id, 'scheduled')).toBe(true)
      expect(() =>
        queue.updateScheduledItem(first.id, { caption: 'While publishing', comment: '' })
      ).toThrow()

      queue.recordReel(first.id, 'post-1', false)
      expect(() =>
        queue.updateScheduledItem(first.id, { caption: 'Completed', comment: '' })
      ).toThrow()

      expect(queue.cancelScheduled(second.id)).toBe(true)
      expect(() =>
        queue.updateScheduledItem(second.id, { caption: 'Cancelled', comment: '' })
      ).toThrow()
    } finally {
      queue.close()
    }
  })

  it('updateScheduledItem updates title, description, tags, comment and validates differently for facebook vs youtube', () => {
    const queue = new ImportQueue(':memory:')
    try {
      seedChannels(queue)
      queue.saveConnection(
        {
          provider: 'youtube',
          externalAccountId: 'UC-yt-1',
          name: 'YouTube One',
          appId: 'yt-client-1',
          configId: '',
          graphVersion: 'v3',
          grantedScopes: [],
          declinedScopes: [],
          channels: [{ id: 'youtube:UC-yt-1', name: 'YT Channel', platform: 'youtube' }]
        },
        new Map([['youtube:UC-yt-1', Buffer.from('tok-yt1')]]),
        now
      )

      queue.add(
        'b-4field',
        [
          {
            channelIds: [fb1, 'youtube:UC-yt-1'],
            videoPath: 'short.mp4',
            title: 'Tiêu đề ban đầu',
            description: 'Mô tả ban đầu',
            tags: ['review', 'gia dụng'],
            comment: 'Bình luận đầu'
          }
        ],
        now
      )

      const fbItem = queue.list().find((i) => i.channelId === fb1)!
      const ytItem = queue.list().find((i) => i.channelId === 'youtube:UC-yt-1')!

      expect(fbItem).toMatchObject({
        title: 'Tiêu đề ban đầu',
        description: 'Mô tả ban đầu',
        tags: ['review', 'gia dụng'],
        caption: 'Tiêu đề ban đầu\n\nMô tả ban đầu\n\n#review #giadụng',
        comment: 'Bình luận đầu'
      })
      expect(ytItem).toMatchObject({
        title: 'Tiêu đề ban đầu',
        description: 'Mô tả ban đầu',
        tags: ['review', 'gia dụng'],
        caption: 'Tiêu đề ban đầu\n\nMô tả ban đầu\n\n#review #giadụng',
        comment: 'Bình luận đầu'
      })

      // Meta allows >100-char title as long as composed caption <= 2,200.
      const longMetaTitle = 't'.repeat(120)
      const fbUpdated = queue.updateScheduledItem(fbItem.id, {
        title: `  ${longMetaTitle}  `,
        description: '  Mô tả Facebook mới  ',
        tags: 'shorts, #Gia dụng',
        comment: '  https://shop.vn/fb  '
      })
      expect(fbUpdated).toMatchObject({
        title: longMetaTitle,
        description: 'Mô tả Facebook mới',
        tags: ['shorts', 'Gia dụng'],
        caption: `${longMetaTitle}\n\nMô tả Facebook mới\n\n#shorts #Giadụng`,
        comment: 'https://shop.vn/fb'
      })
      expect(() =>
        queue.updateScheduledItem(fbItem.id, {
          title: 'Tiêu đề',
          description: 'd'.repeat(2201),
          tags: [],
          comment: ''
        })
      ).toThrow()

      // YouTube allows >2,200-char description (<= 5,000) when title and tags are valid.
      const longYtDesc = 'd'.repeat(3000)
      const ytUpdated = queue.updateScheduledItem(ytItem.id, {
        title: '  Tiêu đề YouTube hợp lệ  ',
        description: `  ${longYtDesc}  `,
        tags: ['shorts', 'review sản phẩm'],
        comment: '  https://shop.vn/yt  '
      })
      expect(ytUpdated).toMatchObject({
        title: 'Tiêu đề YouTube hợp lệ',
        description: longYtDesc,
        tags: ['shorts', 'review sản phẩm'],
        caption: `Tiêu đề YouTube hợp lệ\n\n${longYtDesc}\n\n#shorts #reviewsảnphẩm`,
        comment: 'https://shop.vn/yt'
      })

      // YouTube rejects empty title, >100-char title, >5,000-char description, < or > in tags, and >500-char tags.
      expect(() =>
        queue.updateScheduledItem(ytItem.id, {
          title: '   ',
          description: 'Mô tả hợp lệ',
          tags: [],
          comment: ''
        })
      ).toThrow()
      expect(() =>
        queue.updateScheduledItem(ytItem.id, {
          title: 't'.repeat(101),
          description: 'Mô tả hợp lệ',
          tags: [],
          comment: ''
        })
      ).toThrow()
      expect(() =>
        queue.updateScheduledItem(ytItem.id, {
          title: 'Tiêu đề hợp lệ',
          description: 'd'.repeat(5001),
          tags: [],
          comment: ''
        })
      ).toThrow()
      expect(() =>
        queue.updateScheduledItem(ytItem.id, {
          title: 'Tiêu đề hợp lệ',
          description: 'Mô tả',
          tags: ['bad<tag>'],
          comment: ''
        })
      ).toThrow()
      expect(() =>
        queue.updateScheduledItem(ytItem.id, {
          title: 'Tiêu đề hợp lệ',
          description: 'Mô tả',
          tags: ['a'.repeat(501)],
          comment: ''
        })
      ).toThrow()
    } finally {
      queue.close()
    }
  })

  it('unlocks a locked scheduled item and reflows only its channel', () => {
    const queue = new ImportQueue(':memory:')
    try {
      seedChannels(queue)
      queue.add(
        'b-unlock',
        [
          { channelIds: [fb1, ig1], videoPath: 'a.mp4', caption: 'A', comment: '' },
          { channelIds: [fb1, ig1], videoPath: 'b.mp4', caption: 'B', comment: '' }
        ],
        now
      )
      const fbItems = queue.list().filter((i) => i.channelId === fb1)
      const igBefore = queue
        .list()
        .filter((i) => i.channelId === ig1)
        .map((i) => i.scheduledAt)

      queue.moveScheduled(fbItems[0].id, '2026-12-11T09:30:00.000Z', now)
      expect(queue.list().find((i) => i.id === fbItems[0].id)?.locked).toBe(true)

      // Move IG item manually too so we verify IG is untouched
      const igFirst = queue.list().find((i) => i.channelId === ig1)!
      queue.moveScheduled(igFirst.id, '2026-12-11T10:30:00.000Z', now)

      const unlocked = queue.unlockScheduledItem(fbItems[0].id, now)
      expect(unlocked.locked).toBe(false)
      expect(unlocked.scheduledAt).toBe('2026-12-11T05:00:00.000Z')
      expect(
        queue
          .list()
          .filter((i) => i.channelId === fb1)
          .map((i) => ({ id: i.id, scheduledAt: i.scheduledAt, locked: i.locked }))
      ).toEqual([
        { id: fbItems[1].id, scheduledAt: '2026-12-11T02:00:00.000Z', locked: false },
        { id: fbItems[0].id, scheduledAt: '2026-12-11T05:00:00.000Z', locked: false }
      ])

      const igAfter = queue.list().filter((i) => i.channelId === ig1)
      expect(igAfter.find((i) => i.id === igFirst.id)).toMatchObject({
        locked: true,
        scheduledAt: '2026-12-11T10:30:00.000Z'
      })
      expect(igAfter.find((i) => i.id !== igFirst.id)?.scheduledAt).toBe(igBefore[1])

      expect(
        queue.listAuditEvents({ category: 'schedule', queueItemId: fbItems[0].id })
      ).toHaveLength(1)

      expect(queue.claim(fbItems[1].id, 'scheduled')).toBe(true)
      expect(() => queue.unlockScheduledItem(fbItems[1].id, now)).toThrow()
    } finally {
      queue.close()
    }
  })

  it('requeues review items without remotePostId to the next available future slot and rejects posted items', () => {
    const queue = new ImportQueue(':memory:')
    try {
      seedChannels(queue)
      queue.add(
        'b-review',
        [
          { channelIds: [fb1], videoPath: 'a.mp4', caption: 'A', comment: '' },
          { channelIds: [fb1], videoPath: 'b.mp4', caption: 'B', comment: '' },
          { channelIds: [fb1], videoPath: 'c.mp4', caption: 'C', comment: '' }
        ],
        now
      )
      const [first, second, third] = queue.list()

      expect(queue.claim(first.id, 'scheduled')).toBe(true)
      queue.scheduleRetry(first.id, 'publishing', 'publish', '2026-12-11T02:05:00.000Z', 'Retry')
      expect(queue.claim(first.id, 'retry_wait')).toBe(true)
      queue.fail(first.id, 'publishing', 'Ambiguous timeout')

      const requeueAt = new Date('2026-12-11T03:00:00.000Z')
      // second is at 05:00Z, third is at 12:00Z, so next free slot after 03:00Z is 2026-12-12T02:00:00.000Z
      const requeued = queue.requeueReviewItem(first.id, requeueAt)
      expect(requeued).toMatchObject({
        id: first.id,
        state: 'scheduled',
        scheduledAt: '2026-12-12T02:00:00.000Z',
        locked: false,
        error: null,
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      })
      expect(second.scheduledAt).toBe('2026-12-11T05:00:00.000Z')
      expect(third.scheduledAt).toBe('2026-12-11T12:00:00.000Z')
      expect(queue.listAuditEvents({ category: 'schedule', queueItemId: first.id })).toHaveLength(1)

      // Item in review that ALREADY has remotePostId must be rejected
      expect(queue.claim(second.id, 'scheduled')).toBe(true)
      queue.recordReel(second.id, 'fb-post-999', true)
      expect(queue.claim(second.id, 'comment_pending')).toBe(true)
      // Simulate interruption or non-review state
      expect(() => queue.requeueReviewItem(second.id, requeueAt)).toThrow()

      // Even if a row is in 'review' with remotePostId populated, reject it
      const dbInternal = (queue as unknown as { db: { exec: (sql: string) => void } }).db
      dbInternal.exec(
        `UPDATE import_queue SET state = 'review', remotePostId = 'fb-post-999' WHERE id = ${second.id}`
      )
      expect(() => queue.requeueReviewItem(second.id, requeueAt)).toThrow()

      // Non-review scheduled item is rejected
      expect(() => queue.requeueReviewItem(third.id, requeueAt)).toThrow()
    } finally {
      queue.close()
    }
  })

  it('applies bulk channel schedule updates atomically and preserves paused state unless includePaused is true', () => {
    const queue = new ImportQueue(':memory:')
    try {
      seedChannels(queue)
      queue.setChannelSchedule(fb1, {
        weekdays: [0, 1, 2, 3, 4, 5, 6],
        times: ['09:00', '12:00'],
        paused: true
      })
      queue.add(
        'b-bulk',
        [{ channelIds: [fb1, fb2, ig1], videoPath: 'a.mp4', caption: 'A', comment: '' }],
        now
      )
      const igBefore = queue.list().find((i) => i.channelId === ig1)!.scheduledAt

      queue.applyChannelScheduleBulk(
        {
          weekdays: [1],
          times: ['08:00'],
          paused: false,
          excludedDates: ['2026-12-14']
        },
        [fb1, fb2],
        { includePaused: false },
        now
      )

      expect(queue.channelSchedule(fb1)).toEqual({
        weekdays: [1],
        times: ['08:00'],
        paused: true,
        excludedDates: ['2026-12-14'],
        pausedRanges: []
      })
      expect(queue.channelSchedule(fb2)).toEqual({
        weekdays: [1],
        times: ['08:00'],
        paused: false,
        excludedDates: ['2026-12-14'],
        pausedRanges: []
      })
      expect(queue.list().find((i) => i.channelId === fb1)?.scheduledAt).toBe(
        '2026-12-21T01:00:00.000Z'
      )
      expect(queue.list().find((i) => i.channelId === fb2)?.scheduledAt).toBe(
        '2026-12-21T01:00:00.000Z'
      )
      expect(queue.list().find((i) => i.channelId === ig1)?.scheduledAt).toBe(igBefore)
      expect(queue.listAuditEvents({ category: 'schedule' })).toHaveLength(1)

      // When includePaused is true, paused flag is updated too
      queue.applyChannelScheduleBulk(
        {
          weekdays: [1],
          times: ['08:00'],
          paused: false,
          excludedDates: ['2026-12-14']
        },
        [fb1],
        { includePaused: true },
        now
      )
      expect(queue.channelSchedule(fb1).paused).toBe(false)

      // Rejects empty channel list and rolls back on unknown channel ID
      expect(() =>
        queue.applyChannelScheduleBulk(
          { weekdays: [2], times: ['10:00'], paused: false },
          [],
          {},
          now
        )
      ).toThrow()
      expect(() =>
        queue.applyChannelScheduleBulk(
          { weekdays: [2], times: ['10:00'], paused: false },
          [fb1, 'facebook:missing'],
          {},
          now
        )
      ).toThrow()
      expect(queue.channelSchedule(fb1).weekdays).toEqual([1])
    } finally {
      queue.close()
    }
  })

  it('persists lastImportDir per channel and wires preview/save/queue IPC handlers with Zod validation', async () => {
    const folder = await mkdtemp(join(tmpdir(), 'handle-tt-task5-ipc-'))
    const queue = new ImportQueue(':memory:')
    const fakeWindow = { webContents: { mainFrame: {} } }
    const invoke = async (name: string, input?: unknown): Promise<unknown> => {
      const handler = electronMock.handlers.get(`import:${name}`)
      if (!handler) throw new Error(`Missing handler import:${name}`)
      return handler(
        { sender: fakeWindow.webContents, senderFrame: fakeWindow.webContents.mainFrame },
        input
      )
    }

    try {
      seedChannels(queue)
      queue.setChannelLastImportDir(fb1, folder)
      expect(queue.channels().find((c) => c.id === fb1)?.lastImportDir).toBe(folder)

      const missingDir = join(folder, 'does-not-exist')
      queue.setChannelLastImportDir(fb2, missingDir)
      expect(queue.channels().find((c) => c.id === fb2)?.lastImportDir).toBe(missingDir)

      const workbook = new ExcelJS.Workbook()
      const sheet = workbook.addWorksheet('Reels')
      sheet.addRows([
        ['video_filename', 'caption', 'comment'],
        ['clip.mp4', 'Hello reel', 'First comment']
      ])
      const workbookPath = join(folder, 'reels.xlsx')
      await workbook.xlsx.writeFile(workbookPath)
      await writeFile(join(folder, 'clip.mp4'), Buffer.from('0000ftypisom'))

      registerImport(
        queue,
        () => fakeWindow as never,
        false,
        () => undefined
      )

      // When preferredChannelId has a non-existent lastImportDir, defaultPath is omitted
      electronMock.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] })
      expect(await invoke('preview', fb2)).toBeNull()
      expect(electronMock.showOpenDialog.mock.calls[0][1].defaultPath).toBeUndefined()

      // When preferredChannelId has an existing lastImportDir, defaultPath is passed to both dialogs
      electronMock.showOpenDialog
        .mockResolvedValueOnce({ canceled: false, filePaths: [workbookPath] })
        .mockResolvedValueOnce({ canceled: false, filePaths: [folder] })
      const preview = (await invoke('preview', fb1)) as { id: string; rows: unknown[] }
      expect(preview).not.toBeNull()
      expect(JSON.stringify(preview)).not.toContain(workbookPath)
      expect(electronMock.showOpenDialog.mock.calls[1][1].defaultPath).toBe(folder)
      expect(electronMock.showOpenDialog.mock.calls[2][1].defaultPath).toBe(folder)

      // On save, lastImportDir is stored for every distinct selected channel AND preferredChannelId
      const savedCount = await invoke('save', {
        id: preview.id,
        acceptWarnings: true,
        rows: [{ rowNumber: 2, channelIds: [ig1] }]
      })
      expect(savedCount).toBe(1)
      expect(queue.channels().find((c) => c.id === ig1)?.lastImportDir).toBe(folder)
      expect(queue.channels().find((c) => c.id === fb1)?.lastImportDir).toBe(folder)
      const importAudits = queue.listAuditEvents({ category: 'import' })
      expect(importAudits).toHaveLength(1)
      expect(importAudits[0]).toMatchObject({
        level: 'info',
        category: 'import',
        channelId: ig1,
        summary: 'Nhập 1 video từ Excel (1 mục xếp lịch)'
      })
      expect(JSON.stringify(importAudits[0])).not.toContain(folder)
      expect(JSON.stringify(importAudits[0])).not.toContain(workbookPath)

      const [savedItem] = queue.list()
      const edited = (await invoke('updateScheduled', {
        id: savedItem.id,
        caption: 'Edited via IPC',
        comment: 'Edited comment'
      })) as { caption: string; comment: string }
      expect(edited).toMatchObject({ caption: 'Edited via IPC', comment: 'Edited comment' })

      queue.moveScheduled(savedItem.id, '2099-01-01T02:00:00.000Z', now)
      const unlocked = (await invoke('unlockScheduled', savedItem.id)) as { locked: boolean }
      expect(unlocked.locked).toBe(false)

      await invoke('applyScheduleBulk', {
        settings: {
          weekdays: [1, 3, 5],
          times: ['09:00'],
          paused: false,
          excludedDates: ['2099-01-02']
        },
        channelIds: [fb1, ig1],
        includePaused: false
      })
      expect(queue.channelSchedule(fb1).excludedDates).toEqual(['2099-01-02'])
      expect(queue.channelSchedule(ig1).excludedDates).toEqual(['2099-01-02'])

      expect(queue.claim(savedItem.id, 'scheduled')).toBe(true)
      queue.fail(savedItem.id, 'publishing', 'Timeout')
      const requeued = (await invoke('requeueReview', savedItem.id)) as { state: string }
      expect(requeued.state).toBe('scheduled')

      await expect(
        invoke('applyScheduleBulk', {
          settings: {
            weekdays: [1],
            times: ['09:00'],
            paused: false,
            excludedDates: ['2026-02-31']
          },
          channelIds: [fb1]
        })
      ).rejects.toThrow()
    } finally {
      queue.close()
      await rm(folder, { recursive: true, force: true })
    }
  })

  it('cancelBulk cancels eligible states (including locked) and skips in-flight/terminal states with 1 audit event', () => {
    const queue = new ImportQueue(':memory:')
    try {
      seedChannels(queue)
      queue.add(
        'b-cancel-bulk',
        Array.from({ length: 10 }, (_, idx) => ({
          channelIds: [fb1],
          videoPath: `v${idx + 1}.mp4`,
          caption: `Video ${idx + 1}`,
          comment: ''
        })),
        now
      )
      const items = queue.list()
      const [
        schedUnlocked,
        schedLocked,
        retryItem,
        reviewItem,
        commentFailedItem,
        commentReviewItem,
        publishingItem,
        commentPendingItem,
        commentingItem,
        completedItem
      ] = items

      // Put one extra item in cancelled state
      queue.add(
        'b-cancel-bulk-2',
        [{ channelIds: [fb1], videoPath: 'v11.mp4', caption: 'Video 11', comment: '' }],
        now
      )
      const cancelledAlready = queue.list().find((i) => i.videoPath === 'v11.mp4')!
      expect(queue.cancelScheduled(cancelledAlready.id)).toBe(true)

      queue.moveScheduled(schedLocked.id, '2099-01-01T02:00:00.000Z', now)

      expect(queue.claim(retryItem.id, 'scheduled')).toBe(true)
      queue.scheduleRetry(retryItem.id, 'publishing', 'publish', '2026-12-11T04:00:00.000Z', 'Net')

      expect(queue.claim(reviewItem.id, 'scheduled')).toBe(true)
      queue.fail(reviewItem.id, 'publishing', 'Review me')

      expect(queue.claim(commentFailedItem.id, 'scheduled')).toBe(true)
      queue.recordReel(commentFailedItem.id, 'post-cf', true)
      expect(queue.claim(commentFailedItem.id, 'comment_pending')).toBe(true)
      queue.fail(commentFailedItem.id, 'commenting', 'Comment failed')

      const dbInternal = (queue as unknown as { db: { exec: (sql: string) => void } }).db
      dbInternal.exec(
        `UPDATE import_queue SET state = 'comment_review', error = 'Check comment' WHERE id = ${commentReviewItem.id}`
      )

      expect(queue.claim(publishingItem.id, 'scheduled')).toBe(true)

      expect(queue.claim(commentPendingItem.id, 'scheduled')).toBe(true)
      queue.recordReel(commentPendingItem.id, 'post-cp', true)

      expect(queue.claim(commentingItem.id, 'scheduled')).toBe(true)
      queue.recordReel(commentingItem.id, 'post-c', true)
      expect(queue.claim(commentingItem.id, 'comment_pending')).toBe(true)

      expect(queue.claim(completedItem.id, 'scheduled')).toBe(true)
      queue.recordReel(completedItem.id, 'post-done', false)

      const result = queue.cancelBulk([
        schedUnlocked.id,
        schedUnlocked.id, // duplicate ID
        schedLocked.id,
        retryItem.id,
        reviewItem.id,
        commentFailedItem.id,
        commentReviewItem.id,
        publishingItem.id,
        commentPendingItem.id,
        commentingItem.id,
        completedItem.id,
        cancelledAlready.id,
        999999 // non-existent
      ])

      expect(result).toEqual({
        cancelledIds: [
          schedUnlocked.id,
          schedLocked.id,
          retryItem.id,
          reviewItem.id,
          commentFailedItem.id,
          commentReviewItem.id
        ],
        skippedCount: 6
      })

      const afterById = new Map(queue.list().map((item) => [item.id, item]))
      expect(afterById.get(schedUnlocked.id)?.state).toBe('cancelled')
      expect(afterById.get(schedLocked.id)?.state).toBe('cancelled')
      expect(afterById.get(retryItem.id)).toMatchObject({
        state: 'cancelled',
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null,
        error: null
      })
      expect(afterById.get(reviewItem.id)?.state).toBe('cancelled')
      expect(afterById.get(commentFailedItem.id)?.state).toBe('cancelled')
      expect(afterById.get(commentReviewItem.id)?.state).toBe('cancelled')

      expect(afterById.get(publishingItem.id)?.state).toBe('publishing')
      expect(afterById.get(commentPendingItem.id)?.state).toBe('comment_pending')
      expect(afterById.get(commentingItem.id)?.state).toBe('commenting')
      expect(afterById.get(completedItem.id)?.state).toBe('completed')
      expect(afterById.get(cancelledAlready.id)?.state).toBe('cancelled')

      const audits = queue.listAuditEvents({ category: 'schedule' })
      expect(audits).toHaveLength(1)
      expect(audits[0].summary).toContain('6')

      // All-skipped bulk cancel records no extra audit event
      const noOpResult = queue.cancelBulk([publishingItem.id, completedItem.id])
      expect(noOpResult).toEqual({ cancelledIds: [], skippedCount: 2 })
      expect(queue.listAuditEvents({ category: 'schedule' })).toHaveLength(1)
    } finally {
      queue.close()
    }
  })

  it('requeueReviewBulk requeues only review items with remotePostId === null into sequential non-colliding slots', () => {
    const queue = new ImportQueue(':memory:')
    try {
      seedChannels(queue)
      queue.add(
        'b-requeue-bulk',
        [
          { channelIds: [fb1], videoPath: 'r1.mp4', caption: 'R1', comment: '' },
          { channelIds: [fb1], videoPath: 'r2.mp4', caption: 'R2', comment: '' },
          { channelIds: [fb1], videoPath: 'r3-posted.mp4', caption: 'R3', comment: '' },
          { channelIds: [fb1], videoPath: 's1-unlocked.mp4', caption: 'S1', comment: '' },
          { channelIds: [fb1], videoPath: 's2-locked.mp4', caption: 'S2', comment: '' }
        ],
        now
      )
      const [r1, r2, r3Posted, s1Unlocked, s2Locked] = queue.list()

      // Lock s2 at 2026-12-12T05:00:00.000Z (a standard 12:00 VN slot)
      queue.moveScheduled(s2Locked.id, '2026-12-12T05:00:00.000Z', now)

      // Move r1 and r2 into review with retry metadata and error, with future scheduledAt to also test swap safety
      expect(queue.claim(r1.id, 'scheduled')).toBe(true)
      queue.scheduleRetry(r1.id, 'publishing', 'publish', '2026-12-11T03:00:00.000Z', 'Retry')
      expect(queue.claim(r1.id, 'retry_wait')).toBe(true)
      queue.fail(r1.id, 'publishing', 'Timed out 1')

      expect(queue.claim(r2.id, 'scheduled')).toBe(true)
      queue.fail(r2.id, 'publishing', 'Timed out 2')

      // r3Posted has remotePostId !== null even though state is review
      const dbInternal = (queue as unknown as { db: { exec: (sql: string) => void } }).db
      dbInternal.exec(
        `UPDATE import_queue SET state = 'review', remotePostId = 'ig-123', error = 'Ambiguous' WHERE id = ${r3Posted.id}`
      )

      const requeueAt = new Date('2026-12-11T00:30:00.000Z')
      const result = queue.requeueReviewBulk(
        [r1.id, r1.id, r2.id, r3Posted.id, s1Unlocked.id, 999999],
        requeueAt
      )

      expect(result).toEqual({
        requeuedIds: [r1.id, r2.id],
        skippedCount: 3
      })

      const afterById = new Map(queue.list().map((item) => [item.id, item]))
      // Free slots after 2026-12-11T00:30Z on default schedule (02:00Z, 05:00Z, 12:00Z):
      // 2026-12-11T02:00Z (freed from r1), 2026-12-11T05:00Z (freed from r2), 2026-12-11T12:00Z (occupied by r3Posted),
      // 2026-12-12T02:00Z (occupied by s1Unlocked), 2026-12-12T05:00Z (occupied by s2Locked)
      expect(afterById.get(r1.id)).toMatchObject({
        state: 'scheduled',
        locked: false,
        error: null,
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      })
      expect(afterById.get(r2.id)).toMatchObject({
        state: 'scheduled',
        locked: false,
        error: null,
        retryCount: 0,
        nextRetryAt: null,
        retryStage: null
      })
      expect(afterById.get(r1.id)?.scheduledAt).not.toBe(afterById.get(r2.id)?.scheduledAt)
      expect(afterById.get(r1.id)?.scheduledAt).not.toBe(s1Unlocked.scheduledAt)
      expect(afterById.get(r2.id)?.scheduledAt).not.toBe(s2Locked.scheduledAt)
      expect(Date.parse(afterById.get(r1.id)!.scheduledAt)).toBeGreaterThan(requeueAt.getTime())
      expect(Date.parse(afterById.get(r2.id)!.scheduledAt)).toBeGreaterThan(requeueAt.getTime())

      // r3Posted and s2Locked untouched
      expect(afterById.get(r3Posted.id)).toMatchObject({
        state: 'review',
        remotePostId: 'ig-123'
      })
      expect(afterById.get(s2Locked.id)).toMatchObject({
        state: 'scheduled',
        locked: true,
        scheduledAt: '2026-12-12T05:00:00.000Z'
      })

      expect(queue.listAuditEvents({ category: 'schedule' })).toHaveLength(1)

      // When nothing is eligible, returns empty and writes no extra audit event
      expect(queue.requeueReviewBulk([r3Posted.id, s1Unlocked.id], requeueAt)).toEqual({
        requeuedIds: [],
        skippedCount: 2
      })
      expect(queue.listAuditEvents({ category: 'schedule' })).toHaveLength(1)
    } finally {
      queue.close()
    }
  })

  it('reorderChannelItem swaps adjacent unlocked scheduled items over locked slots, handles boundaries, and rejects locked/non-scheduled items', () => {
    const queue = new ImportQueue(':memory:')
    try {
      seedChannels(queue)
      queue.add(
        'b-reorder',
        [
          { channelIds: [fb1], videoPath: 'u1.mp4', caption: 'U1', comment: '' },
          { channelIds: [fb1], videoPath: 'locked.mp4', caption: 'Locked', comment: '' },
          { channelIds: [fb1], videoPath: 'u2.mp4', caption: 'U2', comment: '' },
          { channelIds: [fb1], videoPath: 'u3.mp4', caption: 'U3', comment: '' },
          { channelIds: [fb1], videoPath: 'retry.mp4', caption: 'Retry', comment: '' },
          { channelIds: [ig1], videoPath: 'ig.mp4', caption: 'IG', comment: '' }
        ],
        now
      )
      const fbItems = queue.list().filter((i) => i.channelId === fb1)
      const [u1, lockedMid, u2, u3, retryItem] = fbItems
      const igItem = queue.list().find((i) => i.channelId === ig1)!

      // Lock lockedMid chronologically between u1 (2026-12-11T02:00Z) and u2 (2026-12-11T12:00Z)
      const lockedSlot = '2026-12-11T08:00:00.000Z'
      queue.moveScheduled(lockedMid.id, lockedSlot, now)

      // Put retryItem into retry_wait
      expect(queue.claim(retryItem.id, 'scheduled')).toBe(true)
      queue.scheduleRetry(retryItem.id, 'publishing', 'publish', '2026-12-11T04:00:00.000Z', 'Err')

      const u1Slot = u1.scheduledAt
      const u2Slot = u2.scheduledAt
      const u3Slot = u3.scheduledAt

      // Boundary no-ops: first unlocked 'up', last unlocked 'down'
      const boundaryUp = queue.reorderChannelItem(u1.id, 'up')
      expect(boundaryUp.find((i) => i.id === u1.id)?.scheduledAt).toBe(u1Slot)
      const boundaryDown = queue.reorderChannelItem(u3.id, 'down')
      expect(boundaryDown.find((i) => i.id === u3.id)?.scheduledAt).toBe(u3Slot)
      expect(queue.listAuditEvents({ category: 'schedule' })).toHaveLength(0)

      // Move u2 UP -> swaps directly with u1 over lockedMid without altering lockedMid
      const afterUp = queue.reorderChannelItem(u2.id, 'up')
      expect(afterUp.find((i) => i.id === u2.id)?.scheduledAt).toBe(u1Slot)
      expect(afterUp.find((i) => i.id === u1.id)?.scheduledAt).toBe(u2Slot)
      expect(afterUp.find((i) => i.id === lockedMid.id)).toMatchObject({
        scheduledAt: lockedSlot,
        locked: true
      })
      expect(queue.list().find((i) => i.id === retryItem.id)?.scheduledAt).toBe(
        retryItem.scheduledAt
      )
      expect(queue.list().find((i) => i.id === igItem.id)?.scheduledAt).toBe(igItem.scheduledAt)
      expect(queue.listAuditEvents({ category: 'schedule' })).toHaveLength(1)

      // Move u2 DOWN -> swaps back with u1
      const afterDown = queue.reorderChannelItem(u2.id, 'down')
      expect(afterDown.find((i) => i.id === u2.id)?.scheduledAt).toBe(u2Slot)
      expect(afterDown.find((i) => i.id === u1.id)?.scheduledAt).toBe(u1Slot)
      expect(queue.listAuditEvents({ category: 'schedule' })).toHaveLength(2)

      // Rejects locked item and non-scheduled item with Vietnamese errors
      expect(() => queue.reorderChannelItem(lockedMid.id, 'up')).toThrow(/Đặt tay|mở khóa/i)
      expect(() => queue.reorderChannelItem(retryItem.id, 'up')).toThrow(/chờ/i)
    } finally {
      queue.close()
    }
  })

  it('shuffleChannelQueue shuffles only unlocked scheduled items deterministically and preserves locked and retry_wait items', () => {
    const queue = new ImportQueue(':memory:')
    try {
      seedChannels(queue)
      queue.add(
        'b-shuffle',
        [
          { channelIds: [fb1], videoPath: 'u1.mp4', caption: 'U1', comment: '' },
          { channelIds: [fb1], videoPath: 'locked.mp4', caption: 'Locked', comment: '' },
          { channelIds: [fb1], videoPath: 'retry.mp4', caption: 'Retry', comment: '' },
          { channelIds: [fb2], videoPath: 'fb2.mp4', caption: 'FB2', comment: '' }
        ],
        now
      )
      const [u1, lockedItem, retryItem] = queue.list().filter((i) => i.channelId === fb1)
      queue.moveScheduled(lockedItem.id, '2026-12-11T09:30:00.000Z', now)
      expect(queue.claim(retryItem.id, 'scheduled')).toBe(true)
      queue.scheduleRetry(retryItem.id, 'publishing', 'publish', '2026-12-11T03:00:00.000Z', 'Err')

      // < 2 unlocked scheduled items -> returns 0 and records no audit event
      expect(queue.shuffleChannelQueue(fb1, () => 0)).toBe(0)
      expect(queue.listAuditEvents({ category: 'schedule' })).toHaveLength(0)

      // Add 2 more unlocked scheduled items so fb1 has 3 unlocked scheduled items
      queue.add(
        'b-shuffle-2',
        [
          { channelIds: [fb1], videoPath: 'u2.mp4', caption: 'U2', comment: '' },
          { channelIds: [fb1], videoPath: 'u3.mp4', caption: 'U3', comment: '' }
        ],
        now
      )
      const unlockedBefore = queue
        .list()
        .filter((i) => i.channelId === fb1 && i.state === 'scheduled' && !i.locked)
      expect(unlockedBefore).toHaveLength(3)
      const originalSlots = unlockedBefore.map((i) => i.scheduledAt)
      const fb2Before = queue.list().find((i) => i.channelId === fb2)!.scheduledAt

      // Deterministic Fisher-Yates with randomFn always returning 0 rotates slots: [s1, s2, s0]
      const shuffledCount = queue.shuffleChannelQueue(fb1, () => 0)
      expect(shuffledCount).toBe(3)

      const afterById = new Map(queue.list().map((i) => [i.id, i]))
      expect(afterById.get(unlockedBefore[0].id)?.scheduledAt).toBe(originalSlots[1])
      expect(afterById.get(unlockedBefore[1].id)?.scheduledAt).toBe(originalSlots[2])
      expect(afterById.get(unlockedBefore[2].id)?.scheduledAt).toBe(originalSlots[0])

      expect(afterById.get(lockedItem.id)).toMatchObject({
        locked: true,
        scheduledAt: '2026-12-11T09:30:00.000Z'
      })
      expect(afterById.get(retryItem.id)).toMatchObject({
        state: 'retry_wait',
        scheduledAt: retryItem.scheduledAt,
        nextRetryAt: '2026-12-11T03:00:00.000Z'
      })
      expect(queue.list().find((i) => i.channelId === fb2)?.scheduledAt).toBe(fb2Before)

      const audits = queue.listAuditEvents({ category: 'schedule', channelId: fb1 })
      expect(audits).toHaveLength(1)
      expect(audits[0].summary).toContain('Trộn thứ tự 3 bài chờ đăng')
      expect(u1.id).toBe(unlockedBefore[0].id)
    } finally {
      queue.close()
    }
  })
})
