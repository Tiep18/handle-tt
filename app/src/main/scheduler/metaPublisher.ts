import { stat } from 'node:fs/promises'
import { safeStorage } from 'electron'
import { z } from 'zod'
import { composeMetaCaption } from '../../shared/contentFormat'
import type { QueueItem } from '../../shared/importTypes'
import { FacebookAdapter } from '../meta/facebookAdapter'
import { GraphClient } from '../meta/graphClient'
import { InstagramAdapter } from '../meta/instagramAdapter'
import type { ImportQueue } from '../import/importQueue'
import type { Publisher } from './scheduler'

const credentials = z.object({
  graphVersion: z.string().regex(/^v\d+\.\d+$/),
  pageToken: z.string().min(1),
  userToken: z.string().min(1)
})

export function canStoreCredentials(): boolean {
  return (
    safeStorage.isEncryptionAvailable() &&
    !(process.platform === 'linux' && safeStorage.getSelectedStorageBackend() === 'basic_text')
  )
}

export function encryptCredentials(value: z.infer<typeof credentials>): Buffer {
  if (!canStoreCredentials()) throw new Error('Hệ điều hành chưa có kho lưu token an toàn.')
  return safeStorage.encryptString(JSON.stringify(credentials.parse(value)))
}

export function metaPublisher(
  queue: ImportQueue,
  channelId: string
):
  | (Publisher & {
      resume?(
        containerId: string
      ): Promise<{ status: string; detail?: string; remotePostId?: string }>
    })
  | null {
  const channel = queue.channels().find((item) => item.id === channelId)
  if (!channel || !channel.enabled) return null
  if (channel.connectionId) {
    const connection = queue.listConnections().find((item) => item.id === channel.connectionId)
    if (!connection || connection.status !== 'active') return null
  }
  const encrypted = queue.credentials(channelId)
  if (!encrypted || !canStoreCredentials()) return null
  let account: z.infer<typeof credentials>
  try {
    account = credentials.parse(JSON.parse(safeStorage.decryptString(encrypted)))
  } catch {
    return null
  }
  const targetId = channelId.split(':')[1]
  if (!/^\d+$/.test(targetId ?? '')) return null
  const client = new GraphClient({
    graphVersion: account.graphVersion,
    accessToken: account.pageToken,
    timeoutMs: 120_000
  })
  if (channelId.startsWith('facebook:')) {
    const facebook = new FacebookAdapter(client)
    return {
      async publish(item) {
        await assertVideoFile(item.videoPath)
        return (
          await facebook.publishReel({
            ...item,
            caption: resolveMetaCaption(item),
            pageId: targetId
          })
        ).remotePostId
      },
      async comment(postId, message) {
        return (await facebook.publishComment(postId, message, targetId)).remoteCommentId
      }
    }
  }
  if (!channelId.startsWith('instagram:')) return null
  const instagram = new InstagramAdapter(client, { pollIntervalMs: 10_000, maxPollAttempts: 30 })
  const comments = new InstagramAdapter(
    new GraphClient({
      graphVersion: account.graphVersion,
      accessToken: account.userToken
    })
  )
  return {
    resume: (containerId) => instagram.resumeReel(targetId, containerId),
    async publish(item) {
      await assertVideoFile(item.videoPath)
      return (
        await instagram.publishReel({
          ...item,
          caption: resolveMetaCaption(item),
          instagramAccountId: targetId
        })
      ).remotePostId
    },
    async comment(postId, message) {
      return (await comments.publishComment(postId, message)).remoteCommentId
    }
  }
}

function resolveMetaCaption(
  item: Pick<QueueItem, 'title' | 'description' | 'tags' | 'caption'>
): string {
  return (
    composeMetaCaption({ title: item.title, description: item.description, tags: item.tags }) ||
    item.caption
  )
}

/** Verifies that the queued video file exists on disk before initiating an upload. */
export async function assertVideoFile(path: string): Promise<void> {
  if (!(await stat(path).catch(() => null))?.isFile()) {
    throw new Error('Không tìm thấy file video ở đường dẫn đã lưu.')
  }
}
