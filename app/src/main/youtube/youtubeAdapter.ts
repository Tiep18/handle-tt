import { open, stat } from 'node:fs/promises'
import { resolveYoutubeMetadata, validateContentForPlatform } from '../../shared/contentFormat'
import type { YouTubePrivacyStatus } from '../../shared/importTypes'
import { YouTubeApiError, type YouTubeClient } from './youtubeClient'

export const YOUTUBE_UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024

const YOUTUBE_RESUMABLE_UPLOAD_URL =
  'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status'
const YOUTUBE_COMMENT_THREADS_URL =
  'https://www.googleapis.com/youtube/v3/commentThreads?part=snippet'
const DEFAULT_CATEGORY_ID = '22'

export interface PublishYouTubeShortInput {
  videoPath: string
  title: string
  description: string
  tags: string[]
  privacyStatus: YouTubePrivacyStatus
  madeForKids: boolean
  chunkSizeBytes?: number
}

function parseResumableRangeNextOffset(
  rangeHeader: string | null,
  currentOffset: number,
  chunkEndOffset: number,
  totalBytes: number,
  isFinalChunk: boolean,
  uploadUrl: string
): number {
  if (!rangeHeader) {
    if (isFinalChunk) {
      throw new YouTubeApiError(
        'YouTube trả về 308 Resume Incomplete ở chunk cuối cùng mà không có Range header.',
        {
          statusCode: 308,
          isTransient: true,
          ambiguousPublish: false,
          endpoint: uploadUrl
        }
      )
    }
    return currentOffset + (chunkEndOffset - currentOffset)
  }

  const match = rangeHeader.trim().match(/^bytes=0-(\d+)$/i)
  if (!match) {
    throw new YouTubeApiError(`YouTube trả về Range header không hợp lệ: ${rangeHeader}`, {
      statusCode: 308,
      isTransient: true,
      ambiguousPublish: false,
      endpoint: uploadUrl
    })
  }

  const nextOffset = Number(match[1]) + 1
  if (
    !Number.isSafeInteger(nextOffset) ||
    nextOffset <= currentOffset ||
    nextOffset > chunkEndOffset ||
    nextOffset >= totalBytes
  ) {
    throw new YouTubeApiError(
      'Quá trình tải lên chunk YouTube không tiến triển (Range offset không hợp lệ).',
      {
        statusCode: 308,
        isTransient: true,
        ambiguousPublish: false,
        endpoint: uploadUrl
      }
    )
  }

  return nextOffset
}

export class YouTubeAdapter {
  readonly #client: YouTubeClient

  constructor(client: YouTubeClient) {
    this.#client = client
  }

