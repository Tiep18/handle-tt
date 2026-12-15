const SENSITIVE_QUERY_KEYS = ['access_token', 'appsecret_proof', 'client_secret']
const AUTH_EXPIRED_PATTERN = /\(#190\)|\bOAuth.*token.*expired\b/i

export interface GraphClientOptions {
  graphVersion: string
  accessToken: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

export interface MetaRequestOptions {
  method?: 'GET' | 'POST' | 'DELETE'
  query?: Record<string, string | number | boolean | undefined>
  json?: unknown
  headers?: HeadersInit
  body?: BodyInit
  authScheme?: 'Bearer' | 'OAuth'
}

export interface PublishedPost {
  remotePostId: string
  permalink?: string
}

export interface PublishedComment {
  remoteCommentId: string
}

export interface MetaApiErrorOptions {
  statusCode?: number
  graphCode?: number
  graphSubcode?: number
  errorType?: string
  isTransient?: boolean
  retryAfterSec?: number
  endpoint: string
  ambiguousPublish?: boolean
  accessToken?: string
  cause?: unknown
}

export function redactMetaUrl(rawUrl: string): string {
  const url = new URL(rawUrl)

  for (const key of SENSITIVE_QUERY_KEYS) {
    if (url.searchParams.has(key)) url.searchParams.set(key, '[REDACTED]')
  }

  return url.toString()
}

function redactAccessToken(text: string, accessToken?: string): string {
  if (!accessToken) return text
  return text.split(accessToken).join('[REDACTED]')
}

function redactEndpoint(endpoint: string, accessToken?: string): string {
  let sanitized = endpoint
  if (/^https?:\/\//i.test(sanitized)) {
    try {
      sanitized = redactMetaUrl(sanitized)
    } catch {
      // Preserve non-parseable strings and still redact raw token below.
    }
  } else if (sanitized.includes('?')) {
    try {
      const url = new URL(sanitized, 'https://graph.facebook.com/')
      for (const key of SENSITIVE_QUERY_KEYS) {
        if (url.searchParams.has(key)) url.searchParams.set(key, '[REDACTED]')
      }
      sanitized = `${url.pathname}${url.search}${url.hash}`
    } catch {
      // Preserve non-parseable strings and still redact raw token below.
    }
  }
  return redactAccessToken(sanitized, accessToken)
}

function redactErrorMessage(message: string, accessToken?: string): string {
  let sanitized = message.replace(/https?:\/\/[^\s"'<>]*\?[^\s"'<>]*[^\s"'<>:.,;)]/g, (match) => {
    try {
      return redactMetaUrl(match)
    } catch {
      return match
    }
  })
  sanitized = sanitized.replace(
    /([?&](?:access_token|appsecret_proof|client_secret)=)([^&\s:;,)]+)/gi,
    (full, prefix: string, value: string) =>
      value === '[REDACTED]' || value === '%5BREDACTED%5D' ? full : `${prefix}[REDACTED]`
  )
  return redactAccessToken(sanitized, accessToken)
}

function parseRetryAfterHeader(headers: Headers): number | undefined {
  const raw = headers.get('retry-after')?.trim()
  if (!raw || !/^\d+$/.test(raw)) return undefined
  const seconds = Number(raw)
  return Number.isSafeInteger(seconds) ? seconds : undefined
}

export class MetaApiError extends Error {
  readonly statusCode?: number
  readonly graphCode?: number
  readonly graphSubcode?: number
  readonly errorType?: string
  readonly isTransient: boolean
  readonly retryAfterSec?: number
  readonly endpoint: string
  readonly ambiguousPublish: boolean

