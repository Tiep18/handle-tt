import { expect, it } from 'vitest'
import type { ImportQueue } from '../../../src/main/import/importQueue'

const test = it.skipIf(Number(process.versions.node.split('.')[0]) < 22)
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

test('recalculates only the selected channel on configured weekdays and times', async () => {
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

test('pausing one channel prevents claiming work and leaves the other channel eligible', async () => {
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

test('moves a waiting item, rejects collisions, and frees a cancelled slot', async () => {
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
