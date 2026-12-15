import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { FacebookAdapter } from '../../../src/main/meta/facebookAdapter'
import { GraphClient, MetaApiError } from '../../../src/main/meta/graphClient'
import { classifyPublishError } from '../../../src/main/scheduler/errorClassifier'

it('uses a Page-scoped comment target for an already published numeric Reel ID', async () => {
  const calls: string[] = []
  const adapter = new FacebookAdapter(
    new GraphClient({
      graphVersion: 'v26.0',
      accessToken: 'token',
      fetchImpl: async (url) => {
        calls.push(new URL(String(url)).pathname)
        return Response.json({ id: 'comment-id' })
      }
    })
  )
  await adapter.publishComment('678', 'Comment', '123')
  await adapter.publishComment('123_678', 'Comment', '123')
  expect(calls).toEqual(['/v26.0/123_678/comments', '/v26.0/123_678/comments'])
})

it('uploads and publishes a local Facebook Reel before creating its comment', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'facebook-reel-'))
  const videoPath = join(directory, 'video.mp4')
  await writeFile(videoPath, Buffer.from('video-bytes'))
  const calls: Array<{ url: string; method: string; headers: Headers }> = []
  const responses = [
    { video_id: 'video-1', upload_url: 'https://rupload.facebook.com/video-upload/v26.0/video-1' },
    { success: true },
    { success: true },
    { status: { video_status: 'ready', publishing_phase: { publish_status: 'published' } } },
    { id: 'comment-1' }
  ]
  const fetchImpl: typeof fetch = async (input, init) => {
    calls.push({
      url: input.toString(),
      method: init?.method ?? 'GET',
      headers: new Headers(init?.headers)
    })
    if (input.toString().startsWith('https://rupload.facebook.com/') && init?.body) {
      for await (const _chunk of init.body as unknown as AsyncIterable<Uint8Array>) {
        // Consume the upload stream like fetch does so Windows releases the test file handle.
        void _chunk
      }
    }
    return Response.json(responses.shift())
  }
  const adapter = new FacebookAdapter(
    new GraphClient({ graphVersion: 'v26.0', accessToken: 'page-token', fetchImpl }),
    { sleep: async () => undefined }
  )

  try {
    const post = await adapter.publishReel({ pageId: 'page-1', videoPath, caption: 'Caption' })
    const comment = await adapter.publishComment(post.remotePostId, 'Affiliate link')

    expect(post).toEqual({ remotePostId: 'page-1_video-1' })
    expect(comment).toEqual({ remoteCommentId: 'comment-1' })
    expect(calls.map(({ url }) => url)).toEqual([
      'https://graph.facebook.com/v26.0/page-1/video_reels?upload_phase=start',
      'https://rupload.facebook.com/video-upload/v26.0/video-1',
      'https://graph.facebook.com/v26.0/page-1/video_reels',
      'https://graph.facebook.com/v26.0/video-1?fields=status',
      'https://graph.facebook.com/v26.0/page-1_video-1/comments'
    ])
    expect(calls[1].headers.get('offset')).toBe('0')
    expect(calls[1].headers.get('file_size')).toBe('11')
    expect(calls[1].headers.get('content-length')).toBe('11')
    expect(calls[1].headers.get('x-entity-length')).toBe('11')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('marks transport errors during Facebook finish phase as ambiguousPublish = true', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'facebook-reel-ambiguous-'))
  const videoPath = join(directory, 'video.mp4')
  await writeFile(videoPath, Buffer.from('video-bytes'))
  let step = 0
  const fetchImpl: typeof fetch = async (input, init) => {
    step += 1
    if (input.toString().startsWith('https://rupload.facebook.com/') && init?.body) {
      for await (const _chunk of init.body as unknown as AsyncIterable<Uint8Array>) {
        void _chunk
      }
    }
    if (step === 1) {
      return Response.json({
        video_id: 'video-1',
        upload_url: 'https://rupload.facebook.com/video-upload/v26.0/video-1'
      })
    }
    if (step === 2) {
      return Response.json({ success: true })
    }
    throw new TypeError('fetch failed')
  }
  const adapter = new FacebookAdapter(
    new GraphClient({ graphVersion: 'v26.0', accessToken: 'page-token', fetchImpl }),
    { sleep: async () => undefined }
  )

  try {
    let caught: unknown
    try {
      await adapter.publishReel({ pageId: 'page-1', videoPath, caption: 'Caption' })
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(MetaApiError)
    const metaError = caught as MetaApiError
    expect(metaError.ambiguousPublish).toBe(true)
    expect(metaError.endpoint).toBe('/page-1/video_reels')
    expect(metaError.cause).toBeInstanceOf(TypeError)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('keeps ambiguousPublish = false when Facebook finish phase returns HTTP 400', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'facebook-reel-http400-'))
  const videoPath = join(directory, 'video.mp4')
  await writeFile(videoPath, Buffer.from('video-bytes'))
  let step = 0
  const fetchImpl: typeof fetch = async (input, init) => {
    step += 1
    if (input.toString().startsWith('https://rupload.facebook.com/') && init?.body) {
      for await (const _chunk of init.body as unknown as AsyncIterable<Uint8Array>) {
        void _chunk
      }
    }
    if (step === 1) {
      return Response.json({
        video_id: 'video-1',
        upload_url: 'https://rupload.facebook.com/video-upload/v26.0/video-1'
      })
    }
    if (step === 2) {
      return Response.json({ success: true })
    }
    return Response.json(
      { error: { message: 'Invalid video spec', type: 'OAuthException', code: 100 } },
      { status: 400 }
    )
  }
  const adapter = new FacebookAdapter(
    new GraphClient({ graphVersion: 'v26.0', accessToken: 'page-token', fetchImpl }),
    { sleep: async () => undefined }
  )

  try {
    let caught: unknown
    try {
      await adapter.publishReel({ pageId: 'page-1', videoPath, caption: 'Caption' })
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(MetaApiError)
    const metaError = caught as MetaApiError
    expect(metaError.ambiguousPublish).toBe(false)
    expect(metaError.statusCode).toBe(400)
    expect(metaError.graphCode).toBe(100)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('marks post-finish status polling TypeError, HTTP 503, and timeout as ambiguousPublish = true while preserving 401/190 auth_expired', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'facebook-reel-poll-'))
  const videoPath = join(directory, 'video.mp4')
  await writeFile(videoPath, Buffer.from('video-bytes'))

  async function runWithPollResponse(
    respondPoll: (attempt: number) => Promise<Response>
  ): Promise<unknown> {
    let step = 0
    const fetchImpl: typeof fetch = async (input, init) => {
      step += 1
      if (input.toString().startsWith('https://rupload.facebook.com/') && init?.body) {
        for await (const _chunk of init.body as unknown as AsyncIterable<Uint8Array>) {
          void _chunk
        }
      }
      if (step === 1) {
        return Response.json({
          video_id: 'video-1',
          upload_url: 'https://rupload.facebook.com/video-upload/v26.0/video-1'
        })
      }
      if (step === 2) {
        return Response.json({ success: true })
      }
      if (step === 3) {
        return Response.json({ success: true })
      }
      return respondPoll(step - 3)
    }

    const adapter = new FacebookAdapter(
      new GraphClient({ graphVersion: 'v26.0', accessToken: 'page-token', fetchImpl }),
      { sleep: async () => undefined, maxPollAttempts: 2 }
    )
    try {
      await adapter.publishReel({ pageId: 'page-1', videoPath, caption: 'Caption' })
      return null
    } catch (error) {
      return error
    }
  }

  try {
    const typeError = await runWithPollResponse(async () => {
      throw new TypeError('fetch failed')
    })
    expect(typeError).toBeInstanceOf(MetaApiError)
    expect((typeError as MetaApiError).ambiguousPublish).toBe(true)
    expect(classifyPublishError(typeError, 'publish').kind).toBe('ambiguous_publish')

    const http503 = await runWithPollResponse(async () =>
      Response.json({ error: { message: 'Service unavailable' } }, { status: 503 })
    )
    expect(http503).toBeInstanceOf(MetaApiError)
    expect((http503 as MetaApiError).ambiguousPublish).toBe(true)
    expect((http503 as MetaApiError).statusCode).toBe(503)
    expect(classifyPublishError(http503, 'publish').kind).toBe('ambiguous_publish')

    const http429 = await runWithPollResponse(async () =>
      Response.json({ error: { message: 'Rate limited', code: 4 } }, { status: 429 })
    )
    expect(http429).toBeInstanceOf(MetaApiError)
    expect((http429 as MetaApiError).ambiguousPublish).toBe(true)
    expect(classifyPublishError(http429, 'publish').kind).toBe('ambiguous_publish')

    const statusError = await runWithPollResponse(async () =>
      Response.json({ status: { video_status: 'error' } })
    )
    expect(statusError).toBeInstanceOf(MetaApiError)
    expect((statusError as MetaApiError).ambiguousPublish).toBe(true)
    expect(classifyPublishError(statusError, 'publish').kind).toBe('ambiguous_publish')

    const pollTimeout = await runWithPollResponse(async () =>
      Response.json({ status: { video_status: 'processing' } })
    )
    expect(pollTimeout).toBeInstanceOf(MetaApiError)
    expect((pollTimeout as MetaApiError).ambiguousPublish).toBe(true)
    expect(classifyPublishError(pollTimeout, 'publish').kind).toBe('ambiguous_publish')

    const auth401 = await runWithPollResponse(async () =>
      Response.json(
        { error: { message: 'Error validating access token', type: 'OAuthException', code: 190 } },
        { status: 401 }
      )
    )
    expect(auth401).toBeInstanceOf(MetaApiError)
    expect((auth401 as MetaApiError).ambiguousPublish).toBe(false)
    expect((auth401 as MetaApiError).statusCode).toBe(401)
    expect((auth401 as MetaApiError).graphCode).toBe(190)
    expect(classifyPublishError(auth401, 'publish').kind).toBe('auth_expired')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
