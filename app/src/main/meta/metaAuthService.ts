import { randomBytes } from 'node:crypto'
import { GraphClient } from './graphClient'

export const META_DESKTOP_REDIRECT_URI = 'https://localhost:42813/oauth/callback'

export function buildMetaAuthorizationUrl(options: {
  appId: string
  configId: string
  graphVersion: string
  state: string
}): URL {
  const url = new URL(`https://www.facebook.com/${options.graphVersion}/dialog/oauth`)
  url.searchParams.set('client_id', options.appId)
  url.searchParams.set('config_id', options.configId)
  url.searchParams.set('redirect_uri', META_DESKTOP_REDIRECT_URI)
  url.searchParams.set('response_type', 'token')
  url.searchParams.set('state', options.state)
  url.searchParams.set('display', 'popup')
  return url
}

export interface MetaAuthConfig {
  appId: string
  configId: string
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
  metaUserId: string
  metaUserName: string
  userAccessToken: string
  grantedPermissions: string[]
  declinedPermissions: string[]
  pages: MetaPageConnection[]
}

export interface MetaAuthorizationRequest {
  url: URL
  redirectUri: string
  expectedState: string
}

interface MetaAuthDependencies {
  fetchImpl?: typeof fetch
  authorize(request: MetaAuthorizationRequest): Promise<string>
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

interface PermissionsResponse {
  data: Array<{ permission: string; status: string }>
}

interface MeResponse {
  id: string
  name?: string
}

interface BusinessesResponse {
  data: Array<{ id: string; name: string }>
}

export class MetaAuthService {
  readonly #config: MetaAuthConfig
  readonly #fetch: typeof fetch
  readonly #authorize: (request: MetaAuthorizationRequest) => Promise<string>

  constructor(config: MetaAuthConfig, dependencies: MetaAuthDependencies) {
    this.#config = config
    this.#fetch = dependencies.fetchImpl ?? fetch
    this.#authorize = dependencies.authorize
  }

  async connect(): Promise<MetaConnection> {
    const expectedState = randomBytes(32).toString('base64url')
    const userAccessToken = await this.#authorize({
      url: buildMetaAuthorizationUrl({ ...this.#config, state: expectedState }),
      redirectUri: META_DESKTOP_REDIRECT_URI,
      expectedState
    })
    const client = new GraphClient({
      graphVersion: this.#config.graphVersion,
      accessToken: userAccessToken,
      fetchImpl: this.#fetch
    })
    const [me, permissions, accounts] = await Promise.all([
      client.requestJson<MeResponse>('/me', {
        query: { fields: 'id,name' }
      }),
      client.requestJson<PermissionsResponse>('/me/permissions'),
      client.requestJson<AccountsResponse>('/me/accounts', {
        query: { fields: 'id,name,tasks,access_token,instagram_business_account' }
      })
    ])
    if (!me?.id) {
      throw new Error('Meta không trả về định danh tài khoản.')
    }
    const grantedPermissions = permissions.data
      .filter(({ status }) => status === 'granted')
      .map(({ permission }) => permission)
    let pages = accounts.data

    if (pages.length === 0 && grantedPermissions.includes('business_management')) {
      const businesses = await client.requestJson<BusinessesResponse>('/me/businesses')
      const businessPages = await Promise.all(
        businesses.data.map(({ id }) =>
          client.requestJson<AccountsResponse>(`/${id}/owned_pages`, {
            query: { fields: 'id,name,tasks,access_token,instagram_business_account' }
          })
        )
      )
      pages = businessPages.flatMap(({ data }) => data)
    }

    return {
      metaUserId: me.id,
      metaUserName: me.name?.trim() || me.id,
      userAccessToken,
      grantedPermissions,
      declinedPermissions: permissions.data
        .filter(({ status }) => status !== 'granted')
        .map(({ permission }) => permission),
      pages: pages.map((page) => ({
        id: page.id,
        name: page.name,
        accessToken: page.access_token,
        tasks: page.tasks ?? [],
        instagramAccountId: page.instagram_business_account?.id
      }))
    }
  }
}
