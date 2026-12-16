import { describe, expect, it, vi } from 'vitest'
import {
  YouTubeApiError,
  YouTubeClient,
  type YouTubeClientTokenState
} from '../../../src/main/youtube/youtubeClient'

function makeTokens(overrides: Partial<YouTubeClientTokenState> = {}): YouTubeClientTokenState {
  return {
    clientId: 'yt-client-id',
    clientSecret: 'yt-client-secret-top-secret',
    accessToken: 'yt-access-token-initial',
    refreshToken: 'yt-refresh-token-secret',
    expiresAt: new Date(1_700_000_000_000 + 3_600_000).toISOString(),
    ...overrides
  }
}

describe('YouTubeClient', () => {
  it('proactively refreshes accessToken when expiresAt is < 60s in the future and invokes onTokenRefreshed', async () => {
    const fixedNow = 1_700_000_000_000
    const calls: Array<{ url: string; method: string; headers: Headers; body: string }> = []
    const onTokenRefreshed = vi.fn<(next: YouTubeClientTokenState) => Promise<void>>(
      async () => undefined
    )

    const client = new YouTubeClient({
      tokens: makeTokens({
        expiresAt: new Date(fixedNow + 30_000).toISOString()
      }),
      now: () => fixedNow,
      onTokenRefreshed,
      fetchImpl: async (input, init) => {
        const url = input.toString()
        calls.push({
          url,
          method: init?.method ?? 'GET',
          headers: new Headers(init?.headers),
          body: typeof init?.body === 'string' ? init.body : String(init?.body ?? '')
        })
        if (url === 'https://oauth2.googleapis.com/token') {
          return Response.json({
            access_token: 'yt-access-token-refreshed',
            expires_in: 3600
          })
        }
        return Response.json({ items: [{ id: 'ch-1' }] })
      }
    })

    const data = await client.requestJson<{ items: Array<{ id: string }> }>(
      'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true'
    )

    expect(data).toEqual({ items: [{ id: 'ch-1' }] })
    expect(calls).toHaveLength(2)
    expect(calls[0].url).toBe('https://oauth2.googleapis.com/token')
    expect(calls[0].method).toBe('POST')
    const tokenParams = new URLSearchParams(calls[0].body)
    expect(tokenParams.get('client_id')).toBe('yt-client-id')
    expect(tokenParams.get('client_secret')).toBe('yt-client-secret-top-secret')
    expect(tokenParams.get('refresh_token')).toBe('yt-refresh-token-secret')
    expect(tokenParams.get('grant_type')).toBe('refresh_token')

    expect(calls[1].headers.get('authorization')).toBe('Bearer yt-access-token-refreshed')
    expect(onTokenRefreshed).toHaveBeenCalledTimes(1)
    expect(onTokenRefreshed).toHaveBeenCalledWith({
      clientId: 'yt-client-id',
      clientSecret: 'yt-client-secret-top-secret',
      accessToken: 'yt-access-token-refreshed',
      refreshToken: 'yt-refresh-token-secret',
      expiresAt: new Date(fixedNow + 3_600_000).toISOString()
    })
  })

  it('deduplicates concurrent refreshAccessToken() calls while a refresh is in flight', async () => {
    const fixedNow = 1_700_000_000_000
    let refreshCallCount = 0
    let releaseRefresh!: () => void
    const refreshGate = new Promise<void>((resolve) => {
      releaseRefresh = resolve
    })
    const onTokenRefreshed = vi.fn(async () => undefined)

    const client = new YouTubeClient({
      tokens: makeTokens({
        expiresAt: new Date(fixedNow - 1_000).toISOString()
      }),
      now: () => fixedNow,
      onTokenRefreshed,
      fetchImpl: async (input) => {
        const url = input.toString()
        if (url === 'https://oauth2.googleapis.com/token') {
          refreshCallCount += 1
          await refreshGate
          return Response.json({
            access_token: 'yt-access-shared',
            refresh_token: 'yt-refresh-rotated',
            expires_in: 1800
          })
        }
        return Response.json({ ok: true })
      }
    })

    const p1 = client.refreshAccessToken()
    const p2 = client.refreshAccessToken()
    const p3 = client.requestJson<{ ok: boolean }>('https://www.googleapis.com/youtube/v3/channels')

    await Promise.resolve()
    releaseRefresh()

    const [t1, t2, res] = await Promise.all([p1, p2, p3])
    expect(refreshCallCount).toBe(1)
    expect(onTokenRefreshed).toHaveBeenCalledTimes(1)
    expect(t1.accessToken).toBe('yt-access-shared')
    expect(t1.refreshToken).toBe('yt-refresh-rotated')
    expect(t2).toEqual(t1)
    expect(res).toEqual({ ok: true })
  })

  it('retries once after a 401 response by refreshing accessToken, and fails with isAuthError if retry also returns 401', async () => {
    const fixedNow = 1_700_000_000_000
    const authHeaders: string[] = []
    let refreshCount = 0

    const client = new YouTubeClient({
      tokens: makeTokens({
        expiresAt: new Date(fixedNow + 600_000).toISOString()
      }),
      now: () => fixedNow,
      fetchImpl: async (input, init) => {
        const url = input.toString()
        if (url === 'https://oauth2.googleapis.com/token') {
          refreshCount += 1
          return Response.json({
            access_token: `yt-access-refreshed-${refreshCount}`,
            expires_in: 3600
          })
        }
        const auth = new Headers(init?.headers).get('authorization') ?? ''
        authHeaders.push(auth)
        if (auth === 'Bearer yt-access-token-initial') {
          return Response.json(
            {
              error: {
                code: 401,
                message: 'Invalid Credentials',
                errors: [{ reason: 'authError', message: 'Invalid Credentials' }]
              }
            },
            { status: 401 }
          )
        }
        return Response.json({ id: 'ok-after-refresh' })
      }
    })

    const result = await client.requestJson<{ id: string }>(
      'https://www.googleapis.com/youtube/v3/channels?mine=true'
    )
    expect(result).toEqual({ id: 'ok-after-refresh' })
    expect(refreshCount).toBe(1)
    expect(authHeaders).toEqual(['Bearer yt-access-token-initial', 'Bearer yt-access-refreshed-1'])

    let persistent401: unknown
    const always401Client = new YouTubeClient({
      tokens: makeTokens({
        expiresAt: new Date(fixedNow + 600_000).toISOString()
      }),
      now: () => fixedNow,
      fetchImpl: async (input) => {
        if (input.toString() === 'https://oauth2.googleapis.com/token') {
          refreshCount += 1
          return Response.json({ access_token: 'still-bad-token', expires_in: 3600 })
        }
        return Response.json(
          { error: { code: 401, message: 'Unauthorized', errors: [{ reason: 'authError' }] } },
          { status: 401 }
        )
      }
    })

    try {
      await always401Client.requestJson('https://www.googleapis.com/youtube/v3/channels')
    } catch (error) {
      persistent401 = error
    }

    expect(persistent401).toBeInstanceOf(YouTubeApiError)
    const apiErr = persistent401 as YouTubeApiError
    expect(apiErr.statusCode).toBe(401)
    expect(apiErr.isAuthError).toBe(true)
    expect(apiErr.isTransient).toBe(false)
    expect(apiErr.ambiguousPublish).toBe(false)
    expect(refreshCount).toBe(2)
  })

  it('converts invalid_grant and 401 from token endpoint into YouTubeApiError with isAuthError = true and scrubs all secrets', async () => {
    const tokens = makeTokens({
      clientSecret: 'super-client-secret-999',
      accessToken: 'super-access-token-888',
      refreshToken: 'super-refresh-token-777'
    })

    const invalidGrantClient = new YouTubeClient({
      tokens,
      fetchImpl: async () =>
        Response.json(
          {
            error: 'invalid_grant',
            error_description:
              'Token revoked for client_secret=super-client-secret-999 refresh_token=super-refresh-token-777 Bearer super-access-token-888 access_token=inline-tok'
          },
          { status: 400 }
        )
    })

    let caughtInvalidGrant: unknown
    try {
      await invalidGrantClient.refreshAccessToken()
    } catch (error) {
      caughtInvalidGrant = error
    }

    expect(caughtInvalidGrant).toBeInstanceOf(YouTubeApiError)
    const grantErr = caughtInvalidGrant as YouTubeApiError
    expect(grantErr.isAuthError).toBe(true)
    expect(grantErr.isQuotaError).toBe(false)
    expect(grantErr.isTransient).toBe(false)
    expect(grantErr.statusCode).toBe(400)
    expect(grantErr.reason).toBe('invalid_grant')
    expect(grantErr.message).not.toContain('super-client-secret-999')
    expect(grantErr.message).not.toContain('super-refresh-token-777')
    expect(grantErr.message).not.toContain('super-access-token-888')
    expect(grantErr.message).not.toContain('inline-tok')

    const unauthorizedTokenClient = new YouTubeClient({
      tokens,
      fetchImpl: async () =>
        Response.json(
          {
            error: 'unauthorized_client',
            error_description: 'Bad secret super-client-secret-999'
          },
          { status: 401 }
        )
    })

    let caught401: unknown
    try {
      await unauthorizedTokenClient.refreshAccessToken()
    } catch (error) {
      caught401 = error
    }

    expect(caught401).toBeInstanceOf(YouTubeApiError)
    const unauthErr = caught401 as YouTubeApiError
    expect(unauthErr.isAuthError).toBe(true)
    expect(unauthErr.statusCode).toBe(401)
    expect(unauthErr.message).not.toContain('super-client-secret-999')
  })

  it('parses Google API quota, transient, Retry-After, and commentsDisabled errors cleanly without leaking secrets', async () => {
    const fixedNow = 1_700_000_000_000
    const tokens = makeTokens({
      expiresAt: new Date(fixedNow + 600_000).toISOString(),
      clientSecret: 'cs-secret-1',
      accessToken: 'at-secret-2',
      refreshToken: 'rt-secret-3'
    })

    for (const quotaReason of ['quotaExceeded', 'dailyLimitExceeded', 'uploadLimitExceeded']) {
      const client = new YouTubeClient({
        tokens,
        now: () => fixedNow,
        fetchImpl: async () =>
          Response.json(
            {
              error: {
                code: 403,
                message: `Exceeded quota with cs-secret-1 and Bearer other-bearer-tok`,
                errors: [{ reason: quotaReason, message: 'Quota exceeded' }]
              }
            },
            { status: 403 }
          )
      })

      let caught: unknown
      try {
        await client.requestJson(
          'https://www.googleapis.com/youtube/v3/videos?access_token=at-secret-2'
        )
      } catch (error) {
        caught = error
      }

      expect(caught).toBeInstanceOf(YouTubeApiError)
      const apiErr = caught as YouTubeApiError
      expect(apiErr.statusCode).toBe(403)
      expect(apiErr.reason).toBe(quotaReason)
      expect(apiErr.isQuotaError).toBe(true)
      expect(apiErr.isTransient).toBe(false)
      expect(apiErr.isAuthError).toBe(false)
      expect(apiErr.ambiguousPublish).toBe(false)
      expect(apiErr.endpoint).not.toContain('at-secret-2')
      expect(apiErr.message).not.toContain('cs-secret-1')
      expect(apiErr.message).not.toContain('at-secret-2')
      expect(apiErr.message).not.toContain('other-bearer-tok')
    }

    const rateLimitClient = new YouTubeClient({
      tokens,
      now: () => fixedNow,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            error: {
              code: 403,
              message: 'User rate limit exceeded',
              errors: [{ reason: 'rateLimitExceeded', message: 'User rate limit exceeded' }]
            }
          }),
          { status: 403, headers: { 'Retry-After': '45' } }
        )
    })

    await expect(
      rateLimitClient.requestJson('https://www.googleapis.com/youtube/v3/commentThreads')
    ).rejects.toMatchObject({
      name: 'YouTubeApiError',
      statusCode: 403,
      reason: 'rateLimitExceeded',
      isQuotaError: false,
      isTransient: true,
      isAuthError: false,
      retryAfterSec: 45
    })

    const tooManyRequestsClient = new YouTubeClient({
      tokens,
      now: () => fixedNow,
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { code: 429, message: 'Too many requests' } }), {
          status: 429,
          headers: { 'Retry-After': '120' }
        })
    })

    await expect(
      tooManyRequestsClient.requestJson('https://www.googleapis.com/youtube/v3/channels')
    ).rejects.toMatchObject({
      name: 'YouTubeApiError',
      statusCode: 429,
      isTransient: true,
      retryAfterSec: 120,
      isQuotaError: false
    })

    const commentsDisabledClient = new YouTubeClient({
      tokens,
      now: () => fixedNow,
      fetchImpl: async () =>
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
    })

    await expect(
      commentsDisabledClient.requestJson('https://www.googleapis.com/youtube/v3/commentThreads')
    ).rejects.toMatchObject({
      name: 'YouTubeApiError',
      statusCode: 403,
      reason: 'commentsDisabled',
      isTransient: false,
      isQuotaError: false,
      isAuthError: false
    })

    const nonNumericRetryAfterClient = new YouTubeClient({
      tokens,
      now: () => fixedNow,
      fetchImpl: async () =>
        new Response(JSON.stringify({ error: { code: 503, message: 'Service Unavailable' } }), {
          status: 503,
          headers: { 'Retry-After': 'Wed, 21 Oct 2026 07:28:00 GMT' }
        })
    })

    await expect(
      nonNumericRetryAfterClient.requestJson('https://www.googleapis.com/youtube/v3/channels')
    ).rejects.toMatchObject({
      name: 'YouTubeApiError',
      statusCode: 503,
      isTransient: true,
      isAuthError: false,
      retryAfterSec: undefined
    })

    const refreshOutageClient = new YouTubeClient({
      tokens,
      fetchImpl: async () => Response.json({ error: 'temporarily_unavailable' }, { status: 503 })
    })

    await expect(refreshOutageClient.refreshAccessToken()).rejects.toMatchObject({
      name: 'YouTubeApiError',
      statusCode: 503,
      isTransient: true,
      isAuthError: false
    })
  })

  it('supports acceptedStatuses and attachAuth: false in requestRaw and propagates ambiguousOnTransportFailure', async () => {
    const fixedNow = 1_700_000_000_000
    let observedAuth: string | null = 'unset'
    let refreshCalled = false

    const client = new YouTubeClient({
      tokens: makeTokens({
        expiresAt: new Date(fixedNow - 1_000).toISOString()
      }),
      now: () => fixedNow,
      fetchImpl: async (input, init) => {
        if (input.toString() === 'https://oauth2.googleapis.com/token') {
          refreshCalled = true
          return Response.json({ access_token: 'refreshed', expires_in: 3600 })
        }
        observedAuth = new Headers(init?.headers).get('authorization')
        return new Response(null, {
          status: 308,
          headers: { Range: 'bytes=0-1023' }
        })
      }
    })

    const res308 = await client.requestRaw(
      'https://upload.example.com/session?upload_id=1',
      { method: 'PUT', body: Buffer.from('abc') },
      { acceptedStatuses: [200, 201, 308], attachAuth: false }
    )

    expect(res308.status).toBe(308)
    expect(res308.headers.get('range')).toBe('bytes=0-1023')
    expect(observedAuth).toBeNull()
    expect(refreshCalled).toBe(false)

    const failingClient = new YouTubeClient({
      tokens: makeTokens({ expiresAt: new Date(fixedNow + 600_000).toISOString() }),
      now: () => fixedNow,
      fetchImpl: async () => {
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
      }
    })

    await expect(
      failingClient.requestRaw(
        'https://upload.example.com/session?upload_id=1',
        { method: 'PUT', body: Buffer.from('abc') },
        { attachAuth: false, ambiguousOnTransportFailure: true }
      )
    ).rejects.toMatchObject({
      name: 'YouTubeApiError',
      ambiguousPublish: true,
      isTransient: false,
      isAuthError: false
    })

    await expect(
      failingClient.requestRaw(
        'https://upload.example.com/session?upload_id=1',
        { method: 'PUT', body: Buffer.from('abc') },
        { attachAuth: false, ambiguousOnTransportFailure: false }
      )
    ).rejects.toMatchObject({
      name: 'YouTubeApiError',
      ambiguousPublish: false,
      isTransient: true,
      isAuthError: false
    })
  })
})
