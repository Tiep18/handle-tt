import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  YOUTUBE_UPLOAD_CHUNK_BYTES,
  YouTubeAdapter
} from '../../../src/main/youtube/youtubeAdapter'
import { YouTubeApiError, YouTubeClient } from '../../../src/main/youtube/youtubeClient'

function createTestClient(fetchImpl: typeof fetch): YouTubeClient {
  return new YouTubeClient({
    tokens: {
      clientId: 'yt-client-id',
      clientSecret: 'yt-client-secret',
      accessToken: 'yt-access-token',
      refreshToken: 'yt-refresh-token',
      expiresAt: new Date(Date.now() + 3_600_000).toISOString()
    },
    fetchImpl
  })
}

describe('YouTubeAdapter', () => {
  it('defines default 8 MiB resumable upload chunk size', () => {
    expect(YOUTUBE_UPLOAD_CHUNK_BYTES).toBe(8 * 1024 * 1024)
  })

  it('uploads a video across multiple chunks handling 308 Range offsets and omitting empty tags', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'yt-adapter-multi-'))
    const videoPath = join(dir, 'short.mp4')
    const chunkSize = 256 * 1024
    const totalBytes = chunkSize * 2 + 12_345
    const sourceBuffer = Buffer.alloc(totalBytes)
    for (let i = 0; i < totalBytes; i += 1) {
      sourceBuffer[i] = i % 251
    }
    await writeFile(videoPath, sourceBuffer)

    const requests: Array<{
      url: string
      method: string
      headers: Headers
      bodyBytes?: Buffer
      bodyText?: string
    }> = []
    const uploadedRanges: Array<{ range: string; bytes: Buffer }> = []

    const fetchImpl: typeof fetch = async (input, init) => {
      const url = input.toString()
      const method = init?.method ?? 'GET'
      const headers = new Headers(init?.headers)

      if (url.startsWith('https://www.googleapis.com/upload/youtube/v3/videos')) {
        const bodyText = typeof init?.body === 'string' ? init.body : String(init?.body ?? '')
        requests.push({ url, method, headers, bodyText })
        return new Response(null, {
          status: 200,
          headers: { Location: 'https://upload.example.com/resumable?upload_id=sess-1' }
        })
      }

      const rawBody = init?.body
      const bodyBytes = Buffer.isBuffer(rawBody)
        ? rawBody
        : rawBody instanceof Uint8Array
          ? Buffer.from(rawBody)
          : Buffer.alloc(0)
      const contentRange = headers.get('content-range') ?? ''
      requests.push({ url, method, headers, bodyBytes })
      uploadedRanges.push({ range: contentRange, bytes: bodyBytes })

      // Chunk 1: simulate partial server acceptance (only first 128 KiB persisted)
      if (contentRange === `bytes 0-${chunkSize - 1}/${totalBytes}`) {
        return new Response(null, {
          status: 308,
          headers: { Range: `bytes=0-${128 * 1024 - 1}` }
        })
      }

      // Chunk 2 (resumed from 128 KiB): simulate full chunk acceptance
      if (contentRange === `bytes ${128 * 1024}-${384 * 1024 - 1}/${totalBytes}`) {
        return new Response(null, {
          status: 308,
          headers: { Range: `bytes=0-${384 * 1024 - 1}` }
        })
      }

      // Chunk 3 (final chunk from 384 KiB to EOF): server completes upload with 200 and video ID
      if (contentRange === `bytes ${384 * 1024}-${totalBytes - 1}/${totalBytes}`) {
        return Response.json({ id: 'yt-vid-1' }, { status: 200 })
      }

      throw new Error(`Unexpected Content-Range: ${contentRange}`)
    }

    try {
      const adapter = new YouTubeAdapter(createTestClient(fetchImpl))
      const result = await adapter.publishShort({
        videoPath,
        title: '  My Short Title  ',
        description: '  Description body  ',
        tags: ['shorts', 'viral'],
        privacyStatus: 'unlisted',
        madeForKids: true,
        chunkSizeBytes: chunkSize
      })

      expect(result).toEqual({ remotePostId: 'yt-vid-1' })
      expect(requests[0].url).toBe(
        'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status'
      )
      expect(requests[0].method).toBe('POST')
      expect(requests[0].headers.get('authorization')).toBe('Bearer yt-access-token')
      expect(requests[0].headers.get('x-upload-content-length')).toBe(String(totalBytes))
      expect(requests[0].headers.get('x-upload-content-type')).toBe('video/mp4')
      expect(JSON.parse(requests[0].bodyText!)).toEqual({
        snippet: {
          title: 'My Short Title',
          description: 'Description body',
          tags: ['shorts', 'viral'],
          categoryId: '22'
        },
        status: {
          privacyStatus: 'unlisted',
          selfDeclaredMadeForKids: true
        }
      })

      expect(uploadedRanges.map((item) => item.range)).toEqual([
        `bytes 0-${chunkSize - 1}/${totalBytes}`,
        `bytes ${128 * 1024}-${384 * 1024 - 1}/${totalBytes}`,
        `bytes ${384 * 1024}-${totalBytes - 1}/${totalBytes}`
      ])
      expect(uploadedRanges[0].bytes.equals(sourceBuffer.subarray(0, chunkSize))).toBe(true)
      expect(uploadedRanges[1].bytes.equals(sourceBuffer.subarray(128 * 1024, 384 * 1024))).toBe(
        true
      )
      expect(uploadedRanges[2].bytes.equals(sourceBuffer.subarray(384 * 1024, totalBytes))).toBe(
        true
      )

      // Also verify snippet.tags is omitted when empty
      let noTagsBody: Record<string, unknown> | null = null
      const noTagsAdapter = new YouTubeAdapter(
        createTestClient(async (input, init) => {
          const url = input.toString()
          if (url.startsWith('https://www.googleapis.com/upload/youtube/v3/videos')) {
            noTagsBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
            return new Response(null, {
              status: 200,
              headers: { Location: 'https://upload.example.com/resumable?upload_id=sess-2' }
            })
          }
          return Response.json({ id: 'yt-vid-2' }, { status: 200 })
        })
      )
      const second = await noTagsAdapter.publishShort({
        videoPath,
        title: 'No Tags Short',
        description: '',
        tags: [],
        privacyStatus: 'public',
        madeForKids: false,
        chunkSizeBytes: totalBytes
      })
      expect(second).toEqual({ remotePostId: 'yt-vid-2' })
      expect(
        (noTagsBody as { snippet?: Record<string, unknown> } | null)?.snippet
      ).not.toHaveProperty('tags')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('marks ambiguousPublish = true only when transport/AbortError occurs on the final chunk, and false on earlier chunks', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'yt-adapter-ambig-'))
    const videoPath = join(dir, 'short.mp4')
    const chunkSize = 256 * 1024
    const totalBytes = chunkSize + 10_000
    await writeFile(videoPath, Buffer.alloc(totalBytes, 7))

    try {
      // Case 1: Earlier chunk (chunk 1 of 2) fails with transport error -> ambiguousPublish: false, isTransient: true
      let step1 = 0
      const earlyFailAdapter = new YouTubeAdapter(
        createTestClient(async () => {
          step1 += 1
          if (step1 === 1) {
            return new Response(null, {
              status: 200,
              headers: { Location: 'https://upload.example.com/resumable?upload_id=s1' }
            })
          }
          throw new TypeError('fetch failed')
        })
      )

      let earlyErr: unknown
      try {
        await earlyFailAdapter.publishShort({
          videoPath,
          title: 'Early Fail',
          description: '',
          tags: [],
          privacyStatus: 'public',
          madeForKids: false,
          chunkSizeBytes: chunkSize
        })
      } catch (error) {
        earlyErr = error
      }
      expect(earlyErr).toBeInstanceOf(YouTubeApiError)
      expect((earlyErr as YouTubeApiError).ambiguousPublish).toBe(false)
      expect((earlyErr as YouTubeApiError).isTransient).toBe(true)

      // Case 2: Final chunk (chunk 2 of 2) fails with AbortError -> ambiguousPublish: true, isTransient: false
      let step2 = 0
      const finalFailAdapter = new YouTubeAdapter(
        createTestClient(async () => {
          step2 += 1
          if (step2 === 1) {
            return new Response(null, {
              status: 200,
              headers: { Location: 'https://upload.example.com/resumable?upload_id=s2' }
            })
          }
          if (step2 === 2) {
            return new Response(null, {
              status: 308,
              headers: { Range: `bytes=0-${chunkSize - 1}` }
            })
          }
          throw new DOMException('Aborted', 'AbortError')
        })
      )

      let finalErr: unknown
      try {
        await finalFailAdapter.publishShort({
          videoPath,
          title: 'Final Fail',
          description: '',
          tags: [],
          privacyStatus: 'public',
          madeForKids: false,
          chunkSizeBytes: chunkSize
        })
      } catch (error) {
        finalErr = error
      }
      expect(finalErr).toBeInstanceOf(YouTubeApiError)
      expect((finalErr as YouTubeApiError).ambiguousPublish).toBe(true)
      expect((finalErr as YouTubeApiError).isTransient).toBe(false)

      // Case 3: Final chunk gets HTTP 503 -> NOT ambiguousPublish (server explicitly rejected)
      let step3 = 0
      const final503Adapter = new YouTubeAdapter(
        createTestClient(async () => {
          step3 += 1
          if (step3 === 1) {
            return new Response(null, {
              status: 200,
              headers: { Location: 'https://upload.example.com/resumable?upload_id=s3' }
            })
          }
          if (step3 === 2) {
            return new Response(null, {
              status: 308,
              headers: { Range: `bytes=0-${chunkSize - 1}` }
            })
          }
          return Response.json({ error: { code: 503, message: 'Backend Error' } }, { status: 503 })
        })
      )

      let err503: unknown
      try {
        await final503Adapter.publishShort({
          videoPath,
          title: 'Final 503',
          description: '',
          tags: [],
          privacyStatus: 'public',
          madeForKids: false,
          chunkSizeBytes: chunkSize
        })
      } catch (error) {
        err503 = error
      }
      expect(err503).toBeInstanceOf(YouTubeApiError)
      expect((err503 as YouTubeApiError).ambiguousPublish).toBe(false)
      expect((err503 as YouTubeApiError).isTransient).toBe(true)
      expect((err503 as YouTubeApiError).statusCode).toBe(503)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('rejects empty files and malformed non-advancing 308 responses cleanly', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'yt-adapter-empty-'))
    const emptyPath = join(dir, 'empty.mp4')
    const validPath = join(dir, 'valid.mp4')
    await writeFile(emptyPath, Buffer.alloc(0))
    await writeFile(validPath, Buffer.alloc(1024, 1))

    try {
      let fetchCalled = false
      const adapter = new YouTubeAdapter(
        createTestClient(async () => {
          fetchCalled = true
          return Response.json({})
        })
      )

      await expect(
        adapter.publishShort({
          videoPath: emptyPath,
          title: 'Empty Video',
          description: '',
          tags: [],
          privacyStatus: 'public',
          madeForKids: false
        })
      ).rejects.toThrow(/rỗng|0 byte/i)
      expect(fetchCalled).toBe(false)

      await expect(
        adapter.publishShort({
          videoPath: join(dir, 'does-not-exist.mp4'),
          title: 'Missing Video',
          description: '',
          tags: [],
          privacyStatus: 'public',
          madeForKids: false
        })
      ).rejects.toThrow('Không tìm thấy file video ở đường dẫn đã lưu.')
      expect(fetchCalled).toBe(false)

      await expect(
        adapter.publishShort({
          videoPath: validPath,
          title: 'Bad Tag Video',
          description: '',
          tags: ['bad<tag>'],
          privacyStatus: 'public',
          madeForKids: false
        })
      ).rejects.toThrow(/tag/i)
      expect(fetchCalled).toBe(false)

      // Guard against infinite loop if 308 returns non-advancing Range
      let putCount = 0
      const stuckAdapter = new YouTubeAdapter(
        createTestClient(async (input) => {
          if (input.toString().includes('uploadType=resumable')) {
            return new Response(null, {
              status: 200,
              headers: { Location: 'https://upload.example.com/resumable?upload_id=stuck' }
            })
          }
          putCount += 1
          return new Response(null, {
            status: 308,
            headers: { Range: 'bytes=0-100' }
          })
        })
      )

      await expect(
        stuckAdapter.publishShort({
          videoPath: validPath,
          title: 'Stuck Video',
          description: '',
          tags: [],
          privacyStatus: 'public',
          madeForKids: false,
          chunkSizeBytes: 512
        })
      ).rejects.toBeInstanceOf(YouTubeApiError)
      expect(putCount).toBeLessThanOrEqual(2)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('throws transient YouTubeApiError when an intermediate 308 response omits the Range header instead of advancing offset', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'yt-adapter-308-norange-'))
    const videoPath = join(dir, 'short.mp4')
    const chunkSize = 256 * 1024
    const totalBytes = chunkSize * 2 + 1024
    await writeFile(videoPath, Buffer.alloc(totalBytes, 5))

    try {
      let putCalls = 0
      const adapter = new YouTubeAdapter(
        createTestClient(async (input) => {
          if (input.toString().includes('uploadType=resumable')) {
            return new Response(null, {
              status: 200,
              headers: { Location: 'https://upload.example.com/resumable?upload_id=no-range-1' }
            })
          }
          putCalls += 1
          return new Response(null, { status: 308 })
        })
      )

      let caught: unknown
      try {
        await adapter.publishShort({
          videoPath,
          title: 'Missing Range 308',
          description: '',
          tags: [],
          privacyStatus: 'public',
          madeForKids: false,
          chunkSizeBytes: chunkSize
        })
      } catch (error) {
        caught = error
      }

      expect(putCalls).toBe(1)
      expect(caught).toBeInstanceOf(YouTubeApiError)
      const apiErr = caught as YouTubeApiError
      expect(apiErr.statusCode).toBe(308)
      expect(apiErr.isTransient).toBe(true)
      expect(apiErr.ambiguousPublish).toBe(false)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('publishes top-level comment and converts commentsDisabled into a clear non-transient non-auth YouTubeApiError', async () => {
    let capturedUrl = ''
    let capturedBody = ''

    const okAdapter = new YouTubeAdapter(
      createTestClient(async (input, init) => {
        capturedUrl = input.toString()
        capturedBody = String(init?.body ?? '')
        return Response.json({ id: 'yt-comment-1' })
      })
    )

    const commentResult = await okAdapter.publishComment('yt-vid-1', 'Link mua hàng ở đây')
    expect(commentResult).toEqual({ remoteCommentId: 'yt-comment-1' })
    expect(capturedUrl).toBe('https://www.googleapis.com/youtube/v3/commentThreads?part=snippet')
    expect(JSON.parse(capturedBody)).toEqual({
      snippet: {
        videoId: 'yt-vid-1',
        topLevelComment: {
          snippet: {
            textOriginal: 'Link mua hàng ở đây'
          }
        }
      }
    })

    const disabledAdapter = new YouTubeAdapter(
      createTestClient(async () =>
        Response.json(
          {
            error: {
              code: 403,
              message: 'The video identified by the videoId parameter has disabled comments.',
              errors: [{ reason: 'commentsDisabled' }]
            }
          },
          { status: 403 }
        )
      )
    )

    let caughtDisabled: unknown
    try {
      await disabledAdapter.publishComment('yt-vid-1', 'Hello')
    } catch (error) {
      caughtDisabled = error
    }

    expect(caughtDisabled).toBeInstanceOf(YouTubeApiError)
    const err = caughtDisabled as YouTubeApiError
    expect(err.statusCode).toBe(403)
    expect(err.reason).toBe('commentsDisabled')
    expect(err.isTransient).toBe(false)
    expect(err.isAuthError).toBe(false)
    expect(err.isQuotaError).toBe(false)
    expect(err.message).toBe('Video đang tắt bình luận trên YouTube.')
  })
})