  /** Uploads a local MP4 as a YouTube Short via 8 MiB resumable chunks and returns the video ID. */
  async publishShort(input: PublishYouTubeShortInput): Promise<{ remotePostId: string }> {
    const chunkSizeBytes = input.chunkSizeBytes ?? YOUTUBE_UPLOAD_CHUNK_BYTES
    if (!Number.isInteger(chunkSizeBytes) || chunkSizeBytes <= 0) {
      throw new Error('Kích thước chunk upload YouTube không hợp lệ.')
    }

    const fileStat = await stat(input.videoPath).catch(() => null)
    if (!fileStat?.isFile()) {
      throw new Error('Không tìm thấy file video ở đường dẫn đã lưu.')
    }
    const fileSize = fileStat.size
    if (fileSize <= 0) {
      throw new Error('File video rỗng (0 byte), không thể tải lên YouTube.')
    }

    const metadata = resolveYoutubeMetadata({
      title: input.title,
      description: input.description,
      tags: input.tags,
      privacyStatus: input.privacyStatus,
      madeForKids: input.madeForKids
    })
    const validation = validateContentForPlatform(
      {
        title: metadata.title,
        description: metadata.description,
        tags: metadata.tags
      },
      'youtube'
    )
    if (validation.error) {
      throw new Error(validation.error)
    }

    const snippet: {
      title: string
      description: string
      categoryId: string
      tags?: string[]
    } = {
      title: metadata.title,
      description: metadata.description,
      categoryId: DEFAULT_CATEGORY_ID
    }
    if (metadata.tags.length > 0) {
      snippet.tags = metadata.tags
    }

    const initResponse = await this.#client.requestRaw(
      YOUTUBE_RESUMABLE_UPLOAD_URL,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=UTF-8',
          'X-Upload-Content-Length': String(fileSize),
          'X-Upload-Content-Type': 'video/mp4'
        },
        body: JSON.stringify({
          snippet,
          status: {
            privacyStatus: metadata.privacyStatus,
            selfDeclaredMadeForKids: metadata.madeForKids
          }
        })
      },
      { acceptedStatuses: [200, 201], attachAuth: true }
    )
    await initResponse.body?.cancel().catch(() => undefined)

    const uploadUrl = initResponse.headers.get('location')?.trim() ?? ''
    if (!uploadUrl) {
      throw new YouTubeApiError('YouTube không trả về Location URL cho phiên tải lên resumable.', {
        statusCode: initResponse.status,
        isTransient: true,
        ambiguousPublish: false,
        endpoint: YOUTUBE_RESUMABLE_UPLOAD_URL
      })
    }

    const handle = await open(input.videoPath, 'r')
    try {
      let offset = 0
      let iterations = 0
      // offset strictly increases by >= 1 byte per 308 response, so fileSize + 1 is unreachable for valid progress.
      const maxIterations = fileSize + 1

      while (offset < fileSize) {
        iterations += 1
        if (iterations > maxIterations) {
          throw new YouTubeApiError(
            'Quá trình tải lên YouTube không tiến triển sau nhiều lần gửi chunk.',
            {
              isTransient: true,
              ambiguousPublish: false,
              endpoint: uploadUrl
            }
          )
        }

        const chunkLength = Math.min(chunkSizeBytes, fileSize - offset)
        const buffer = Buffer.allocUnsafe(chunkLength)
        let bytesReadTotal = 0
        while (bytesReadTotal < chunkLength) {
          const { bytesRead } = await handle.read(
            buffer,
            bytesReadTotal,
            chunkLength - bytesReadTotal,
            offset + bytesReadTotal
          )
          if (bytesRead === 0) {
            throw new Error('Kích thước file video thay đổi trong lúc đang tải lên YouTube.')
          }
          bytesReadTotal += bytesRead
        }

        const start = offset
        const end = offset + chunkLength - 1
        const isFinalChunk = end + 1 === fileSize

        const chunkResponse = await this.#client.requestRaw(
          uploadUrl,
          {
            method: 'PUT',
            headers: {
              'Content-Length': String(chunkLength),
              'Content-Range': `bytes ${start}-${end}/${fileSize}`,
              'Content-Type': 'video/mp4'
            },
            body: buffer
          },
          {
            acceptedStatuses: [200, 201, 308],
            ambiguousOnTransportFailure: isFinalChunk,
            attachAuth: false
          }
        )

        if (chunkResponse.status === 308) {
          const rangeHeader = chunkResponse.headers.get('range')
          await chunkResponse.body?.cancel().catch(() => undefined)
          offset = parseResumableRangeNextOffset(
            rangeHeader,
            offset,
            offset + chunkLength,
            fileSize,
            isFinalChunk,
            uploadUrl
          )
          continue
        }

        let payload: { id?: unknown } | null = null
        try {
          payload = (await chunkResponse.json()) as { id?: unknown } | null
        } catch (error) {
          const detail = error instanceof Error ? error.message || error.name : String(error)
          throw new YouTubeApiError(`Không thể đọc phản hồi hoàn tất upload YouTube: ${detail}`, {
            statusCode: chunkResponse.status,
            isTransient: false,
            ambiguousPublish: isFinalChunk,
            endpoint: uploadUrl,
            cause: error
          })
        }

        const remotePostId = typeof payload?.id === 'string' ? payload.id.trim() : ''
        if (!remotePostId) {
          throw new YouTubeApiError('YouTube hoàn tất upload nhưng không trả về video ID.', {
            statusCode: chunkResponse.status,
            isTransient: false,
            ambiguousPublish: isFinalChunk,
            endpoint: uploadUrl
          })
        }

        return { remotePostId }
      }

      throw new YouTubeApiError('Upload YouTube kết thúc nhưng chưa nhận được video ID.', {
        isTransient: true,
        ambiguousPublish: false,
        endpoint: uploadUrl
      })
    } finally {
      await handle.close()
    }
  }

  /** Posts a top-level comment on a published YouTube video and surfaces commentsDisabled clearly. */
  async publishComment(videoId: string, text: string): Promise<{ remoteCommentId: string }> {
    const normalizedVideoId = videoId.trim()
    if (!normalizedVideoId) {
      throw new Error('Thiếu ID video YouTube để đăng bình luận.')
    }
    if (!text.trim()) {
      throw new Error('Nội dung bình luận YouTube không được để trống.')
    }

    try {
      const payload = await this.#client.requestJson<{ id?: unknown }>(
        YOUTUBE_COMMENT_THREADS_URL,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json; charset=UTF-8' },
          body: JSON.stringify({
            snippet: {
              videoId: normalizedVideoId,
              topLevelComment: {
                snippet: {
                  textOriginal: text
                }
              }
            }
          })
        }
      )

      const remoteCommentId = typeof payload?.id === 'string' ? payload.id.trim() : ''
      if (!remoteCommentId) {
        throw new YouTubeApiError('YouTube không trả về ID bình luận sau khi đăng.', {
          isTransient: false,
          ambiguousPublish: false,
          endpoint: YOUTUBE_COMMENT_THREADS_URL
        })
      }

      return { remoteCommentId }
    } catch (error) {
      if (error instanceof YouTubeApiError && error.reason === 'commentsDisabled') {
        throw new YouTubeApiError('Video đang tắt bình luận trên YouTube.', {
          statusCode: error.statusCode,
          reason: error.reason,
          isAuthError: false,
          isQuotaError: false,
          isTransient: false,
          retryAfterSec: error.retryAfterSec,
          ambiguousPublish: false,
          endpoint: error.endpoint,
          cause: error
        })
      }
      throw error
    }
  }
}
