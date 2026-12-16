import type {
  MetaConnectionSummary,
  SaveConnectionChannelInput,
  SaveConnectionResult
} from '../../shared/importTypes'
import type { ImportQueue } from '../import/importQueue'
import { canStoreCredentials, encryptCredentials } from '../scheduler/metaPublisher'
import { authorizeMetaInElectron } from './electronOAuthWindow'
import { MetaAuthService, type MetaAuthorizationRequest } from './metaAuthService'

export interface ConnectMetaAccountConfig {
  appId?: string
  configId?: string
  graphVersion?: string
}

export interface ConnectMetaAccountOptions {
  config?: ConnectMetaAccountConfig
  connectionId?: string
  env?: Record<string, string | undefined>
  authorize?: (request: MetaAuthorizationRequest) => Promise<string>
  fetchImpl?: typeof fetch
  canStore?: () => boolean
  encrypt?: (value: { graphVersion: string; pageToken: string; userToken: string }) => Buffer
}

const GRAPH_VERSION_PATTERN = /^v\d+\.\d+$/
const LEGACY_CONNECTION_ID = 'legacy:default'

interface ResolvedConnectionConfig {
  appId: string
  configId: string
  graphVersion: string
  forcedConnectionId?: string
  expectedConnection?: MetaConnectionSummary
}

function resolveConnectionConfig(
  queue: ImportQueue,
  options: ConnectMetaAccountOptions
): ResolvedConnectionConfig {
  const settings = queue.appSettings(options.env)
  let appId: string
  let configId: string
  let graphVersion: string
  let forcedConnectionId: string | undefined
  let expectedConnection: MetaConnectionSummary | undefined

  if (options.connectionId) {
    const existing = queue.listConnections().find((item) => item.id === options.connectionId)
    if (!existing) {
      throw new Error('Không tìm thấy kết nối Meta cần kết nối lại.')
    }
    if (existing.id === LEGACY_CONNECTION_ID) {
      appId = options.config?.appId?.trim() || existing.appId.trim() || settings.defaultMetaAppId
      configId =
        options.config?.configId?.trim() || existing.configId.trim() || settings.defaultMetaConfigId
      graphVersion =
        options.config?.graphVersion?.trim() ||
        existing.graphVersion.trim() ||
        settings.defaultMetaGraphVersion
    } else {
      appId = existing.appId.trim() || options.config?.appId?.trim() || settings.defaultMetaAppId
      configId =
        existing.configId.trim() || options.config?.configId?.trim() || settings.defaultMetaConfigId
      graphVersion =
        existing.graphVersion.trim() ||
        options.config?.graphVersion?.trim() ||
        settings.defaultMetaGraphVersion
      forcedConnectionId = existing.id
      expectedConnection = existing
    }
  } else {
    appId =
      options.config?.appId !== undefined ? options.config.appId.trim() : settings.defaultMetaAppId
    configId =
      options.config?.configId !== undefined
        ? options.config.configId.trim()
        : settings.defaultMetaConfigId
    graphVersion =
      options.config?.graphVersion !== undefined
        ? options.config.graphVersion.trim()
        : settings.defaultMetaGraphVersion
  }

  if (!appId || !configId || !graphVersion || !GRAPH_VERSION_PATTERN.test(graphVersion)) {
    throw new Error('Kiểm tra Meta App ID, Config ID và Graph API Version (ví dụ v26.0).')
  }

  return { appId, configId, graphVersion, forcedConnectionId, expectedConnection }
}

/**
 * Orchestrates multi-account Meta desktop OAuth, resolves `/me` identity,
 * encrypts per-channel tokens, persists the connection, and logs an auth audit event.
 */
