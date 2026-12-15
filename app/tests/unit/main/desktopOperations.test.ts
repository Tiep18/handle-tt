import { expect, it, vi } from 'vitest'
import { loginLaunchOptions, shouldOpenWorkspace } from '../../../src/main/desktopOperations'

it.skipIf(Number(process.versions.node.split('.')[0]) < 22)(
  'keeps notification and tray preferences independent and reports failed comments',
  async () => {
    const { ImportQueue } = await import('../../../src/main/import/importQueue')
    const { Scheduler } = await import('../../../src/main/scheduler/scheduler')
    const queue = new ImportQueue(':memory:')
    try {
      queue.setNotificationsEnabled(false)
      queue.setKeepInTray(true)
      expect(queue.notificationsEnabled()).toBe(false)
      expect(queue.keepInTray()).toBe(true)
      queue.setNotificationsEnabled(true)
      expect(queue.keepInTray()).toBe(true)

      const channelId = 'facebook:1'
      queue.saveChannels([{ id: channelId, name: 'Page', platform: 'facebook' }])
      queue.add(
        'batch',
        [{ channelIds: [channelId], videoPath: 'x.mp4', caption: 'x', comment: 'yes' }],
        new Date('2026-12-11T00:00:00Z')
      )
      queue.setSchedulerEnabled(true)
      const notify = vi.fn()
      const scheduler = new Scheduler(
        queue,
        () => ({
          publish: async () => 'reel',
          comment: async () => {
            throw new Error('Request failed')
          }
        }),
        notify
      )
      await scheduler.tick(new Date('2026-12-11T02:00:00Z'))
      await scheduler.tick(new Date('2026-12-11T02:00:10Z'))
      expect(notify.mock.calls.map(([event]) => event)).toEqual([
        { kind: 'comment_failed', itemId: 1 }
      ])
    } finally {
      queue.close()
    }
  }
)

it('registers only the packaged Windows executable and requests a background launch', () => {
  const path = 'C:/Program Files/Reels/app.exe'
  expect(loginLaunchOptions('win32', false, path)).toBeNull()
  expect(loginLaunchOptions('linux', true, path)).toBeNull()
  expect(loginLaunchOptions('win32', true, path)).toEqual({ path, args: ['--reel-login-launch'] })
  expect(shouldOpenWorkspace(['--reel-login-launch'], true)).toBe(false)
  expect(shouldOpenWorkspace(['--reel-login-launch'], false)).toBe(true)
  expect(shouldOpenWorkspace([], true)).toBe(true)
})

it.skipIf(Number(process.versions.node.split('.')[0]) < 22)(
  'emits a reschedule summary once and de-duplicates missing connection alerts',
  async () => {
    const { ImportQueue } = await import('../../../src/main/import/importQueue')
    const { Scheduler } = await import('../../../src/main/scheduler/scheduler')
    const queue = new ImportQueue(':memory:')
    try {
      const channelId = 'facebook:1'
      queue.saveChannels([{ id: channelId, name: 'Page', platform: 'facebook' }])
      queue.add(
        'batch',
        [{ channelIds: [channelId], videoPath: 'x.mp4', caption: 'x', comment: '' }],
        new Date('2026-12-11T00:00:00Z')
      )
      queue.setSchedulerEnabled(true)
      const notify = vi.fn()
      const scheduler = new Scheduler(queue, () => null, notify)
      await scheduler.tick(new Date('2026-12-11T03:00:00Z'))
      await scheduler.tick(new Date('2026-12-11T05:00:00Z'))
      await scheduler.tick(new Date('2026-12-11T05:00:10Z'))
      expect(notify.mock.calls.map(([event]) => event)).toEqual([
        { kind: 'rescheduled', count: 1 },
        { kind: 'reconnect', channelId }
      ])
    } finally {
      queue.close()
    }
  }
)
