import { expect, it } from 'vitest'
import { GraphClient, MetaApiError, redactMetaUrl } from '../../../src/main/meta/graphClient'

it('reports the upload validation error with its token redacted', async () => {
  const client = new GraphClient({
    graphVersion: 'v26.0',
    accessToken: 'secret-token',
    fetchImpl: async () =>
      Response.json(
        { debug_info: { type: 'ParameterValidationError', message: 'Bad header secret-token' } },
        { status: 400 }
      )
  })

  await expect(client.requestJson('/upload')).rejects.toThrow(
    'ParameterValidationError: Bad header [REDACTED]'
  )
})

it('redacts access tokens from diagnostic URLs', () => {
  expect(redactMetaUrl('https://graph.facebook.com/me?access_token=secret')).toBe(
    'https://graph.facebook.com/me?access_token=%5BREDACTED%5D'
  )
})

it('uses a bearer header without putting the token in the Graph URL', async () => {
  let observedUrl = ''
  let observedAuthorization = ''
  const fetchImpl: typeof fetch = async (input, init) => {
    observedUrl = input.toString()
    observedAuthorization = new Headers(init?.headers).get('authorization') ?? ''
    return Response.json({ id: 'page-1' })
  }
  const client = new GraphClient({
    graphVersion: 'v26.0',
    accessToken: 'secret-token',
    fetchImpl
  })

  const result = await client.requestJson<{ id: string }>('/me', {
    query: { fields: 'id' }
  })

  expect(result).toEqual({ id: 'page-1' })
  expect(observedUrl).toBe('https://graph.facebook.com/v26.0/me?fields=id')
  expect(observedAuthorization).toBe('Bearer secret-token')
})

it('throws structured MetaApiError with parsed Graph fields, Retry-After, and redacted message', async () => {
  const client = new GraphClient({
    graphVersion: 'v26.0',
    accessToken: 'secret-token',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          error: {
            message: 'Rate limit secret-token',
            type: 'OAuthException',
            code: 4,
            error_subcode: 123,
            is_transient: true
          }
        }),
        {
          status: 429,
          headers: { 'Retry-After': '120', 'Content-Type': 'application/json' }
        }
      )
  })

  let caught: unknown
  try {
    await client.requestJson('/me/videos?access_token=secret-token')
  } catch (error) {
    caught = error
  }

  expect(caught).toBeInstanceOf(MetaApiError)
  expect(caught).toBeInstanceOf(Error)
  const metaError = caught as MetaApiError
  expect(metaError.name).toBe('MetaApiError')
  expect(metaError.statusCode).toBe(429)
  expect(metaError.graphCode).toBe(4)
  expect(metaError.graphSubcode).toBe(123)
  expect(metaError.errorType).toBe('OAuthException')
  expect(metaError.isTransient).toBe(true)
  expect(metaError.retryAfterSec).toBe(120)
  expect(metaError.ambiguousPublish).toBe(false)
  expect(metaError.endpoint).toBe(
    'https://graph.facebook.com/v26.0/me/videos?access_token=%5BREDACTED%5D'
  )
  expect(metaError.message).toBe(
    'Meta request failed (429) at https://graph.facebook.com/v26.0/me/videos?access_token=%5BREDACTED%5D: Rate limit [REDACTED]'
  )
  expect(metaError.message).not.toContain('secret-token')
})

it('ignores non-numeric Retry-After headers and redacts tokens constructed directly in MetaApiError', async () => {
  const client = new GraphClient({
    graphVersion: 'v26.0',
    accessToken: 'secret-token',
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: { message: 'Temporary failure', code: 2 } }), {
        status: 503,
        headers: { 'Retry-After': 'Wed, 21 Oct 2026 07:28:00 GMT' }
      })
  })

  await expect(client.requestJson('/me')).rejects.toMatchObject({
    name: 'MetaApiError',
    statusCode: 503,
    graphCode: 2,
    isTransient: false,
    retryAfterSec: undefined,
    ambiguousPublish: false
  })

  const direct = new MetaApiError(
    'Failed at https://graph.facebook.com/me?access_token=raw-secret with raw-token',
    {
      endpoint: 'https://graph.facebook.com/me?access_token=raw-secret&client_secret=cs',
      accessToken: 'raw-token'
    }
  )
  expect(direct.endpoint).toBe(
    'https://graph.facebook.com/me?access_token=%5BREDACTED%5D&client_secret=%5BREDACTED%5D'
  )
  expect(direct.message).toBe(
    'Failed at https://graph.facebook.com/me?access_token=%5BREDACTED%5D with [REDACTED]'
  )
})
