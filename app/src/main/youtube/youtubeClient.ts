import { redactSecrets } from '../import/importQueue'

const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'
const PROACTIVE_REFRESH_WINDOW_MS = 60_000
const DEFAULT_TIMEOUT_MS = 30_000

const SENSITIVE_QUERY_KEYS = new Set([
  'access_token',
  'refresh_token',
  'client_secret',
  'accesstoken',
  'refreshtoken',
  'clientsecret'
])

const QUOTA_REASONS = new Set(['quotaExceeded', 'dailyLimitExceeded', 'uploadLimitExceeded'])
const TRANSIENT_REASONS = new Set(['rateLimitExceeded', 'backendError', 'internalError'])
const AUTH_REASONS = new Set([
  'authError',
  'invalid_grant',
  'invalid_client',
  'unauthorized_client',
  'expired',
  'invalidCredentials'
])

export interface YouTubeClientTokenState {
  clientId: string
  clientSecret: string
  accessToken: string
  refreshToken: string
  expiresAt: string
}

export interface YouTubeClientOptions {
  tokens: YouTubeClientTokenState
  fetchImpl?: typeof fetch
  timeoutMs?: number
  now?: () => number
  onTokenRefreshed?: (next: YouTubeClientTokenState) => void | Promise<void>
}

export interface YouTubeRawRequestOptions {
  ambiguousOnTransportFailure?: boolean
  acceptedStatuses?: number[]
  attachAuth?: boolean
}

export interface YouTubeApiErrorOptions {
  statusCode?: number
  reason?: string
  isAuthError?: boolean
  isQuotaError?: boolean
  isTransient?: boolean
  retryAfterSec?: number
  ambiguousPublish?: boolean
  endpoint: string
  secrets?: ReadonlyArray<string>
  cause?: unknown
}

function redactYoutubeUrl(rawUrl: string): string {
  const url = new URL(rawUrl)
  for (const key of Array.from(url.searchParams.keys())) {
    if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
      url.searchParams.set(key, '[REDACTED]')
    }
  }
  return url.toString()
}

function scrubLiteralSecrets(text: string, secrets?: ReadonlyArray<string>): string {
  if (!secrets || secrets.length === 0) return text
  const unique = Array.from(new Set(secrets.filter((value) => value.length > 0))).sort(
    (a, b) => b.length - a.length
  )
  let result = text
  for (const secret of unique) {
    result = result.split(secret).join('[REDACTED]')
  }
  return result
}

