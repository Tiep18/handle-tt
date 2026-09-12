import { GraphClient } from './graphClient'
import { createOAuthState, startOAuthCallbackServer, type OAuthCallbackServer } from './oauthServer'

export const META_SCOPES = [
  'pages_show_list',
  'pages_manage_posts',
  'pages_read_engagement',
  'pages_manage_engagement',
  'instagram_basic',
  'instagram_content_publish',
  'instagram_manage_comments'
].join(',')

export function buildMetaAuthorizationUrl(options: {
  appId: string
  redirectUri: string
  state: string
  graphVersion: string
}): URL {
  const url = new URL(`https://www.facebook.com/${options.graphVersion}/dialog/oauth`)
  url.searchParams.set('client_id', options.appId)
  url.searchParams.set('redirect_uri', options.redirectUri)
  url.searchParams.set('state', options.state)
  url.searchParams.set('response_type', 'code')
  url.searchParams.set('scope', META_SCOPES)
  return url
}

export interface MetaAuthConfig {
  appId: string
  appSecret: string
  redirectUri: string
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

interface MetaAuthDependencies {
  fetchImpl?: typeof fetch
  openExternal(url: string): Promise<void>
  callbackServerFactory?: typeof startOAuthCallbackServer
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

export class MetaAuthService {
  readonly #config: MetaAuthConfig
  readonly #fetch: typeof fetch
  readonly #openExternal: (url: string) => Promise<void>
  readonly #callbackServerFactory: (options: {
    redirectUri: string
    expectedState: string
    timeoutMs?: number
  }) => Promise<OAuthCallbackServer>

  constructor(config: MetaAuthConfig, dependencies: MetaAuthDependencies) {
    this.#config = config
    this.#fetch = dependencies.fetchImpl ?? fetch
    this.#openExternal = dependencies.openExternal
    this.#callbackServerFactory = dependencies.callbackServerFactory ?? startOAuthCallbackServer
  }

  async connect(): Promise<MetaConnection> {
    const state = createOAuthState()
    const callback = await this.#callbackServerFactory({
      redirectUri: this.#config.redirectUri,
      expectedState: state,
      timeoutMs: 5 * 60_000
    })
    const authorizationUrl = buildMetaAuthorizationUrl({
      appId: this.#config.appId,
      redirectUri: callback.callbackUrl,
      state,
      graphVersion: this.#config.graphVersion
    })

    try {
      await this.#openExternal(authorizationUrl.toString())
      const code = await callback.waitForCode
      const userAccessToken = await this.#exchangeCode(code, callback.callbackUrl)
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
    } finally {
      await callback.close()
    }
  }

  async #exchangeCode(code: string, redirectUri: string): Promise<string> {
    const url = new URL(
      `${this.#config.graphVersion}/oauth/access_token`,
      'https://graph.facebook.com/'
    )
    url.searchParams.set('client_id', this.#config.appId)
    url.searchParams.set('client_secret', this.#config.appSecret)
    url.searchParams.set('redirect_uri', redirectUri)
    url.searchParams.set('code', code)

    const response = await this.#fetch(url, { signal: AbortSignal.timeout(30_000) })
    const payload = (await response.json().catch(() => null)) as { access_token?: string } | null
    if (!response.ok || !payload?.access_token) {
      throw new Error(`Meta OAuth token exchange failed (${response.status})`)
    }
    return payload.access_token
  }
}
