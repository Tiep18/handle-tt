import { expect, it } from 'vitest'
import {
  buildMetaAuthorizationUrl,
  MetaAuthService,
  META_SCOPES
} from '../../../src/main/meta/metaAuthService'

it('builds a Facebook authorization URL with the exact publishing scopes', () => {
  const url = buildMetaAuthorizationUrl({
    appId: 'app-123',
    redirectUri: 'http://127.0.0.1:42813/oauth/callback',
    state: 'state-123',
    graphVersion: 'v26.0'
  })

  expect(url.origin).toBe('https://www.facebook.com')
  expect(url.pathname).toBe('/v26.0/dialog/oauth')
  expect(url.searchParams.get('client_id')).toBe('app-123')
  expect(url.searchParams.get('redirect_uri')).toBe('http://127.0.0.1:42813/oauth/callback')
  expect(url.searchParams.get('state')).toBe('state-123')
  expect(url.searchParams.get('scope')).toBe(META_SCOPES)
})

it('exchanges the callback code and discovers managed Page and Instagram channels', async () => {
  const requests: string[] = []
  const fetchImpl: typeof fetch = async (input) => {
    const url = input.toString()
    requests.push(url)
    if (url.includes('/oauth/access_token')) return Response.json({ access_token: 'user-token' })
    return Response.json({
      data: [
        {
          id: 'page-1',
          name: 'Affiliate Page',
          access_token: 'page-token',
          tasks: ['CREATE_CONTENT', 'MODERATE'],
          instagram_business_account: { id: 'ig-1' }
        }
      ]
    })
  }
  let openedUrl = ''
  let callbackClosed = false
  const service = new MetaAuthService(
    {
      appId: 'app-123',
      appSecret: 'app-secret',
      redirectUri: 'http://127.0.0.1:42813/oauth/callback',
      graphVersion: 'v26.0'
    },
    {
      fetchImpl,
      openExternal: async (url) => {
        openedUrl = url
      },
      callbackServerFactory: async () => ({
        callbackUrl: 'http://127.0.0.1:42813/oauth/callback',
        waitForCode: Promise.resolve('code-123'),
        close: async () => {
          callbackClosed = true
        }
      })
    }
  )

  const connection = await service.connect()

  expect(new URL(openedUrl).pathname).toBe('/v26.0/dialog/oauth')
  expect(connection.pages).toEqual([
    {
      id: 'page-1',
      name: 'Affiliate Page',
      accessToken: 'page-token',
      tasks: ['CREATE_CONTENT', 'MODERATE'],
      instagramAccountId: 'ig-1'
    }
  ])
  expect(requests[0]).toContain('/v26.0/oauth/access_token?')
  expect(requests[1]).toBe(
    'https://graph.facebook.com/v26.0/me/accounts?fields=id%2Cname%2Ctasks%2Caccess_token%2Cinstagram_business_account'
  )
  expect(callbackClosed).toBe(true)
})
