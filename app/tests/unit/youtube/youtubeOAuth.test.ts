import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { authorizeYoutubeInBrowser, createPkcePair } from '../../../src/main/youtube/youtubeOAuth'

describe('youtubeOAuth', () => {
  it('creates a valid base64url PKCE verifier (>= 43 chars) and deterministic S256 challenge', () => {
    const first = createPkcePair()
    const second = createPkcePair()

    expect(first.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/)
    expect(first.codeVerifier.length).toBeGreaterThanOrEqual(43)
    expect(second.codeVerifier).not.toBe(first.codeVerifier)

    const expectedChallenge = createHash('sha256').update(first.codeVerifier).digest('base64url')
    expect(first.codeChallenge).toBe(expectedChallenge)
  })

  it('authorizes via loopback PKCE server and exchanges code for tokens without leaking secrets', async () => {
    let capturedAuthUrl: URL | null = null
    let capturedTokenBody: URLSearchParams | null = null
    let capturedTokenUrl = ''

    const credentials = await authorizeYoutubeInBrowser({
      clientId: 'yt-client-id-1',
      clientSecret: 'yt-client-secret-top-secret',
      timeoutMs: 2_000,
      openExternal: async (rawUrl) => {
        capturedAuthUrl = new URL(rawUrl)
        const redirectUri = capturedAuthUrl.searchParams.get('redirect_uri')
        const state = capturedAuthUrl.searchParams.get('state')
        expect(redirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/oauth\/callback$/)
        expect(state).toBeTruthy()
        const callbackResponse = await fetch(`${redirectUri}?code=auth-code&state=${state}`)
        expect(callbackResponse.status).toBe(200)
      },
      fetchImpl: async (input, init) => {
        capturedTokenUrl = input.toString()
        capturedTokenBody = new URLSearchParams(String(init?.body ?? ''))
        return Response.json({
          access_token: 'yt-access-token',
          refresh_token: 'yt-refresh-token',
          expires_in: 3600,
          scope:
            'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.force-ssl https://www.googleapis.com/auth/youtube.readonly'
        })
      }
    })

    expect(capturedAuthUrl).not.toBeNull()
    expect(capturedAuthUrl!.origin + capturedAuthUrl!.pathname).toBe(
      'https://accounts.google.com/o/oauth2/v2/auth'
    )
    expect(capturedAuthUrl!.searchParams.get('client_id')).toBe('yt-client-id-1')
    expect(capturedAuthUrl!.searchParams.get('response_type')).toBe('code')
    expect(capturedAuthUrl!.searchParams.get('code_challenge_method')).toBe('S256')
    expect(capturedAuthUrl!.searchParams.get('access_type')).toBe('offline')
    expect(capturedAuthUrl!.searchParams.get('prompt')).toBe('consent')

    const scopes = (capturedAuthUrl!.searchParams.get('scope') ?? '').split(/\s+/)
    expect(scopes).toEqual(
      expect.arrayContaining([
        'https://www.googleapis.com/auth/youtube.upload',
        'https://www.googleapis.com/auth/youtube.force-ssl',
        'https://www.googleapis.com/auth/youtube.readonly'
      ])
    )

    expect(capturedTokenUrl).toBe('https://oauth2.googleapis.com/token')
    expect(capturedTokenBody).not.toBeNull()
    expect(capturedTokenBody!.get('client_id')).toBe('yt-client-id-1')
    expect(capturedTokenBody!.get('client_secret')).toBe('yt-client-secret-top-secret')
    expect(capturedTokenBody!.get('code')).toBe('auth-code')
    expect(capturedTokenBody!.get('grant_type')).toBe('authorization_code')
    expect(capturedTokenBody!.get('redirect_uri')).toBe(
      capturedAuthUrl!.searchParams.get('redirect_uri')
    )

    const codeVerifier = capturedTokenBody!.get('code_verifier') ?? ''
    expect(codeVerifier.length).toBeGreaterThanOrEqual(43)
    const expectedChallenge = createHash('sha256').update(codeVerifier).digest('base64url')
    expect(capturedAuthUrl!.searchParams.get('code_challenge')).toBe(expectedChallenge)

    expect(credentials.accessToken).toBe('yt-access-token')
    expect(credentials.refreshToken).toBe('yt-refresh-token')
    expect(new Date(credentials.expiresAt).getTime()).toBeGreaterThan(Date.now())
    expect(credentials.grantedScopes).toEqual([
      'https://www.googleapis.com/auth/youtube.upload',
      'https://www.googleapis.com/auth/youtube.force-ssl',
      'https://www.googleapis.com/auth/youtube.readonly'
    ])
  })

  it('closes callback server cleanly when openExternal rejects and redacts clientSecret from error', async () => {
    const secret = 'super-secret-value-999'
    let capturedRedirectUri = ''

    const promise = authorizeYoutubeInBrowser({
      clientId: 'yt-client-id-1',
      clientSecret: secret,
      timeoutMs: 5_000,
      openExternal: async (rawUrl) => {
        capturedRedirectUri = new URL(rawUrl).searchParams.get('redirect_uri') ?? ''
        throw new Error(`Browser failed with client_secret=${secret}`)
      },
      fetchImpl: vi.fn<typeof fetch>()
    })

    let caughtError: Error | null = null
    try {
      await promise
    } catch (error) {
      caughtError = error as Error
    }

    expect(caughtError).not.toBeNull()
    expect(caughtError!.message).not.toContain(secret)
    expect(capturedRedirectUri).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/oauth\/callback$/)
    await expect(fetch(capturedRedirectUri)).rejects.toThrow()
  })

  it('sanitizes token exchange failures without exposing clientSecret or raw tokens', async () => {
    const secret = 'secret-never-leak'
    let caughtError: Error | null = null

    try {
      await authorizeYoutubeInBrowser({
        clientId: 'yt-client-id-1',
        clientSecret: secret,
        timeoutMs: 2_000,
        openExternal: async (rawUrl) => {
          const url = new URL(rawUrl)
          const redirectUri = url.searchParams.get('redirect_uri')!
          const state = url.searchParams.get('state')!
          await fetch(`${redirectUri}?code=auth-code&state=${state}`)
        },
        fetchImpl: async () =>
          Response.json(
            {
              error: 'invalid_client',
              error_description: `Bad client_secret=${secret} access_token=raw-tok refresh_token=raw-ref`
            },
            { status: 401 }
          )
      })
    } catch (error) {
      caughtError = error as Error
    }

    expect(caughtError).not.toBeNull()
    expect(caughtError!.message).not.toContain(secret)
    expect(caughtError!.message).not.toContain('raw-tok')
    expect(caughtError!.message).not.toContain('raw-ref')
  })
})
