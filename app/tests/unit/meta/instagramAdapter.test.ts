import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { GraphClient, MetaApiError } from '../../../src/main/meta/graphClient'
import { InstagramAdapter } from '../../../src/main/meta/instagramAdapter'
import { instagramUploadContainer } from '../../../src/shared/importTypes'

it.each(['IN_PROGRESS', 'ERROR', 'EXPIRED', 'PUBLISHED'])(
  'does not publish or upload a previous container in state %s',
  async (status) => {
    const requests: string[] = []
    const adapter = new InstagramAdapter(
      new GraphClient({
        graphVersion: 'v26.0',
        accessToken: 'token',
        fetchImpl: async (url, init) => {
          requests.push(`${init?.method} ${new URL(String(url)).pathname}`)
          return Response.json({ status_code: status })
        }
      })
    )
    expect(await adapter.resumeReel('123', '456')).toEqual({ status })
    expect(requests).toEqual(['GET /v26.0/456'])
  }
)

it('publishes an existing finished container without creating or uploading again', async () => {
  const requests: string[] = []
  const adapter = new InstagramAdapter(
    new GraphClient({
      graphVersion: 'v26.0',
      accessToken: 'token',
      fetchImpl: async (url, init) => {
        requests.push(`${init?.method} ${new URL(String(url)).pathname}`)
        if (init?.method === 'POST') {
          expect(String(init.body)).toBe('creation_id=456')
          return Response.json({ id: '789' })
        }
        return Response.json({ status_code: 'FINISHED' })
      }
    })
  )
  expect(await adapter.resumeReel('123', '456')).toEqual({
    status: 'FINISHED',
    remotePostId: '789'
  })
  expect(requests).toEqual(['GET /v26.0/456', 'POST /v26.0/123/media_publish'])
})

it('resumably uploads and publishes a local Instagram Reel before creating its comment', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'instagram-reel-'))
  const videoPath = join(directory, 'video.mp4')
  await writeFile(videoPath, Buffer.from('video-bytes'))
  const calls: Array<{ url: string; method: string; headers: Headers }> = []
  const responses = [
    { id: 'container-1' },
    { success: true, message: 'Upload successful.' },
    { status_code: 'FINISHED' },
    { id: 'media-1' },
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
  const adapter = new InstagramAdapter(
    new GraphClient({ graphVersion: 'v26.0', accessToken: 'page-token', fetchImpl }),
    { sleep: async () => undefined }
  )

  try {
    const post = await adapter.publishReel({
      instagramAccountId: 'ig-1',
      videoPath,
      caption: 'Caption'
    })
    const comment = await adapter.publishComment(post.remotePostId, 'Affiliate link')

    expect(post).toEqual({ remotePostId: 'media-1' })
    expect(comment).toEqual({ remoteCommentId: 'comment-1' })
    expect(calls.map(({ url }) => url)).toEqual([
      'https://graph.facebook.com/v26.0/ig-1/media',
      'https://rupload.facebook.com/ig-api-upload/v26.0/container-1',
      'https://graph.facebook.com/v26.0/container-1?fields=status_code%2Cstatus',
      'https://graph.facebook.com/v26.0/ig-1/media_publish',
      'https://graph.facebook.com/v26.0/media-1/comments'
    ])
    expect(calls[1].headers.get('offset')).toBe('0')
    expect(calls[1].headers.get('file_size')).toBe('11')
    expect(calls[1].headers.get('content-length')).toBe('11')
    expect(calls[1].headers.get('x-entity-length')).toBe('11')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('marks transport errors during Instagram media_publish as ambiguousPublish = true and preserves container ID', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'instagram-reel-ambiguous-'))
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
    if (step === 1) return Response.json({ id: '1789000123' })
    if (step === 2) return Response.json({ success: true })
    if (step === 3) return Response.json({ status_code: 'FINISHED' })
    throw new TypeError('fetch failed')
  }
  const adapter = new InstagramAdapter(
    new GraphClient({ graphVersion: 'v26.0', accessToken: 'page-token', fetchImpl }),
    { sleep: async () => undefined }
  )

  try {
    let caught: unknown
    try {
      await adapter.publishReel({
        instagramAccountId: 'ig-1',
        videoPath,
        caption: 'Caption'
      })
    } catch (error) {
      caught = error
    }

    expect(caught).toBeInstanceOf(MetaApiError)
    const metaError = caught as MetaApiError
    expect(metaError.ambiguousPublish).toBe(true)
    expect(metaError.endpoint).toBe('/ig-1/media_publish')
    expect(metaError.cause).toBeInstanceOf(TypeError)
    expect(instagramUploadContainer(metaError.message)).toBe('1789000123')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

it('keeps ambiguousPublish = false when Instagram media_publish returns HTTP 400', async () => {
  const adapter = new InstagramAdapter(
    new GraphClient({
      graphVersion: 'v26.0',
      accessToken: 'token',
      fetchImpl: async (_url, init) => {
        if (init?.method === 'POST') {
          return Response.json(
            { error: { message: 'Media ID not available', type: 'OAuthException', code: 9007 } },
            { status: 400 }
          )
        }
        return Response.json({ status_code: 'FINISHED' })
      }
    })
  )

  let caught: unknown
  try {
    await adapter.resumeReel('123', '456')
  } catch (error) {
    caught = error
  }

  expect(caught).toBeInstanceOf(MetaApiError)
  const metaError = caught as MetaApiError
  expect(metaError.ambiguousPublish).toBe(false)
  expect(metaError.statusCode).toBe(400)
  expect(metaError.graphCode).toBe(9007)
})
