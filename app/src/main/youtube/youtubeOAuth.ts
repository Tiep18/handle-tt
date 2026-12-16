import { createHash, randomBytes } from 'node:crypto'
import { shell } from 'electron'
import { redactSecrets } from '../import/importQueue'
import { createOAuthState, startOAuthCallbackServer } from '../meta/oauthServer'

export const YOUTUBE_OAUTH_SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.force-ssl',
  'https://www.googleapis.com/auth/youtube.readonly'
] as const

const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth'
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'
const YOUTUBE_CALLBACK_REDIRECT_URI = 'http://127.0.0.1:0/oauth/callback'
const DEFAULT_YOUTUBE_SUCCESS_HTML =
  '<!doctype html><html><body><p>Kết nối YouTube hoàn tất. Bạn có thể đóng tab này và quay lại ứng dụng.</p></body></html>'

export interface YoutubeOAuthCredentials {
  accessToken: string
  refreshToken: string | null
  expiresAt: string
  grantedScopes: string[]
}

export interface AuthorizeYoutubeInBrowserOptions {
  clientId: string
  clientSecret: string
  openExternal?: (url: string) => Promise<void>
  fetchImpl?: typeof fetch
  timeoutMs?: number
  successHtml?: string
}

/** Strips known secret literals and token patterns before surfacing OAuth errors. */
export function sanitizeOAuthError(error: unknown, secrets: ReadonlyArray<string>): string {
  let message = error instanceof Error ? error.message : String(error ?? 'OAuth error')
  for (const secret of secrets) {
    if (secret) {
      message = message.split(secret).join('[REDACTED]')
    }
  }
  return redactSecrets(message)
}

/** Generates a PKCE code_verifier and its deterministic S256 code_challenge. */
export function createPkcePair(): { codeVerifier: string; codeChallenge: string } {
  const codeVerifier = randomBytes(64).toString('base64url')
  const codeChallenge = createHash('sha256').update(codeVerifier).digest('base64url')
  return { codeVerifier, codeChallenge }
}

/** Runs Google Desktop OAuth PKCE via the system browser and a loopback callback server. */
export async function authorizeYoutubeInBrowser(
  options: AuthorizeYoutubeInBrowserOptions
): Promise<YoutubeOAuthCredentials> {
  const clientId = options.clientId.trim()
  const clientSecret = options.clientSecret.trim()
  if (!clientId || !clientSecret) {
    throw new Error('Thiếu YouTube OAuth Client ID hoặc Client Secret.')
  }

  const expectedState = createOAuthState()
  const { codeVerifier, codeChallenge } = createPkcePair()
  const callback = await startOAuthCallbackServer({
    redirectUri: YOUTUBE_CALLBACK_REDIRECT_URI,
    expectedState,
    timeoutMs: options.timeoutMs,
    successHtml: options.successHtml ?? DEFAULT_YOUTUBE_SUCCESS_HTML
  })
  // Prevent Node unhandledRejection if callback rejects while openExternal is still settling.
  void callback.waitForCode.catch(() => undefined)

  const authUrl = new URL(GOOGLE_AUTH_ENDPOINT)
  authUrl.searchParams.set('client_id', clientId)
  authUrl.searchParams.set('redirect_uri', callback.callbackUrl)
  authUrl.searchParams.set('response_type', 'code')
  authUrl.searchParams.set('scope', YOUTUBE_OAUTH_SCOPES.join(' '))
  authUrl.searchParams.set('state', expectedState)
  authUrl.searchParams.set('code_challenge', codeChallenge)
  authUrl.searchParams.set('code_challenge_method', 'S256')
  authUrl.searchParams.set('access_type', 'offline')
  authUrl.searchParams.set('prompt', 'consent')

  const openExternal = options.openExternal ?? ((url: string) => shell.openExternal(url))
  let code: string
  try {
    await openExternal(authUrl.toString())
    code = await callback.waitForCode
  } catch (error) {
    await callback.close().catch(() => undefined)
    throw new Error(sanitizeOAuthError(error, [clientSecret]))
  }
  await callback.close().catch(() => undefined)

  const fetchImpl = options.fetchImpl ?? fetch
  const tokenBody = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    code,
    code_verifier: codeVerifier,
    redirect_uri: callback.callbackUrl,
    grant_type: 'authorization_code'
  })

  let response: Response
  try {
    response = await fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: tokenBody.toString()
    })
  } catch (error) {
    throw new Error(
      `Không thể kết nối Google OAuth để đổi token: ${sanitizeOAuthError(error, [clientSecret])}`
    )
  }

  const payload = (await response.json().catch(() => null)) as {
    access_token?: unknown
    refresh_token?: unknown
    expires_in?: unknown
    scope?: unknown
    error?: unknown
    error_description?: unknown
  } | null

  if (!response.ok) {
    const rawReason =
      typeof payload?.error_description === 'string'
        ? payload.error_description
        : typeof payload?.error === 'string'
          ? payload.error
          : ''
    const safeReason = rawReason ? sanitizeOAuthError(rawReason, [clientSecret]) : ''
    throw new Error(
      `Google OAuth trả về lỗi (${response.status})${safeReason ? `: ${safeReason}` : ''}.`
    )
  }

  const accessToken = typeof payload?.access_token === 'string' ? payload.access_token.trim() : ''
  if (!accessToken) {
    throw new Error('Google OAuth không trả về access token.')
  }

  const refreshToken =
    typeof payload?.refresh_token === 'string' && payload.refresh_token.trim()
      ? payload.refresh_token.trim()
      : null
  const expiresInSec =
    typeof payload?.expires_in === 'number' &&
    Number.isFinite(payload.expires_in) &&
    payload.expires_in > 0
      ? payload.expires_in
      : 3600
  const expiresAt = new Date(Date.now() + expiresInSec * 1000).toISOString()
  const grantedScopes =
    typeof payload?.scope === 'string'
      ? payload.scope
          .split(/\s+/)
          .map((item) => item.trim())
          .filter(Boolean)
      : []

  return {
    accessToken,
    refreshToken,
    expiresAt,
    grantedScopes
  }
}
