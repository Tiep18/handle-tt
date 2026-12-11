import { expect, it, vi } from 'vitest'

const test = it.skipIf(Number(process.versions.node.split('.')[0]) < 22)

test('moves a missed slot to the next unoccupied slot on the same channel', async () => {
  const { ImportQueue } = await import('../../../src/main/import/importQueue')
  const queue = new ImportQueue(':memory:')
  try {
    const channel = { id: 'facebook:1', name: 'Page', platform: 'facebook' } as const
    queue.saveChannels([channel])
    const row = { channelIds: [channel.id], videoPath: 'clip.mp4', caption: 'Caption', comment: '' }
    queue.add('initial', [row, row], new Date('2026-12-11T00:00:00Z'))
    expect(queue.rescheduleMissed(new Date('2026-12-11T03:00:00Z'))).toBe(1)
    expect(queue.list().map((item) => item.scheduledAt)).toEqual([
      '2026-12-11T05:00:00.000Z',
      '2026-12-11T12:00:00.000Z'
    ])
  } finally {
    queue.close()
  }
})

test('retries only the comment after a published Reel has been recorded', async () => {
  const { ImportQueue } = await import('../../../src/main/import/importQueue')
  const { Scheduler } = await import('../../../src/main/scheduler/scheduler')
  const queue = new ImportQueue(':memory:')
  try {
    const channel = { id: 'facebook:1', name: 'Page', platform: 'facebook' } as const
    queue.saveChannels([channel])
    queue.add(
      'one',
      [{ channelIds: [channel.id], videoPath: 'clip.mp4', caption: 'Caption', comment: 'Link' }],
      new Date('2026-12-11T00:00:00Z')
    )
    queue.setSchedulerEnabled(true)
    const publish = vi.fn(async () => 'page_reel')
    const comment = vi
      .fn()
      .mockRejectedValueOnce(new Error('Meta rejected comment'))
      .mockResolvedValueOnce('comment-id')
    const scheduler = new Scheduler(queue, () => ({ publish, comment }))
    await scheduler.tick(new Date('2026-12-11T02:00:00Z'))
    const [item] = queue.list()
    expect(item).toMatchObject({ state: 'comment_failed', remotePostId: 'page_reel' })
    expect(queue.retryComment(item.id)).toBe(true)
    await scheduler.tick(new Date('2026-12-11T02:01:00Z'))
    expect(queue.list()[0]).toMatchObject({ state: 'completed', remoteCommentId: 'comment-id' })
    expect(publish).toHaveBeenCalledTimes(1)
    expect(comment).toHaveBeenNthCalledWith(2, 'page_reel', 'Link')
  } finally {
    queue.close()
  }
})

test('interruptions leave a publishing claim for review rather than reposting', async () => {
  const { ImportQueue } = await import('../../../src/main/import/importQueue')
  const queue = new ImportQueue(':memory:')
  try {
    queue.saveChannels([{ id: 'facebook:1', name: 'Page', platform: 'facebook' }])
    queue.add(
      'one',
      [{ channelIds: ['facebook:1'], videoPath: 'clip.mp4', caption: 'Caption', comment: '' }],
      new Date('2026-12-11T00:00:00Z')
    )
    const [item] = queue.list()
    expect(queue.claim(item.id, 'scheduled')).toBe(true)
    expect(queue.claim(item.id, 'scheduled')).toBe(false)
    queue.recoverInterrupted()
    expect(queue.list()[0].state).toBe('review')
    expect(queue.due(new Date('2026-12-11T02:00:00Z'))).toEqual([])
  } finally {
    queue.close()
  }
})