export async function connectMetaAccount(
  queue: ImportQueue,
  options: ConnectMetaAccountOptions = {}
): Promise<SaveConnectionResult> {
  const { appId, configId, graphVersion, forcedConnectionId, expectedConnection } =
    resolveConnectionConfig(queue, options)

  const canStore = options.canStore ?? canStoreCredentials
  if (!canStore()) {
    throw new Error('Hệ điều hành chưa có kho lưu token an toàn.')
  }

  const connection = await new MetaAuthService(
    { appId, configId, graphVersion },
    {
      authorize: options.authorize ?? authorizeMetaInElectron,
      fetchImpl: options.fetchImpl
    }
  ).connect()

  const expectedAccountId =
    expectedConnection?.externalAccountId?.trim() || expectedConnection?.metaUserId?.trim() || ''
  if (expectedConnection && (!expectedAccountId || connection.metaUserId !== expectedAccountId)) {
    throw new Error(
      `Tài khoản Facebook vừa đăng nhập (${connection.metaUserName}) không khớp với kết nối "${expectedConnection.name}". Hãy đăng nhập đúng tài khoản hoặc dùng "Thêm tài khoản Meta".`
    )
  }

  const encrypt = options.encrypt ?? encryptCredentials
  const channels: SaveConnectionChannelInput[] = []
  const credentials = new Map<string, Buffer>()

  for (const page of connection.pages) {
    if (!page.accessToken) continue
    const encrypted = encrypt({
      graphVersion,
      pageToken: page.accessToken,
      userToken: connection.userAccessToken
    })
    credentials.set(`facebook:${page.id}`, encrypted)
    channels.push({
      id: `facebook:${page.id}`,
      name: page.name,
      platform: 'facebook',
      linkedPageId: null
    })
    if (page.instagramAccountId) {
      credentials.set(`instagram:${page.instagramAccountId}`, encrypted)
      channels.push({
        id: `instagram:${page.instagramAccountId}`,
        name: `Instagram · ${page.name}`,
        platform: 'instagram',
        linkedPageId: page.id
      })
    }
  }

  if (!channels.length) {
    throw new Error('Meta chưa trả về kênh nào. Kiểm tra quyền và Trang đã chọn.')
  }

  const previousConnections = new Map(queue.listConnections().map((item) => [item.id, item]))
  const previousChannelInfo = new Map(
    queue.channels().map((channel) => [
      channel.id,
      {
        connectionId: channel.connectionId,
        status: channel.connectionId
          ? (previousConnections.get(channel.connectionId)?.status ?? null)
          : null
      }
    ])
  )
  const targetConnectionId = forcedConnectionId ?? `meta:${connection.metaUserId}`
  const previousConnection = previousConnections.get(targetConnectionId)
  const wasInactive = previousConnection !== undefined && previousConnection.status !== 'active'

  const result = queue.saveConnection(
    {
      id: forcedConnectionId,
      provider: 'meta',
      externalAccountId: connection.metaUserId,
      name: connection.metaUserName,
      appId,
      configId,
      graphVersion,
      grantedScopes: connection.grantedPermissions,
      declinedScopes: connection.declinedPermissions,
      channels
    },
    credentials
  )

  const detailParts = [
    `App ${appId}`,
    `${result.channels.length} kênh`,
    result.reassignedChannelIds.length > 0
      ? `Chuyển quyền sở hữu: ${result.reassignedChannelIds.join(', ')}`
      : null
  ].filter(Boolean)

  queue.recordAudit({
    level: result.reassignedChannelIds.length > 0 ? 'warning' : 'info',
    category: 'auth',
    connectionId: result.connection.id,
    summary: options.connectionId
      ? `Kết nối lại tài khoản Meta: ${result.connection.name}`
      : `Kết nối tài khoản Meta: ${result.connection.name}`,
    detail: detailParts.join(' · ')
  })

  const anyReassignedFromInactive = result.reassignedChannelIds.some((channelId) => {
    const previous = previousChannelInfo.get(channelId)
    return (
      previous !== undefined &&
      (previous.connectionId === LEGACY_CONNECTION_ID ||
        (previous.status !== null && previous.status !== 'active'))
    )
  })

  if (options.connectionId || wasInactive || anyReassignedFromInactive) {
    const rescheduled = queue.rescheduleMissedForConnection(result.connection.id, new Date())
    if (rescheduled > 0) {
      queue.recordAudit({
        level: 'info',
        category: 'schedule',
        connectionId: result.connection.id,
        summary: `Đã chuyển ${rescheduled} bài lỡ giờ sang lịch mới sau khi kết nối lại.`
      })
    }
  }

  return result
}