  constructor(message: string, options: MetaApiErrorOptions) {
    super(
      redactErrorMessage(message, options.accessToken),
      options.cause !== undefined ? { cause: options.cause } : undefined
    )
    this.name = 'MetaApiError'
    this.statusCode = options.statusCode
    this.graphCode = options.graphCode
    this.graphSubcode = options.graphSubcode
    this.errorType =
      options.errorType !== undefined
        ? redactAccessToken(options.errorType, options.accessToken)
        : undefined
    this.isTransient = options.isTransient ?? false
    this.retryAfterSec = options.retryAfterSec
    this.endpoint = redactEndpoint(options.endpoint, options.accessToken)
    this.ambiguousPublish = options.ambiguousPublish ?? false
  }
}

/** Returns true when an error indicates an expired or invalid Meta OAuth token. */
export function isMetaAuthError(error: unknown): boolean {
  return (
    (error instanceof MetaApiError && (error.graphCode === 190 || error.statusCode === 401)) ||
    (error instanceof Error && AUTH_EXPIRED_PATTERN.test(error.message))
  )
}

export class GraphClient {
  readonly graphVersion: string
  readonly #accessToken: string
  readonly #fetch: typeof fetch
  readonly #timeoutMs: number

  constructor(options: GraphClientOptions) {
    this.graphVersion = options.graphVersion
    this.#accessToken = options.accessToken
    this.#fetch = options.fetchImpl ?? fetch
    this.#timeoutMs = options.timeoutMs ?? 30_000
  }

  async requestJson<T>(pathOrUrl: string, options: MetaRequestOptions = {}): Promise<T> {
    const url = pathOrUrl.startsWith('http')
      ? new URL(pathOrUrl)
      : new URL(
          `${this.graphVersion}/${pathOrUrl.replace(/^\//, '')}`,
          'https://graph.facebook.com/'
        )

    for (const [key, value] of Object.entries(options.query ?? {})) {
      if (value !== undefined) url.searchParams.set(key, String(value))
    }

    const headers = new Headers(options.headers)
    headers.set('Authorization', `${options.authScheme ?? 'Bearer'} ${this.#accessToken}`)
    let body = options.body
    if (options.json !== undefined) {
      headers.set('Content-Type', 'application/json')
      body = JSON.stringify(options.json)
    }

    const response = await this.#fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body,
      signal: AbortSignal.timeout(this.#timeoutMs),
      ...(body ? { duplex: 'half' } : {})
    } as RequestInit)
    const payload = await response.json().catch(() => null)

    if (!response.ok) {
      const details = payload as {
        error?: {
          message?: unknown
          type?: unknown
          code?: unknown
          error_subcode?: unknown
          is_transient?: unknown
        }
        debug_info?: { type?: unknown; message?: unknown }
      } | null
      const uploadMessage = [details?.debug_info?.type, details?.debug_info?.message]
        .filter((value): value is string => typeof value === 'string' && value.length > 0)
        .join(': ')
      const rawErrorMessage =
        typeof details?.error?.message === 'string' ? details.error.message : undefined
      const graphMessage = this.#sanitizeErrorMessage(rawErrorMessage || uploadMessage)
      const endpoint = redactMetaUrl(url.toString())
      const graphCode =
        typeof details?.error?.code === 'number' && Number.isFinite(details.error.code)
          ? details.error.code
          : undefined
      const graphSubcode =
        typeof details?.error?.error_subcode === 'number' &&
        Number.isFinite(details.error.error_subcode)
          ? details.error.error_subcode
          : undefined
      const errorType =
        typeof details?.error?.type === 'string' && details.error.type.length > 0
          ? details.error.type
          : undefined
      const isTransient = details?.error?.is_transient === true
      const retryAfterSec = parseRetryAfterHeader(response.headers)

      throw new MetaApiError(
        `Meta request failed (${response.status}) at ${endpoint}${graphMessage ? `: ${graphMessage}` : ''}`,
        {
          statusCode: response.status,
          graphCode,
          graphSubcode,
          errorType,
          isTransient,
          retryAfterSec,
          endpoint,
          ambiguousPublish: false,
          accessToken: this.#accessToken
        }
      )
    }

    return payload as T
  }

  #sanitizeErrorMessage(message?: string): string {
    if (!message) return ''
    return redactAccessToken(message, this.#accessToken)
  }
}
