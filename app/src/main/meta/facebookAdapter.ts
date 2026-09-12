import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import type { GraphClient, PublishedComment, PublishedPost } from './graphClient'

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
    const file = await stat(input.videoPath)

    await this.#client.requestJson<{ success: boolean }>(session.upload_url, {
      method: 'POST',
      authScheme: 'OAuth',
      headers: {
        offset: '0',
        file_size: String(file.size),
        'Content-Type': 'application/octet-stream'
      },
      body: createReadStream(input.videoPath) as unknown as BodyInit
    })
    await this.#waitUntilReady(session.video_id)

    const publishBody = new URLSearchParams({
      video_id: session.video_id,
      upload_phase: 'finish',
      video_state: 'PUBLISHED',
      description: input.caption
    })
    await this.#client.requestJson<{ success: boolean }>(`/${input.pageId}/video_reels`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: publishBody
    })

    return { remotePostId: session.video_id }
  }

  async publishComment(remotePostId: string, message: string): Promise<PublishedComment> {
    const result = await this.#client.requestJson<{ id: string }>(`/${remotePostId}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ message })
    })
    return { remoteCommentId: result.id }
  }

  async #waitUntilReady(videoId: string): Promise<void> {
    for (let attempt = 0; attempt < this.#maxPollAttempts; attempt += 1) {
      const result = await this.#client.requestJson<{ status?: { video_status?: string } }>(
        `/${videoId}`,
        { query: { fields: 'status' } }
      )
      const status = result.status?.video_status?.toLowerCase()
      if (status === 'ready' || status === 'published') return
      if (status === 'error' || status === 'expired') {
        throw new Error(`Facebook Reel processing failed with status ${status}`)
      }
      await this.#sleep(this.#pollIntervalMs)
    }
    throw new Error('Facebook Reel processing timed out')
  }
}
