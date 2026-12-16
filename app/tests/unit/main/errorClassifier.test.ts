import { expect, it } from 'vitest'
import { MetaApiError } from '../../../src/main/meta/graphClient'
import { classifyPublishError, retryDelayMs } from '../../../src/main/scheduler/errorClassifier'
import { YouTubeApiError } from '../../../src/main/youtube/youtubeClient'

it('classifies graphCode 190 and HTTP 401 as auth_expired', () => {
  const byGraphCode = new MetaApiError('Meta request failed (400) at /me: Token expired', {
    statusCode: 400,
    graphCode: 190,
    endpoint: '/me'
  })
  const byStatus = new MetaApiError('Meta request failed (401) at /me: Unauthorized', {
    statusCode: 401,
    endpoint: '/me'
  })
  const byRegex = new Error('Error validating access token: Session has expired (#190)')

  expect(classifyPublishError(byGraphCode, 'publish')).toEqual({
    kind: 'auth_expired',
    publicMessage: 'Meta request failed (400) at /me: Token expired'
  })
  expect(classifyPublishError(byStatus, 'comment')).toEqual({
    kind: 'auth_expired',
    publicMessage: 'Meta request failed (401) at /me: Unauthorized'
  })
  expect(classifyPublishError(byRegex, 'publish').kind).toBe('auth_expired')
})

it('classifies missing video errors as missing_media', () => {
  const err = new Error('Không tìm thấy file video ở đường dẫn đã lưu.')
  expect(classifyPublishError(err, 'publish')).toEqual({
    kind: 'missing_media',
    publicMessage: 'Không tìm thấy file video ở đường dẫn đã lưu.'
  })
})

it('classifies ambiguousPublish MetaApiError during publish as ambiguous_publish', () => {
  const err = new MetaApiError(
    'https://rupload.facebook.com/ig-api-upload/v26.0/1789000123: fetch failed',
    {
      endpoint: '/ig-1/media_publish',
      ambiguousPublish: true,
      cause: new TypeError('fetch failed')
    }
  )
  expect(classifyPublishError(err, 'publish')).toEqual({
    kind: 'ambiguous_publish',
    publicMessage: 'https://rupload.facebook.com/ig-api-upload/v26.0/1789000123: fetch failed'
  })
})

it('classifies transport and timeout errors as transient when not ambiguous publish', () => {
  const fetchDrop = new TypeError('fetch failed')
  const domTimeout = new DOMException('TimeoutError', 'TimeoutError')
  const abortErr = new DOMException('Aborted', 'AbortError')
  const socketReset = new Error('read ECONNRESET')

  expect(classifyPublishError(fetchDrop, 'comment')).toEqual({
    kind: 'transient',
    publicMessage: 'fetch failed'
  })
  expect(classifyPublishError(domTimeout, 'publish')).toEqual({
    kind: 'transient',
    publicMessage: 'TimeoutError'
  })
  expect(classifyPublishError(abortErr, 'comment').kind).toBe('transient')
  expect(classifyPublishError(socketReset, 'publish').kind).toBe('transient')
})

it('classifies HTTP 429, 5xx, isTransient, and Meta rate-limit codes as transient with retryAfterSec', () => {
  const rateLimit = new MetaApiError('Meta request failed (429) at /me: Too many calls', {
    statusCode: 429,
    graphCode: 4,
    isTransient: true,
    retryAfterSec: 120,
    endpoint: '/me'
  })
  const serverErr = new MetaApiError('Meta request failed (503) at /me', {
    statusCode: 503,
    endpoint: '/me'
  })
  const transientFlag = new MetaApiError('Meta request failed (400) at /me', {
    statusCode: 400,
    isTransient: true,
    endpoint: '/me'
  })
  const rateLimitCode613 = new MetaApiError('Meta request failed (400) at /me', {
    statusCode: 400,
    graphCode: 613,
    endpoint: '/me'
  })

  expect(classifyPublishError(rateLimit, 'publish')).toEqual({
    kind: 'transient',
    retryAfterSec: 120,
    publicMessage: 'Meta request failed (429) at /me: Too many calls'
  })
  expect(classifyPublishError(serverErr, 'publish').kind).toBe('transient')
  expect(classifyPublishError(transientFlag, 'comment').kind).toBe('transient')
  expect(classifyPublishError(rateLimitCode613, 'publish').kind).toBe('transient')
})

it('classifies HTTP 400 non-transient validation errors and IG container failures as permanent', () => {
  const validationErr = new MetaApiError(
    'Meta request failed (400) at /page/video_reels: Invalid caption network text',
    {
      statusCode: 400,
      graphCode: 100,
      isTransient: false,
      endpoint: '/page/video_reels'
    }
  )
  const igContainerErr = new Error('Instagram Reel 123: ERROR (Video aspect ratio unsupported)')

  expect(classifyPublishError(validationErr, 'publish')).toEqual({
    kind: 'permanent',
    publicMessage: 'Meta request failed (400) at /page/video_reels: Invalid caption network text'
  })
  expect(classifyPublishError(igContainerErr, 'publish').kind).toBe('permanent')
})

