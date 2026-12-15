import { instagramUploadContainer } from '../../shared/importTypes'
import type { ImportQueue } from '../import/importQueue'
import { metaPublisher } from './metaPublisher'

export async function resumeInstagram(queue: ImportQueue, id: number): Promise<string> {
  const candidate = queue.list().find((item) => item.id === id)
  const publisher = candidate && metaPublisher(queue, candidate.channelId)
  if (!publisher?.resume) throw new Error('Kết nối lại kênh Instagram trước khi kiểm tra phiên.')
  const item = queue.claimInstagramRecovery(id)
  const containerId = instagramUploadContainer(item.error)!
  let result: Awaited<ReturnType<typeof publisher.resume>>
  try {
    result = await publisher.resume(containerId)
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'Lỗi API Meta.'
    queue.fail(id, 'publishing', `Phiên Instagram ${containerId}: ${detail}`.slice(0, 600))
    throw error
  }
  if (result.status !== 'FINISHED' || !result.remotePostId) {
    const detail = `Phiên ${containerId}: ${result.status}${result.detail ? ` — ${result.detail}` : ''}`
    queue.fail(
      id,
      'publishing',
      result.status === 'IN_PROGRESS' || result.status === 'UNKNOWN'
        ? `${item.error?.split('\n', 1)[0]}\n${detail}`.slice(0, 600)
        : detail
    )
    return detail
  }
  queue.recordReel(id, result.remotePostId, Boolean(item.comment))
  return `Đã xuất bản Reel Instagram ${result.remotePostId} từ phiên cũ.`
}
