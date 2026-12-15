import { expect, it } from 'vitest'
import { MetaApiError } from '../../../src/main/meta/graphClient'
import { classifyPublishError, retryDelayMs } from '../../../src/main/scheduler/errorClassifier'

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
