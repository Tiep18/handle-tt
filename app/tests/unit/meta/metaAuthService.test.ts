import { expect, it } from 'vitest'
import { MetaAuthService, META_SCOPES } from '../../../src/main/meta/metaAuthService'

it('uses Device Login and discovers managed Page and Instagram channels', async () => {
  const requests: Array<{ url: string; body: URLSearchParams }> = []
  let pollCount = 0
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = input.toString()
    const body = new URLSearchParams(String(init?.body ?? ''))
    requests.push({ url, body })

    if (url.endsWith('/device/login')) {
      return Response.json({
        code: 'long-device-code',
        user_code: 'ABCD-1234',
        verification_uri: 'https://www.facebook.com/device',
        expires_in: 420,
        interval: 5
      })
    }
    if (url.endsWith('/device/login_status')) {
      pollCount += 1
      if (pollCount === 1) {
        return Response.json(
          { error: { code: 31, error_subcode: 1349174, message: 'Authorization pending' } },
          { status: 400 }
        )
      }
      return Response.json({ access_token: 'user-token', expires_in: 5_183_996 })
    }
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
  let displayedCode = ''
  let sleptFor = 0
  const service = new MetaAuthService(
    { appId: 'app-123', clientToken: 'client-token', graphVersion: 'v26.0' },
    {
      fetchImpl,
      openExternal: async (url) => {
        openedUrl = url
      },
      showDeviceCode: ({ userCode }) => {
        displayedCode = userCode
      },
      sleep: async (milliseconds) => {
        sleptFor += milliseconds
      }
    }
  )

  const connection = await service.connect()

  expect(requests[0].url).toBe('https://graph.facebook.com/v26.0/device/login')
  expect(requests[0].body.get('access_token')).toBe('app-123|client-token')
  expect(requests[0].body.get('scope')).toBe(META_SCOPES)
  expect(openedUrl).toBe('https://www.facebook.com/device?user_code=ABCD-1234')
  expect(displayedCode).toBe('ABCD-1234')
  expect(sleptFor).toBe(5_000)
  expect(requests[1].body.get('code')).toBe('long-device-code')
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

it('stops polling when a Device Login code expires', async () => {
  const fetchImpl: typeof fetch = async (input) => {
    if (input.toString().endsWith('/device/login')) {
      return Response.json({
        code: 'expired-code',
        user_code: 'OLD-CODE',
        verification_uri: 'https://www.facebook.com/device',
        expires_in: 1,
        interval: 5
      })
    }
    return Response.json(
      { error: { code: 463, error_subcode: 1349152, message: 'Activation code expired' } },
      { status: 400 }
    )
  }
  const service = new MetaAuthService(
    { appId: 'app-123', clientToken: 'client-token', graphVersion: 'v26.0' },
    {
      fetchImpl,
      openExternal: async () => undefined,
      sleep: async () => undefined
    }
  )

  await expect(service.connect()).rejects.toThrow('Meta Device Login code expired')
})
