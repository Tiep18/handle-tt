import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import {
  isMetaAuthError,
  MetaApiError,
  type GraphClient,
  type PublishedComment,
  type PublishedPost
} from './graphClient'

interface FacebookAdapterOptions {
  sleep?: (milliseconds: number) => Promise<void>
  pollIntervalMs?: number
  maxPollAttempts?: number
}

export class FacebookAdapter {
  readonly #client: GraphClient
  readonly #sleep: (milliseconds: number) => Promise<void>
  readonly #pollIntervalMs: number
  readonly #maxPollAttempts: number

  constructor(client: GraphClient, options: FacebookAdapterOptions = {}) {
    this.#client = client
    this.#sleep =
      options.sleep ??
      ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)))
    this.#pollIntervalMs = options.pollIntervalMs ?? 5_000
    this.#maxPollAttempts = options.maxPollAttempts ?? 60
  }

  async publishReel(input: {
    pageId: string
    videoPath: string
    caption: string
  }): Promise<PublishedPost> {
    const session = await this.#client.requestJson<{ video_id: string; upload_url: string }>(
      `/${input.pageId}/video_reels`,
      { method: 'POST', query: { upload_phase: 'start' } }
    )
    const fileSize = String((await stat(input.videoPath)).size)

    await this.#client.requestJson<{ success: boolean }>(session.upload_url, {
      method: 'POST',
      authScheme: 'OAuth',
      headers: {
        offset: '0',
        file_size: fileSize,
        'Content-Length': fileSize,
        'X-Entity-Length': fileSize,
        'Content-Type': 'application/octet-stream'
      },
      body: createReadStream(input.videoPath) as unknown as BodyInit
    })
    const publishBody = new URLSearchParams({
      video_id: session.video_id,
      upload_phase: 'finish',
      video_state: 'PUBLISHED',
      description: input.caption
    })
    let published: { success: boolean; post_id?: string }
    try {
      published = await this.#client.requestJson<{ success: boolean; post_id?: string }>(
        `/${input.pageId}/video_reels`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: publishBody
        }
      )
    } catch (error) {
      if (error instanceof MetaApiError) throw error
      const detail = error instanceof Error ? error.message || error.name : String(error)
      throw new MetaApiError(`Facebook Reel ${session.video_id} finish request failed: ${detail}`, {
        endpoint: `/${input.pageId}/video_reels`,
        ambiguousPublish: true,
        cause: error
      })
    }
    if (!published.success)
      throw new Error(`Facebook rejected Reel publication: ${session.video_id}`)
    await this.#waitUntilPublished(session.video_id)

    return {
      remotePostId: published.post_id
        ? pagePostId(published.post_id, input.pageId)
        : `${input.pageId}_${session.video_id}`
    }
  }

  async publishComment(
    remotePostId: string,
    message: string,
    pageId?: string
  ): Promise<PublishedComment> {
    const target = pageId ? pagePostId(remotePostId, pageId) : remotePostId
    const result = await this.#client.requestJson<{ id: string }>(`/${target}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ message })
    })
    return { remoteCommentId: result.id }
  }

  async #waitUntilPublished(videoId: string): Promise<void> {
    for (let attempt = 0; attempt < this.#maxPollAttempts; attempt += 1) {
      let result: {
        status?: {
          video_status?: string
          publishing_phase?: { status?: string; publish_status?: string }
        }
      }
      try {
        result = await this.#client.requestJson<{
          status?: {
            video_status?: string
            publishing_phase?: { status?: string; publish_status?: string }
          }
        }>(`/${videoId}`, { query: { fields: 'status' } })
      } catch (error) {
        if (isMetaAuthError(error)) throw error
        if (error instanceof MetaApiError) {
          throw new MetaApiError(error.message, {
            statusCode: error.statusCode,
            graphCode: error.graphCode,
            graphSubcode: error.graphSubcode,
            errorType: error.errorType,
            isTransient: error.isTransient,
            retryAfterSec: error.retryAfterSec,
            endpoint: error.endpoint,
            ambiguousPublish: true,
            cause: error
          })
        }
        const detail = error instanceof Error ? error.message || error.name : String(error)
        throw new MetaApiError(`Facebook Reel ${videoId} status check failed: ${detail}`, {
          endpoint: `/${videoId}`,
          ambiguousPublish: true,
          cause: error
        })
      }
      const status = result.status?.video_status?.toLowerCase()
      const publishing = result.status?.publishing_phase
      if (publishing?.publish_status === 'published' || status === 'published') return
      if (
        status === 'error' ||
        status === 'expired' ||
        publishing?.status === 'error' ||
        publishing?.publish_status === 'error'
      ) {
        throw new MetaApiError(
          `Facebook Reel ${videoId} failed (video: ${status}, publishing: ${publishing?.status})`,
          { endpoint: `/${videoId}`, ambiguousPublish: true }
        )
      }
      await this.#sleep(this.#pollIntervalMs)
    }
    throw new MetaApiError(
      `Facebook Reel ${videoId} publication could not be confirmed before timeout`,
      { endpoint: `/${videoId}`, ambiguousPublish: true }
    )
  }
}

function pagePostId(postId: string, pageId: string): string {
  return /^\d+$/.test(postId) ? `${pageId}_${postId}` : postId
}
