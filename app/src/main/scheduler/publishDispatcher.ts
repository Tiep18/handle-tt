import type { ImportQueue } from '../import/importQueue'
import { metaPublisher } from './metaPublisher'
import { youtubePublisher } from './youtubePublisher'

/** Routes publishing and comment operations for a channel ID to its platform publisher. */
export function publishDispatcher(
  queue: ImportQueue,
  channelId: string
): ReturnType<typeof metaPublisher> | ReturnType<typeof youtubePublisher> {
  if (channelId.startsWith('youtube:')) {
    return youtubePublisher(queue, channelId)
  }
  return metaPublisher(queue, channelId)
}
