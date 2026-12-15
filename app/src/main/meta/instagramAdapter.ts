import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import {
  MetaApiError,
  type GraphClient,
  type PublishedComment,
  type PublishedPost
} from './graphClient'

interface InstagramAdapterOptions {
  sleep?: (milliseconds: number) => Promise<void>
  pollIntervalMs?: number
  maxPollAttempts?: number
}

export class InstagramAdapter {
  readonly #client: GraphClient
  readonly #sleep: (milliseconds: number) => Promise<void>
  readonly #pollIntervalMs: number
  readonly #maxPollAttempts: number

  constructor(client: GraphClient, options: InstagramAdapterOptions = {}) {
    this.#client = client
    this.#sleep =
      options.sleep ??
      ((milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)))
    this.#pollIntervalMs = options.pollIntervalMs ?? 60_000
    this.#maxPollAttempts = options.maxPollAttempts ?? 5
  }

  async publishReel(input: {
    instagramAccountId: string
    videoPath: string
    caption: string
  }): Promise<PublishedPost> {
    const createBody = new URLSearchParams({
      media_type: 'REELS',
      upload_type: 'resumable',
      caption: input.caption,
      share_to_feed: 'false'
    })
    const container = await this.#client.requestJson<{ id: string }>(
      `/${input.instagramAccountId}/media`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: createBody
      }
    )
    const fileSize = String((await stat(input.videoPath)).size)
    const uploadUrl = `https://rupload.facebook.com/ig-api-upload/${this.#client.graphVersion}/${container.id}`

    await this.#client.requestJson<{ success: boolean }>(uploadUrl, {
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
    await this.#waitUntilReady(container.id)
    return this.#publishContainer(input.instagramAccountId, container.id)
  }

  async resumeReel(
    instagramAccountId: string,
    containerId: string
  ): Promise<{ status: string; remotePostId?: string }> {
    if (!/^\d+$/.test(containerId)) throw new Error('ID phiên Instagram không hợp lệ.')
    const result = await this.#containerStatus(containerId)
    const status = result.status_code ?? 'UNKNOWN'
    if (status !== 'FINISHED')
      return { status, ...(result.status ? { detail: result.status } : {}) }
    return { status, ...(await this.#publishContainer(instagramAccountId, containerId)) }
  }

  async #publishContainer(instagramAccountId: string, containerId: string): Promise<PublishedPost> {
    try {
      const published = await this.#client.requestJson<{ id: string }>(
        `/${instagramAccountId}/media_publish`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ creation_id: containerId })
        }
      )
      return { remotePostId: published.id }
    } catch (error) {
      if (error instanceof MetaApiError) throw error
      const detail = error instanceof Error ? error.message || error.name : String(error)
      throw new MetaApiError(
        `https://rupload.facebook.com/ig-api-upload/${this.#client.graphVersion}/${containerId}: ${detail}`,
        {
          endpoint: `/${instagramAccountId}/media_publish`,
          ambiguousPublish: true,
          cause: error
        }
      )
    }
  }

  async #containerStatus(containerId: string): Promise<{ status_code?: string; status?: string }> {
    return this.#client.requestJson(`/${containerId}`, { query: { fields: 'status_code,status' } })
  }

  async publishComment(remotePostId: string, message: string): Promise<PublishedComment> {
    const result = await this.#client.requestJson<{ id: string }>(`/${remotePostId}/comments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ message })
    })
    return { remoteCommentId: result.id }
  }

  async #waitUntilReady(containerId: string): Promise<void> {
    for (let attempt = 0; attempt < this.#maxPollAttempts; attempt += 1) {
      const result = await this.#containerStatus(containerId)
      if (result.status_code === 'FINISHED') return
      if (result.status_code === 'ERROR' || result.status_code === 'EXPIRED') {
        throw new Error(
          `Instagram Reel ${containerId}: ${result.status_code}${result.status ? ` (${result.status})` : ''}`
        )
      }
      await this.#sleep(this.#pollIntervalMs)
    }
    throw new Error('Instagram Reel processing timed out')
  }
}