function scrubTokenPatterns(text: string, preserveEncodedPlaceholder = false): string {
  let sanitized = text.replace(
    /([?&]|\b)(access_token|refresh_token|client_secret|accessToken|refreshToken|clientSecret)\s*[:=]\s*([^\s"',;)}&]+)/gi,
    (full, prefix: string, key: string, value: string) => {
      if (value === '[REDACTED]' || (preserveEncodedPlaceholder && value === '%5BREDACTED%5D')) {
        return full
      }
      const separator = full.includes('=') ? '=' : ': '
      return `${prefix}${key}${separator}[REDACTED]`
    }
  )

  sanitized = sanitized.replace(
    /("(?:access_token|refresh_token|client_secret|accessToken|refreshToken|clientSecret)"\s*:\s*")([^"]+)(")/gi,
    '$1[REDACTED]$3'
  )

  if (!preserveEncodedPlaceholder) {
    sanitized = redactSecrets(sanitized)
  } else {
    sanitized = sanitized.replace(/\b(Bearer|OAuth)\s+([^\s"')]+)/gi, '$1 [REDACTED]')
  }

  return sanitized
}

function redactYoutubeEndpoint(endpoint: string, secrets?: ReadonlyArray<string>): string {
  let sanitized = endpoint
  if (/^https?:\/\//i.test(sanitized)) {
    try {
      sanitized = redactYoutubeUrl(sanitized)
    } catch {
      // Preserve non-parseable strings and still scrub patterns/secrets below.
    }
  } else if (sanitized.includes('?')) {
    try {
      const url = new URL(sanitized, 'https://www.googleapis.com/')
      for (const key of Array.from(url.searchParams.keys())) {
        if (SENSITIVE_QUERY_KEYS.has(key.toLowerCase())) {
          url.searchParams.set(key, '[REDACTED]')
        }
      }
      sanitized = `${url.pathname}${url.search}${url.hash}`
    } catch {
      // Preserve non-parseable strings and still scrub patterns/secrets below.
    }
  }

  sanitized = scrubTokenPatterns(sanitized, true)
  return scrubLiteralSecrets(sanitized, secrets)
}

function redactYoutubeMessage(message: string, secrets?: ReadonlyArray<string>): string {
  let sanitized = message.replace(/https?:\/\/[^\s"'<>]*\?[^\s"'<>]*[^\s"'<>:.,;)]/g, (match) => {
    try {
      return redactYoutubeUrl(match)
    } catch {
      return match
    }
  })

  sanitized = scrubTokenPatterns(sanitized, true)
  return scrubLiteralSecrets(sanitized, secrets)
}

function parseRetryAfterHeader(headers: Headers): number | undefined {
  const raw = headers.get('retry-after')?.trim()
  if (!raw || !/^\d+$/.test(raw)) return undefined
  const seconds = Number(raw)
  return Number.isSafeInteger(seconds) ? seconds : undefined
}

interface ParsedGoogleError {
  reason?: string
  detail?: string
}

function parseGoogleErrorPayload(rawText: string): ParsedGoogleError {
  if (!rawText.trim()) return {}

  let parsed: unknown = null
  try {
    parsed = JSON.parse(rawText)
  } catch {
    return { detail: rawText.trim().slice(0, 400) }
  }

  if (!parsed || typeof parsed !== 'object') {
    return {}
  }

  const record = parsed as {
    error?:
      | string
      | {
          message?: unknown
          status?: unknown
          errors?: Array<{ reason?: unknown; message?: unknown }>
        }
    error_description?: unknown
  }

  if (typeof record.error === 'string') {
    const reason = record.error.trim() || undefined
    const detail =
      typeof record.error_description === 'string' && record.error_description.trim()
        ? record.error_description.trim()
        : reason
    return { reason, detail }
  }

  if (record.error && typeof record.error === 'object') {
    const firstErr = Array.isArray(record.error.errors) ? record.error.errors[0] : undefined
    const reason =
      typeof firstErr?.reason === 'string' && firstErr.reason.trim()
        ? firstErr.reason.trim()
        : undefined
    const rawDetail =
      typeof record.error.message === 'string' && record.error.message.trim()
        ? record.error.message.trim()
        : typeof firstErr?.message === 'string' && firstErr.message.trim()
          ? firstErr.message.trim()
          : typeof record.error.status === 'string' && record.error.status.trim()
            ? record.error.status.trim()
            : undefined
    return { reason, detail: rawDetail }
  }

  return {}
}

function buildSignal(timeoutMs: number, callerSignal?: AbortSignal | null): AbortSignal {
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  return callerSignal ? AbortSignal.any([callerSignal, timeoutSignal]) : timeoutSignal
}

export class YouTubeApiError extends Error {
  readonly statusCode?: number
  readonly reason?: string
  readonly isAuthError: boolean
  readonly isQuotaError: boolean
  readonly isTransient: boolean
  readonly retryAfterSec?: number
  readonly ambiguousPublish: boolean
  readonly endpoint: string

  constructor(message: string, options: YouTubeApiErrorOptions) {
    super(
      redactYoutubeMessage(message, options.secrets),
      options.cause !== undefined ? { cause: options.cause } : undefined
    )
    this.name = 'YouTubeApiError'
    this.statusCode = options.statusCode
    this.reason =
      options.reason !== undefined
        ? redactYoutubeMessage(options.reason, options.secrets)
        : undefined
    this.isAuthError = options.isAuthError ?? false
    this.isQuotaError = options.isQuotaError ?? false
    this.isTransient = options.isTransient ?? false
    this.retryAfterSec = options.retryAfterSec
    this.ambiguousPublish = options.ambiguousPublish ?? false
    this.endpoint = redactYoutubeEndpoint(options.endpoint, options.secrets)
  }
}

export class YouTubeClient {
  #tokens: YouTubeClientTokenState
  readonly #fetch: typeof fetch
  readonly #timeoutMs: number
  readonly #now: () => number
  readonly #onTokenRefreshed?: (next: YouTubeClientTokenState) => void | Promise<void>
  readonly #knownSecrets = new Set<string>()
  #refreshing: Promise<YouTubeClientTokenState> | null = null

  constructor(options: YouTubeClientOptions) {
    this.#tokens = { ...options.tokens }
    this.#recordTokenSecrets(this.#tokens)
    this.#fetch = options.fetchImpl ?? fetch
    this.#timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.#now = options.now ?? (() => Date.now())
    this.#onTokenRefreshed = options.onTokenRefreshed
  }

  /** Refreshes the OAuth access token once, deduplicating concurrent refresh calls. */
  async refreshAccessToken(): Promise<YouTubeClientTokenState> {
    if (this.#refreshing) {
      return this.#refreshing
    }
    this.#refreshing = this.#performTokenRefresh().finally(() => {
      this.#refreshing = null
    })
    return this.#refreshing
  }

  /** Sends an HTTP request and parses the JSON response using YouTube error semantics. */
  async requestJson<T>(url: string, init?: RequestInit): Promise<T> {
    const response = await this.requestRaw(url, init)
    let rawText: string
    try {
      rawText = await response.text()
    } catch (error) {
      const detail = error instanceof Error ? error.message || error.name : String(error)
      throw new YouTubeApiError(`Không thể đọc phản hồi JSON từ YouTube: ${detail}`, {
        statusCode: response.status,
        isTransient: true,
        ambiguousPublish: false,
        endpoint: url,
        secrets: this.#secretsList(),
        cause: error
      })
    }

    if (!rawText.trim()) {
      return undefined as T
    }

    try {
      return JSON.parse(rawText) as T
    } catch (error) {
      const detail = error instanceof Error ? error.message || error.name : String(error)
      throw new YouTubeApiError(`Phản hồi JSON từ YouTube không hợp lệ: ${detail}`, {
        statusCode: response.status,
        isTransient: false,
        ambiguousPublish: false,
        endpoint: url,
        secrets: this.#secretsList(),
        cause: error
      })
    }
  }

  /** Sends an HTTP request with automatic token refresh and structured YouTubeApiError mapping. */
  async requestRaw(
    url: string,
    init?: RequestInit,
    opts?: YouTubeRawRequestOptions
  ): Promise<Response> {
    const attachAuth = opts?.attachAuth ?? true
    const acceptedStatuses = opts?.acceptedStatuses
    const ambiguousOnTransportFailure = opts?.ambiguousOnTransportFailure ?? false

    if (attachAuth && this.#isTokenExpiringSoon()) {
      await this.refreshAccessToken()
    }

    const initialToken = this.#tokens.accessToken
    let response = await this.#sendRawRequest(url, init, attachAuth, ambiguousOnTransportFailure)

    if (attachAuth && response.status === 401) {
      await response.body?.cancel().catch(() => undefined)
      if (this.#tokens.accessToken === initialToken) {
        await this.refreshAccessToken()
      }
      response = await this.#sendRawRequest(url, init, attachAuth, ambiguousOnTransportFailure)
    }

    const accepted = acceptedStatuses ? acceptedStatuses.includes(response.status) : response.ok
    if (accepted) {
      return response
    }

    const rawText = await response.text().catch(() => '')
    throw this.#buildHttpApiError(url, response.status, response.headers, rawText)
  }

  #recordTokenSecrets(tokens: YouTubeClientTokenState): void {
    if (tokens.clientSecret) this.#knownSecrets.add(tokens.clientSecret)
    if (tokens.accessToken) this.#knownSecrets.add(tokens.accessToken)
    if (tokens.refreshToken) this.#knownSecrets.add(tokens.refreshToken)
  }

  #secretsList(): string[] {
    return Array.from(this.#knownSecrets)
  }

  #isTokenExpiringSoon(): boolean {
    if (!this.#tokens.accessToken.trim()) return true
    const expiresAtMs = Date.parse(this.#tokens.expiresAt)
    if (!Number.isFinite(expiresAtMs)) return true
    return expiresAtMs - this.#now() < PROACTIVE_REFRESH_WINDOW_MS
  }

  async #sendRawRequest(
    url: string,
    init: RequestInit | undefined,
    attachAuth: boolean,
    ambiguousOnTransportFailure: boolean
  ): Promise<Response> {
    const headers = new Headers(init?.headers)
    if (attachAuth) {
      headers.set('Authorization', `Bearer ${this.#tokens.accessToken}`)
    }

    const requestInit: RequestInit & { duplex?: 'half' } = {
      ...init,
      headers,
      signal: buildSignal(this.#timeoutMs, init?.signal),
      ...(init?.body !== undefined && init?.body !== null ? { duplex: 'half' } : {})
    }

    try {
      return await this.#fetch(url, requestInit)
    } catch (error) {
      const detail = error instanceof Error ? error.message || error.name : String(error)
      throw new YouTubeApiError(
        `YouTube transport failure at ${redactYoutubeEndpoint(url, this.#secretsList())}: ${detail}`,
        {
          isAuthError: false,
          isQuotaError: false,
          isTransient: !ambiguousOnTransportFailure,
          ambiguousPublish: ambiguousOnTransportFailure,
          endpoint: url,
          secrets: this.#secretsList(),
          cause: error
        }
      )
    }
  }

  #buildHttpApiError(
    url: string,
    statusCode: number,
    headers: Headers,
    rawText: string
  ): YouTubeApiError {
    const { reason, detail } = parseGoogleErrorPayload(rawText)
    const isQuotaError = reason !== undefined && QUOTA_REASONS.has(reason)
    const isAuthError = statusCode === 401 || (reason !== undefined && AUTH_REASONS.has(reason))
    const isTransient =
      !isQuotaError &&
      !isAuthError &&
      (statusCode === 429 ||
        statusCode >= 500 ||
        (reason !== undefined && TRANSIENT_REASONS.has(reason)))
    const retryAfterSec = parseRetryAfterHeader(headers)
    const cleanEndpoint = redactYoutubeEndpoint(url, this.#secretsList())

    return new YouTubeApiError(
      `YouTube API request failed (${statusCode}) at ${cleanEndpoint}${detail ? `: ${detail}` : ''}`,
      {
        statusCode,
        reason,
        isAuthError,
        isQuotaError,
        isTransient,
        retryAfterSec,
        ambiguousPublish: false,
        endpoint: url,
        secrets: this.#secretsList()
      }
    )
  }

  async #performTokenRefresh(): Promise<YouTubeClientTokenState> {
    const clientId = this.#tokens.clientId.trim()
    const clientSecret = this.#tokens.clientSecret.trim()
    const refreshToken = this.#tokens.refreshToken.trim()

    if (!clientId || !clientSecret || !refreshToken) {
      throw new YouTubeApiError(
        'Thiếu thông tin Google OAuth (clientId, clientSecret hoặc refreshToken) để làm mới token.',
        {
          statusCode: 401,
          reason: 'invalid_grant',
          isAuthError: true,
          isQuotaError: false,
          isTransient: false,
          ambiguousPublish: false,
          endpoint: GOOGLE_TOKEN_ENDPOINT,
          secrets: this.#secretsList()
        }
      )
    }

    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token'
    })

    let response: Response
    try {
      response = await this.#fetch(GOOGLE_TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: AbortSignal.timeout(this.#timeoutMs)
      })
    } catch (error) {
      const detail = error instanceof Error ? error.message || error.name : String(error)
      throw new YouTubeApiError(`Không thể kết nối Google OAuth để làm mới token: ${detail}`, {
        isAuthError: false,
        isQuotaError: false,
        isTransient: true,
        ambiguousPublish: false,
        endpoint: GOOGLE_TOKEN_ENDPOINT,
        secrets: this.#secretsList(),
        cause: error
      })
    }

    const rawText = await response.text().catch(() => '')

    if (!response.ok) {
      const { reason, detail } = parseGoogleErrorPayload(rawText)
      const isAuthError =
        response.status === 400 ||
        response.status === 401 ||
        (reason !== undefined && AUTH_REASONS.has(reason))
      const isTransient = !isAuthError && (response.status === 429 || response.status >= 500)
      const retryAfterSec = parseRetryAfterHeader(response.headers)

      throw new YouTubeApiError(
        `Google OAuth token refresh failed (${response.status})${detail ? `: ${detail}` : ''}`,
        {
          statusCode: response.status,
          reason,
          isAuthError,
          isQuotaError: false,
          isTransient,
          retryAfterSec,
          ambiguousPublish: false,
          endpoint: GOOGLE_TOKEN_ENDPOINT,
          secrets: this.#secretsList()
        }
      )
    }

    interface TokenRefreshPayload {
      access_token?: unknown
      refresh_token?: unknown
      expires_in?: unknown
    }
    let payload: TokenRefreshPayload | null = null
    try {
      payload = rawText.trim() ? (JSON.parse(rawText) as TokenRefreshPayload) : null
    } catch (error) {
      const detail = error instanceof Error ? error.message || error.name : String(error)
      throw new YouTubeApiError(`Phản hồi Google OAuth token refresh không hợp lệ: ${detail}`, {
        statusCode: response.status,
        isAuthError: false,
        isQuotaError: false,
        isTransient: true,
        ambiguousPublish: false,
        endpoint: GOOGLE_TOKEN_ENDPOINT,
        secrets: this.#secretsList(),
        cause: error
      })
    }

    const nextAccessToken =
      typeof payload?.access_token === 'string' ? payload.access_token.trim() : ''
    if (!nextAccessToken) {
      throw new YouTubeApiError('Google OAuth không trả về access token khi làm mới.', {
        statusCode: response.status,
        reason: 'invalid_grant',
        isAuthError: true,
        isQuotaError: false,
        isTransient: false,
        ambiguousPublish: false,
        endpoint: GOOGLE_TOKEN_ENDPOINT,
        secrets: this.#secretsList()
      })
    }

    const nextRefreshToken =
      typeof payload?.refresh_token === 'string' && payload.refresh_token.trim()
        ? payload.refresh_token.trim()
        : refreshToken
    const expiresInSec =
      typeof payload?.expires_in === 'number' &&
      Number.isFinite(payload.expires_in) &&
      payload.expires_in > 0
        ? payload.expires_in
        : 3600
    const nextExpiresAt = new Date(this.#now() + expiresInSec * 1000).toISOString()

    const nextTokens: YouTubeClientTokenState = {
      clientId,
      clientSecret,
      accessToken: nextAccessToken,
      refreshToken: nextRefreshToken,
      expiresAt: nextExpiresAt
    }

    this.#tokens = nextTokens
    this.#recordTokenSecrets(nextTokens)

    await this.#onTokenRefreshed?.({ ...nextTokens })
    return { ...nextTokens }
  }
}
