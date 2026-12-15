import { expect, it } from 'vitest'
import {
  buildMetaAuthorizationUrl,
  MetaAuthService,
  META_DESKTOP_REDIRECT_URI
} from '../../../src/main/meta/metaAuthService'

it('builds a Facebook Login for Business desktop authorization URL', () => {
  expect(META_DESKTOP_REDIRECT_URI).toBe('https://localhost:42813/oauth/callback')
  const url = buildMetaAuthorizationUrl({
    appId: 'app-123',
    configId: 'config-123',
    graphVersion: 'v26.0',
    state: 'state-123'
  })

  expect(url.origin).toBe('https://www.facebook.com')
  expect(url.pathname).toBe('/v26.0/dialog/oauth')
  expect(url.searchParams.get('client_id')).toBe('app-123')
  expect(url.searchParams.get('config_id')).toBe('config-123')
  expect(url.searchParams.get('redirect_uri')).toBe(META_DESKTOP_REDIRECT_URI)
  expect(url.searchParams.get('response_type')).toBe('token')
  expect(url.searchParams.get('state')).toBe('state-123')
  expect(url.searchParams.has('scope')).toBe(false)
})

it('authorizes in the desktop window and discovers Page and Instagram channels', async () => {
  let authorizationUrl = ''
  const fetchImpl: typeof fetch = async (input) => {
    const url = new URL(input.toString())
    if (url.pathname.endsWith('/me')) {
      expect(url.searchParams.get('fields')).toBe('id,name')
      return Response.json({ id: 'user-1', name: 'Alice Nguyen' })
    }
    if (url.pathname.endsWith('/me/permissions')) {
      return Response.json({
        data: [
          { permission: 'pages_show_list', status: 'granted' },
          { permission: 'instagram_basic', status: 'declined' }
        ]
      })
    }
    if (url.pathname.endsWith('/me/accounts')) {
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
    return Response.json({ error: { message: 'Unexpected request' } }, { status: 404 })
  }
  const service = new MetaAuthService(
    { appId: 'app-123', configId: 'config-123', graphVersion: 'v26.0' },
    {
      fetchImpl,
      authorize: async ({ url }) => {
        authorizationUrl = url.toString()
        return 'user-token'
      }
    }
  )

  const connection = await service.connect()

  expect(new URL(authorizationUrl).searchParams.get('config_id')).toBe('config-123')
  expect(connection.metaUserId).toBe('user-1')
  expect(connection.metaUserName).toBe('Alice Nguyen')
  expect(connection.grantedPermissions).toEqual(['pages_show_list'])
  expect(connection.declinedPermissions).toEqual(['instagram_basic'])
  expect(connection.pages).toEqual([
    {
      id: 'page-1',
      name: 'Affiliate Page',
      accessToken: 'page-token',
      tasks: ['CREATE_CONTENT', 'MODERATE'],
      instagramAccountId: 'ig-1'
    }
  ])
})

it('discovers Pages owned by a Business Portfolio when me/accounts is empty', async () => {
  const requestedPaths: string[] = []
  const fetchImpl: typeof fetch = async (input) => {
    const url = new URL(input.toString())
    requestedPaths.push(url.pathname)

    if (url.pathname.endsWith('/me')) {
      return Response.json({ id: 'user-1', name: 'Alice Nguyen' })
    }
    if (url.pathname.endsWith('/me/permissions')) {
      return Response.json({
        data: [
          { permission: 'pages_show_list', status: 'granted' },
          { permission: 'business_management', status: 'granted' }
        ]
      })
    }
    if (url.pathname.endsWith('/me/accounts')) return Response.json({ data: [] })
    if (url.pathname.endsWith('/me/businesses')) {
      return Response.json({ data: [{ id: 'business-1', name: 'Affiliate Business' }] })
    }
    if (url.pathname.endsWith('/business-1/owned_pages')) {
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
    return Response.json({ error: { message: 'Unexpected request' } }, { status: 404 })
  }
  const service = new MetaAuthService(
    { appId: 'app-123', configId: 'config-123', graphVersion: 'v26.0' },
    { fetchImpl, authorize: async () => 'user-token' }
  )

  const connection = await service.connect()

  expect(connection.metaUserId).toBe('user-1')
  expect(connection.metaUserName).toBe('Alice Nguyen')
  expect(requestedPaths).toContain('/v26.0/me/businesses')
  expect(requestedPaths).toContain('/v26.0/business-1/owned_pages')
  expect(connection.pages).toEqual([
    {
      id: 'page-1',
      name: 'Affiliate Page',
      accessToken: 'page-token',
      tasks: ['CREATE_CONTENT', 'MODERATE'],
      instagramAccountId: 'ig-1'
    }
  ])
})
