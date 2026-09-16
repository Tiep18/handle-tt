import { expect, it } from 'vitest'
import { parseMetaDesktopRedirect } from '../../../src/main/meta/desktopOAuth'

it('extracts a token only from the exact Meta desktop redirect and expected state', () => {
  expect(
    parseMetaDesktopRedirect(
      'https://www.facebook.com/connect/login_success.html#access_token=user-token&state=state-1',
      'https://www.facebook.com/connect/login_success.html',
      'state-1'
    )
  ).toEqual({ status: 'success', accessToken: 'user-token' })
  expect(
    parseMetaDesktopRedirect(
      'https://evil.example/connect/login_success.html#access_token=stolen&state=state-1',
      'https://www.facebook.com/connect/login_success.html',
      'state-1'
    )
  ).toEqual({ status: 'unrelated' })
})

it('rejects a desktop redirect with a mismatched OAuth state', () => {
  expect(
    parseMetaDesktopRedirect(
      'https://www.facebook.com/connect/login_success.html#access_token=user-token&state=wrong',
      'https://www.facebook.com/connect/login_success.html',
      'expected'
    )
  ).toEqual({ status: 'error', message: 'Meta OAuth state mismatch' })
})

it('accepts state in the query when Meta returns the token in the fragment', () => {
  expect(
    parseMetaDesktopRedirect(
      'https://www.facebook.com/connect/login_success.html?state=state-1#access_token=user-token',
      'https://www.facebook.com/connect/login_success.html',
      'state-1'
    )
  ).toEqual({ status: 'success', accessToken: 'user-token' })
})
