import { expect, it } from 'vitest'
import {
  createOAuthState,
  startOAuthCallbackServer,
  validateOAuthCallback
} from '../../../src/main/meta/oauthServer'

it('rejects a callback with a different state', () => {
  expect(() => validateOAuthCallback({ code: 'c', state: 'wrong' }, 'expected')).toThrow(
    'OAuth state mismatch'
  )
})

it('creates an unpredictable state value suitable for OAuth correlation', () => {
  const first = createOAuthState()
  const second = createOAuthState()

  expect(first).toMatch(/^[A-Za-z0-9_-]{43}$/)
  expect(second).not.toBe(first)
})

it('accepts one matching callback on the configured loopback path', async () => {
  const callback = await startOAuthCallbackServer({
    redirectUri: 'http://127.0.0.1:0/oauth/callback',
    expectedState: 'expected',
    timeoutMs: 1_000
  })

  const wrongPath = await fetch(callback.callbackUrl.replace('/oauth/callback', '/wrong'))
  expect(wrongPath.status).toBe(404)

  const response = await fetch(`${callback.callbackUrl}?code=code-123&state=expected`)
  expect(response.status).toBe(200)
  await expect(callback.waitForCode).resolves.toBe('code-123')
})
