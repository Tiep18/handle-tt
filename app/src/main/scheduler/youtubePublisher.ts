import { safeStorage } from 'electron'
import { z } from 'zod'
import { resolveYoutubeMetadata } from '../../shared/contentFormat'
import type { ImportQueue } from '../import/importQueue'
import { YouTubeAdapter } from '../youtube/youtubeAdapter'
import { YouTubeClient } from '../youtube/youtubeClient'
import { assertVideoFile, canStoreCredentials } from './metaPublisher'
import type { Publisher } from './scheduler'

const youtubeCredentialsSchema = z.object({
  provider: z.literal('youtube'),
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  accessToken: z.string().min(1),
  refreshToken: z.string().min(1),
  expiresAt: z.string().min(1)
})

/** Creates a YouTube Shorts publisher with encrypted OAuth credential persistence on refresh. */
export function youtubePublisher(queue: ImportQueue, channelId: string): Publisher | null {
  const channel = queue.channels().find((item) => item.id === channelId)
  if (!channel || !channel.enabled || channel.platform !== 'youtube') return null
  if (!channelId.startsWith('youtube:')) return null
  if (channel.connectionId) {
    const connection = queue.listConnections().find((item) => item.id === channel.connectionId)
    if (!connection || connection.status !== 'active') return null
  }
  const encrypted = queue.credentials(channelId)
  if (!encrypted || !canStoreCredentials()) return null

  let account: z.infer<typeof youtubeCredentialsSchema>
  try {
    account = youtubeCredentialsSchema.parse(JSON.parse(safeStorage.decryptString(encrypted)))
  } catch {
    return null
  }

  const client = new YouTubeClient({
    tokens: {
      clientId: account.clientId,
      clientSecret: account.clientSecret,
      accessToken: account.accessToken,
      refreshToken: account.refreshToken,
      expiresAt: account.expiresAt
    },
    onTokenRefreshed: (next) => {
      if (!canStoreCredentials()) {
        throw new Error('Hệ điều hành chưa có kho lưu token an toàn.')
      }
      const encryptedNext = safeStorage.encryptString(
        JSON.stringify(
          youtubeCredentialsSchema.parse({
            provider: 'youtube',
            clientId: next.clientId,
            clientSecret: next.clientSecret,
            accessToken: next.accessToken,
            refreshToken: next.refreshToken,
            expiresAt: next.expiresAt
          })
        )
      )
      queue.saveCredentials(channelId, encryptedNext)
    }
  })

  const adapter = new YouTubeAdapter(client)
  return {
    async publish(item) {
      await assertVideoFile(item.videoPath)
      const rawTitle = (item.title ?? '').trim()
      const rawDescription = item.description ?? item.caption
      const metadata = resolveYoutubeMetadata({
        title: rawTitle,
        description: rawDescription,
        tags: item.tags ?? [],
        legacyFormat: !rawTitle && Boolean(rawDescription),
        privacyStatus: channel.youtubePrivacy,
        madeForKids: channel.youtubeMadeForKids
      })
      return (
        await adapter.publishShort({
          videoPath: item.videoPath,
          title: metadata.title,
          description: metadata.description,
          tags: metadata.tags,
          privacyStatus: metadata.privacyStatus,
          madeForKids: metadata.madeForKids
        })
      ).remotePostId
    },
    async comment(postId, message) {
      return (await adapter.publishComment(postId, message)).remoteCommentId
    }
  }
}
