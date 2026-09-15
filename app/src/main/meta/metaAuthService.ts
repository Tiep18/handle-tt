import { GraphClient } from './graphClient'

export const META_SCOPES = [
  'pages_show_list',
  'pages_manage_posts',
  'pages_read_engagement',
  'pages_manage_engagement',
  'instagram_basic',
  'instagram_content_publish',
  'instagram_manage_comments'
].join(',')

export interface MetaAuthConfig {
  appId: string
  clientToken: string
  graphVersion: string
}

export interface MetaPageConnection {
  id: string
  name: string
  accessToken: string
  tasks: string[]
  instagramAccountId?: string
}

export interface MetaConnection {
  userAccessToken: string
  pages: MetaPageConnection[]
}

interface DeviceCode {
  code: string
  user_code: string
  verification_uri: string
  expires_in: number
  interval: number
}

interface DeviceLoginStatus {
  access_token?: string
  error?: {
    code?: number
    error_subcode?: number
  }
}

interface MetaAuthDependencies {
  fetchImpl?: typeof fetch
  openExternal(url: string): Promise<void>
  showDeviceCode?(code: { userCode: string; verificationUri: string }): void
  sleep?(milliseconds: number): Promise<void>
}

interface AccountsResponse {
  data: Array<{
    id: string
    name: string
    access_token: string
    tasks?: string[]
    instagram_business_account?: { id: string }
  }>
}

const pendingAuthorizationSubcode = 1_349_174
const expiredCodeSubcode = 1_349_152

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds))
}

export class MetaAuthService {
  readonly #config: MetaAuthConfig
  readonly #fetch: typeof fetch
  readonly #openExternal: (url: string) => Promise<void>
  readonly #showDeviceCode: (code: { userCode: string; verificationUri: string }) => void
  readonly #sleep: (milliseconds: number) => Promise<void>

  constructor(config: MetaAuthConfig, dependencies: MetaAuthDependencies) {
    this.#config = config
    this.#fetch = dependencies.fetchImpl ?? fetch
    this.#openExternal = dependencies.openExternal
    this.#showDeviceCode = dependencies.showDeviceCode ?? (() => undefined)
    this.#sleep = dependencies.sleep ?? delay
  }

  async connect(): Promise<MetaConnection> {
    const deviceCode = await this.#requestDeviceCode()
    const verificationUrl = new URL(deviceCode.verification_uri)
    verificationUrl.searchParams.set('user_code', deviceCode.user_code)

    this.#showDeviceCode({
      userCode: deviceCode.user_code,
      verificationUri: deviceCode.verification_uri
    })
    await this.#openExternal(verificationUrl.toString())

    const userAccessToken = await this.#pollForAccessToken(deviceCode)
    const client = new GraphClient({
      graphVersion: this.#config.graphVersion,
      accessToken: userAccessToken,
      fetchImpl: this.#fetch
    })
    const accounts = await client.requestJson<AccountsResponse>('/me/accounts', {
      query: { fields: 'id,name,tasks,access_token,instagram_business_account' }
    })

    return {
      userAccessToken,
      pages: accounts.data.map((page) => ({
        id: page.id,
        name: page.name,
        accessToken: page.access_token,
        tasks: page.tasks ?? [],
        instagramAccountId: page.instagram_business_account?.id
      }))
    }
  }

  async #requestDeviceCode(): Promise<DeviceCode> {
    const payload = await this.#postDeviceEndpoint<DeviceCode>('/device/login', {
      access_token: `${this.#config.appId}|${this.#config.clientToken}`,
      scope: META_SCOPES
    })
    if (
      !payload.code ||
      !payload.user_code ||
      !payload.verification_uri ||
      !Number.isFinite(payload.expires_in) ||
      !Number.isFinite(payload.interval)
    ) {
      throw new Error('Meta Device Login returned an invalid device code')
    }
    return payload
  }

  async #pollForAccessToken(deviceCode: DeviceCode): Promise<string> {
    const deadline = Date.now() + deviceCode.expires_in * 1_000
    while (Date.now() < deadline) {
      const response = await this.#fetch(
        new URL(`${this.#config.graphVersion}/device/login_status`, 'https://graph.facebook.com/'),
        {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            access_token: `${this.#config.appId}|${this.#config.clientToken}`,
            code: deviceCode.code
          }),
          signal: AbortSignal.timeout(30_000)
        }
      )
      const payload = (await response.json().catch(() => null)) as DeviceLoginStatus | null

      if (response.ok && payload?.access_token) return payload.access_token
      if (payload?.error?.error_subcode === expiredCodeSubcode) {
        throw new Error('Meta Device Login code expired')
      }
      if (payload?.error?.error_subcode !== pendingAuthorizationSubcode) {
        throw new Error(`Meta Device Login polling failed (${response.status})`)
      }
      await this.#sleep(Math.max(deviceCode.interval, 5) * 1_000)
    }
    throw new Error('Meta Device Login code expired')
  }

  async #postDeviceEndpoint<T>(path: string, fields: Record<string, string>): Promise<T> {
    const response = await this.#fetch(
      new URL(`${this.#config.graphVersion}${path}`, 'https://graph.facebook.com/'),
      {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams(fields),
        signal: AbortSignal.timeout(30_000)
      }
    )
    const payload = (await response.json().catch(() => null)) as T | null
    if (!response.ok || !payload) {
      throw new Error(`Meta Device Login request failed (${response.status})`)
    }
    return payload
  }
}
