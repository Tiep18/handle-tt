import { expect, it } from 'vitest'
import { GraphClient, redactMetaUrl } from '../../../src/main/meta/graphClient'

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
