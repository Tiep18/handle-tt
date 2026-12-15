import { expect, it } from 'vitest'
import type { ImportQueue } from '../../../src/main/import/importQueue'

const now = new Date('2026-12-11T00:00:00.000Z')
const fb = 'facebook:1'
const ig = 'instagram:1'

async function fixture(): Promise<{
  queue: ImportQueue
  row: Parameters<ImportQueue['add']>[1][number]
}> {
  const { ImportQueue } = await import('../../../src/main/import/importQueue')
  const queue = new ImportQueue(':memory:')
  queue.saveChannels([
    { id: fb, name: 'Page', platform: 'facebook' },
    { id: ig, name: 'Instagram', platform: 'instagram' }
  ])
  const row = { channelIds: [fb, ig], videoPath: 'fixture.mp4', caption: 'Caption', comment: '' }
  queue.add('initial', [row, row], now)
  return { queue, row }
}

it('recalculates only the selected channel on configured weekdays and times', async () => {
  const { queue } = await fixture()
  try {
    queue.setChannelSchedule(fb, { weekdays: [1], times: ['08:30', '20:15'], paused: false }, now)
    const items = queue.list()
    expect(items.filter((i) => i.channelId === fb).map((i) => i.scheduledAt)).toEqual([
      '2026-12-14T01:30:00.000Z',
      '2026-12-14T13:15:00.000Z'
    ])
    expect(items.filter((i) => i.channelId === ig).map((i) => i.scheduledAt)).toEqual([
      '2026-12-11T02:00:00.000Z',
      '2026-12-11T05:00:00.000Z'
    ])
    expect(() =>
      queue.setChannelSchedule(fb, { weekdays: [], times: ['08:00'], paused: false }, now)
    ).toThrow()
  } finally {
    queue.close()
  }
})

it('pausing one channel prevents claiming work and leaves the other channel eligible', async () => {
  const { queue } = await fixture()
  try {
    queue.setChannelSchedule(fb, { ...queue.channelSchedule(fb), paused: true }, now)
    const id = queue.list().find((i) => i.channelId === fb)!.id
    const dueAt = new Date('2026-12-11T02:00:00Z')
    expect(queue.due(dueAt).map((i) => i.channelId)).toEqual([ig])
    expect(queue.claim(id, 'scheduled')).toBe(false)
    expect(queue.rescheduleMissed(new Date('2026-12-11T03:00:00Z'))).toBe(1)
    expect(queue.list().find((i) => i.id === id)?.scheduledAt).toBe('2026-12-11T02:00:00.000Z')
    queue.setChannelSchedule(
      fb,
      { ...queue.channelSchedule(fb), paused: false },
      new Date('2026-12-11T03:00:00Z')
    )
    expect(queue.list().find((i) => i.id === id)?.scheduledAt).toBe('2026-12-11T12:00:00.000Z')
  } finally {
    queue.close()
  }
})

it('moves a waiting item, rejects collisions, and frees a cancelled slot', async () => {
  const { queue, row } = await fixture()
  try {
    const [first, second] = queue.list().filter((i) => i.channelId === fb)
    expect(() => queue.moveScheduled(first.id, second.scheduledAt, now)).toThrow()
    queue.moveScheduled(first.id, '2026-12-11T09:30:00.000Z', now)
    queue.setChannelSchedule(fb, { weekdays: [5], times: ['09:00'], paused: false }, now)
    expect(queue.list().find((i) => i.id === first.id)).toMatchObject({
      locked: true,
      scheduledAt: '2026-12-11T09:30:00.000Z'
    })
    expect(queue.cancelScheduled(second.id)).toBe(true)
    queue.add('replacement', [{ ...row, channelIds: [fb] }], now)
    expect(
      queue
        .list()
        .filter((i) => i.channelId === fb && i.scheduledAt === '2026-12-11T02:00:00.000Z')
        .map((i) => i.state)
    ).toEqual(['cancelled', 'scheduled'])
    expect(queue.claim(first.id, 'scheduled')).toBe(true)
    expect(queue.cancelScheduled(first.id)).toBe(false)
  } finally {
    queue.close()
  }
})

