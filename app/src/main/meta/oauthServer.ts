import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

export interface OAuthCallbackQuery {
  code?: string
  state?: string
  error?: string
  errorDescription?: string
}

export interface OAuthCallbackServer {
  callbackUrl: string
  waitForCode: Promise<string>
  close(): Promise<void>
}

export function createOAuthState(): string {
  return randomBytes(32).toString('base64url')
}

export function validateOAuthCallback(
  query: OAuthCallbackQuery,
  expectedState: string
): { code: string } {
  if (query.state !== expectedState) throw new Error('OAuth state mismatch')
  if (query.error) throw new Error(query.errorDescription || query.error)
  if (!query.code) throw new Error('OAuth authorization code missing')

  return { code: query.code }
}

export async function startOAuthCallbackServer(options: {
  redirectUri: string
  expectedState: string
  timeoutMs?: number
  successHtml?: string
}): Promise<OAuthCallbackServer> {
  const redirect = new URL(options.redirectUri)
  if (redirect.protocol !== 'http:' || redirect.hostname !== '127.0.0.1') {
    throw new Error('OAuth redirect must use the 127.0.0.1 loopback address')
  }

  let resolveCode!: (code: string) => void
  let rejectCode!: (error: Error) => void
  let settled = false
  const waitForCode = new Promise<string>((resolve, reject) => {
    resolveCode = resolve
    rejectCode = reject
  })

  const server = createServer((request, response) => {
    const requestUrl = new URL(request.url ?? '/', redirect.origin)
    if (requestUrl.pathname !== redirect.pathname) {
      response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
      response.end('Not found')
      return
    }

    try {
      const { code } = validateOAuthCallback(
        {
          code: requestUrl.searchParams.get('code') ?? undefined,
          state: requestUrl.searchParams.get('state') ?? undefined,
          error: requestUrl.searchParams.get('error') ?? undefined,
          errorDescription: requestUrl.searchParams.get('error_description') ?? undefined
        },
        options.expectedState
      )
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      response.end(
        options.successHtml ??
          '<!doctype html><html><body><p>Connection completed. Return to the application.</p></body></html>'
      )
      settled = true
      resolveCode(code)
    } catch (error) {
      response.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' })
      response.end('OAuth callback rejected')
      settled = true
      rejectCode(error instanceof Error ? error : new Error('OAuth callback rejected'))
    } finally {
      server.close()
    }
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(Number(redirect.port), '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })

  const timeout = setTimeout(
    () => {
      if (settled) return
      settled = true
      server.close()
      rejectCode(new Error('OAuth callback timed out'))
    },
    options.timeoutMs ?? 5 * 60_000
  )
  timeout.unref()
  void waitForCode.then(
    () => clearTimeout(timeout),
    () => clearTimeout(timeout)
  )

  const address = server.address() as AddressInfo
  redirect.port = String(address.port)

  return {
    callbackUrl: redirect.toString(),
    waitForCode,
    close: () =>
      new Promise<void>((resolve, reject) => {
        if (!server.listening) {
          resolve()
          return
        }
        server.close((error) => (error ? reject(error) : resolve()))
      })
  }
}