it('caps publicMessage at 600 chars and handles non-Error values', () => {
  const longMessage = 'x'.repeat(750)
  const classified = classifyPublishError(new Error(longMessage), 'publish')
  expect(classified.kind).toBe('permanent')
  expect(classified.publicMessage).toHaveLength(600)

  const unknownClassified = classifyPublishError('unexpected string', 'comment')
  expect(unknownClassified.kind).toBe('permanent')
  expect(unknownClassified.publicMessage.length).toBeGreaterThan(0)
})

it('computes 1m, 5m, 15m backoff schedule and honors longer Retry-After', () => {
  expect(retryDelayMs(1)).toBe(60_000)
  expect(retryDelayMs(2)).toBe(300_000)
  expect(retryDelayMs(3)).toBe(900_000)
  expect(retryDelayMs(4)).toBe(900_000)
  expect(retryDelayMs(1, 180)).toBe(180_000)
  expect(retryDelayMs(2, 30)).toBe(300_000)
})

it('classifies YouTubeApiError auth errors and HTTP 401 as auth_expired', () => {
  const invalidGrant = new YouTubeApiError(
    'Google OAuth token refresh failed (400): invalid_grant',
    {
      statusCode: 400,
      reason: 'invalid_grant',
      isAuthError: true,
      endpoint: 'https://oauth2.googleapis.com/token'
    }
  )
  const status401 = new YouTubeApiError('YouTube API request failed (401)', {
    statusCode: 401,
    endpoint: 'https://www.googleapis.com/youtube/v3/videos'
  })

  expect(classifyPublishError(invalidGrant, 'publish')).toEqual({
    kind: 'auth_expired',
    publicMessage: invalidGrant.message
  })
  expect(classifyPublishError(status401, 'comment')).toEqual({
    kind: 'auth_expired',
    publicMessage: 'YouTube API request failed (401)'
  })
})

it('classifies YouTubeApiError ambiguousPublish at publish stage as ambiguous_publish and not at comment stage', () => {
  const finalChunkDrop = new YouTubeApiError('YouTube transport failure on final chunk', {
    isTransient: false,
    ambiguousPublish: true,
    endpoint: 'https://upload.example.com/resumable'
  })
  const transientCommentDrop = new YouTubeApiError('Comment transport drop', {
    isTransient: true,
    ambiguousPublish: true,
    endpoint: 'https://www.googleapis.com/youtube/v3/commentThreads'
  })

  expect(classifyPublishError(finalChunkDrop, 'publish')).toEqual({
    kind: 'ambiguous_publish',
    publicMessage: 'YouTube transport failure on final chunk'
  })
  expect(classifyPublishError(finalChunkDrop, 'comment')).toEqual({
    kind: 'permanent',
    publicMessage: 'YouTube transport failure on final chunk'
  })
  expect(classifyPublishError(transientCommentDrop, 'comment')).toEqual({
    kind: 'transient',
    publicMessage: 'Comment transport drop'
  })
})

it('classifies YouTube daily quota errors as permanent with Vietnamese quota message', () => {
  for (const reason of ['quotaExceeded', 'dailyLimitExceeded', 'uploadLimitExceeded']) {
    const quotaErr = new YouTubeApiError(`YouTube API request failed (403): ${reason}`, {
      statusCode: 403,
      reason,
      isQuotaError: true,
      endpoint: 'https://www.googleapis.com/upload/youtube/v3/videos'
    })
    expect(classifyPublishError(quotaErr, 'publish')).toEqual({
      kind: 'permanent',
      publicMessage: 'Đã chạm hạn mức YouTube API trong ngày. Thử lại sau khi reset quota.'
    })
  }
})

it('classifies YouTube 429, 503, and rateLimitExceeded as transient with retryAfterSec', () => {
  const tooMany = new YouTubeApiError('YouTube API request failed (429)', {
    statusCode: 429,
    isTransient: true,
    retryAfterSec: 95,
    endpoint: 'https://www.googleapis.com/upload/youtube/v3/videos'
  })
  const backend = new YouTubeApiError('YouTube API request failed (503)', {
    statusCode: 503,
    isTransient: true,
    endpoint: 'https://www.googleapis.com/upload/youtube/v3/videos'
  })
  const rateLimit = new YouTubeApiError('YouTube API request failed (403): rateLimitExceeded', {
    statusCode: 403,
    reason: 'rateLimitExceeded',
    isTransient: true,
    retryAfterSec: 45,
    endpoint: 'https://www.googleapis.com/youtube/v3/commentThreads'
  })
  const commentsDisabled = new YouTubeApiError('Video đang tắt bình luận trên YouTube.', {
    statusCode: 403,
    reason: 'commentsDisabled',
    isTransient: false,
    endpoint: 'https://www.googleapis.com/youtube/v3/commentThreads'
  })

  expect(classifyPublishError(tooMany, 'publish')).toEqual({
    kind: 'transient',
    retryAfterSec: 95,
    publicMessage: 'YouTube API request failed (429)'
  })
  expect(classifyPublishError(backend, 'publish')).toEqual({
    kind: 'transient',
    publicMessage: 'YouTube API request failed (503)'
  })
  expect(classifyPublishError(rateLimit, 'comment')).toEqual({
    kind: 'transient',
    retryAfterSec: 45,
    publicMessage: 'YouTube API request failed (403): rateLimitExceeded'
  })
  expect(classifyPublishError(commentsDisabled, 'comment')).toEqual({
    kind: 'permanent',
    publicMessage: 'Video đang tắt bình luận trên YouTube.'
  })
})