it('skips excludedDates and pausedRanges in Vietnam UTC+07 and reflows waiting items', async () => {
  const { nextSlot, channelScheduleSchema } =
    await import('../../../src/main/import/channelSchedule')
  const { ImportQueue } = await import('../../../src/main/import/importQueue')

  const slot = nextSlot(now.getTime(), new Set(), {
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    times: ['09:00', '12:00', '19:00'],
    paused: false,
    excludedDates: ['2026-12-11'],
    pausedRanges: [{ startDate: '2026-12-12', endDate: '2026-12-13' }]
  })
  expect(slot).toBe('2026-12-14T02:00:00.000Z')

  // 2026-12-10T18:00:00.000Z is 2026-12-11 01:00 in Vietnam (UTC+07)
  const lateUtcSlot = nextSlot(Date.parse('2026-12-10T18:00:00.000Z'), new Set(), {
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    times: ['09:00'],
    paused: false,
    excludedDates: ['2026-12-10']
  })
  expect(lateUtcSlot).toBe('2026-12-11T02:00:00.000Z')

  // Updating excludedDates/pausedRanges via setChannelSchedule reflows unlocked scheduled items
  const queue = new ImportQueue(':memory:')
  try {
    queue.saveChannels([
      { id: fb, name: 'Page', platform: 'facebook' },
      { id: ig, name: 'Instagram', platform: 'instagram' }
    ])
    queue.add(
      'holiday-batch',
      [{ channelIds: [fb, ig], videoPath: 'clip.mp4', caption: 'Holiday', comment: '' }],
      now
    )

    const saved = queue.setChannelSchedule(
      fb,
      {
        weekdays: [0, 1, 2, 3, 4, 5, 6],
        times: ['09:00'],
        paused: false,
        excludedDates: ['2026-12-11'],
        pausedRanges: [{ startDate: '2026-12-12', endDate: '2026-12-13' }]
      },
      now
    )
    expect(saved.excludedDates).toEqual(['2026-12-11'])
    expect(saved.pausedRanges).toEqual([{ startDate: '2026-12-12', endDate: '2026-12-13' }])
    expect(queue.list().find((i) => i.channelId === fb)?.scheduledAt).toBe(
      '2026-12-14T02:00:00.000Z'
    )
    expect(queue.list().find((i) => i.channelId === ig)?.scheduledAt).toBe(
      '2026-12-11T02:00:00.000Z'
    )

    expect(() =>
      channelScheduleSchema.parse({
        weekdays: [1],
        times: ['09:00'],
        paused: false,
        excludedDates: ['2026-02-31']
      })
    ).toThrow()
  } finally {
    queue.close()
  }
})

it('rejects impossible calendar dates, inverted pause ranges, and schedules blocked beyond 730 days', async () => {
  const { channelScheduleSchema, nextSlot } =
    await import('../../../src/main/import/channelSchedule')
  const { ImportQueue } = await import('../../../src/main/import/importQueue')

  expect(() =>
    channelScheduleSchema.parse({
      weekdays: [1],
      times: ['09:00'],
      paused: false,
      excludedDates: ['2026-02-31']
    })
  ).toThrow()

  expect(() =>
    channelScheduleSchema.parse({
      weekdays: [1],
      times: ['09:00'],
      paused: false,
      pausedRanges: [{ startDate: '2026-12-20', endDate: '2026-12-10' }]
    })
  ).toThrow()

  const validLeap = channelScheduleSchema.parse({
    weekdays: [4],
    times: ['09:00'],
    paused: false,
    excludedDates: ['2024-02-29']
  })
  expect(validLeap.excludedDates).toEqual(['2024-02-29'])

  expect(() =>
    nextSlot(now.getTime(), new Set(), {
      weekdays: [0, 1, 2, 3, 4, 5, 6],
      times: ['09:00'],
      paused: false,
      pausedRanges: [{ startDate: '2026-12-11', endDate: '2029-02-20' }]
    })
  ).toThrow(
    'Không tìm được khung giờ trống trong 730 ngày tới. Kiểm tra ngày chạy, ngày nghỉ hoặc khoảng tạm dừng.'
  )

  const queue = new ImportQueue(':memory:')
  try {
    queue.saveChannels([{ id: fb, name: 'Page', platform: 'facebook' }])
    queue.add(
      'blocked-batch',
      [{ channelIds: [fb], videoPath: 'clip.mp4', caption: 'Blocked', comment: '' }],
      now
    )
    expect(() =>
      queue.setChannelSchedule(
        fb,
        {
          weekdays: [0, 1, 2, 3, 4, 5, 6],
          times: ['09:00'],
          paused: false,
          excludedDates: ['2026-02-31']
        },
        now
      )
    ).toThrow()
    expect(() =>
      queue.setChannelSchedule(
        fb,
        {
          weekdays: [0, 1, 2, 3, 4, 5, 6],
          times: ['09:00'],
          paused: false,
          pausedRanges: [{ startDate: '2026-12-15', endDate: '2026-12-10' }]
        },
        now
      )
    ).toThrow()
    expect(() =>
      queue.setChannelSchedule(
        fb,
        {
          weekdays: [0, 1, 2, 3, 4, 5, 6],
          times: ['09:00'],
          paused: false,
          pausedRanges: [{ startDate: '2026-12-11', endDate: '2029-02-20' }]
        },
        now
      )
    ).toThrow(/730 ngày/)
    // Rolled back cleanly so previous schedule remains intact
    expect(queue.channelSchedule(fb).pausedRanges).toEqual([])
  } finally {
    queue.close()
  }
})
