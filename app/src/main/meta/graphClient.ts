const SENSITIVE_QUERY_KEYS = ['access_token', 'appsecret_proof', 'client_secret']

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

export function redactMetaUrl(rawUrl: string): string {
  const url = new URL(rawUrl)

  for (const key of SENSITIVE_QUERY_KEYS) {
    if (url.searchParams.has(key)) url.searchParams.set(key, '[REDACTED]')
  }

  return url.toString()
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
        error?: { message?: string }
        debug_info?: { type?: string; message?: string }
      } | null
      const uploadMessage = [details?.debug_info?.type, details?.debug_info?.message]
        .filter((value) => typeof value === 'string' && value.length > 0)
        .join(': ')
      const graphMessage = this.#sanitizeErrorMessage(details?.error?.message || uploadMessage)
      throw new Error(
        `Meta request failed (${response.status}) at ${redactMetaUrl(url.toString())}${graphMessage ? `: ${graphMessage}` : ''}`
      )
    }

    return payload as T
  }

  #sanitizeErrorMessage(message?: string): string {
    if (!message) return ''
    return message.split(this.#accessToken).join('[REDACTED]')
  }
}
