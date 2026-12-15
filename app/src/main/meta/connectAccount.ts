import type { SaveConnectionChannelInput, SaveConnectionResult } from '../../shared/importTypes'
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

  return { appId, configId, graphVersion, forcedConnectionId }
}

/**
 * Orchestrates multi-account Meta desktop OAuth, resolves `/me` identity,
 * encrypts per-channel tokens, persists the connection, and logs an auth audit event.
 */
export async function connectMetaAccount(
  queue: ImportQueue,
  options: ConnectMetaAccountOptions = {}
): Promise<SaveConnectionResult> {
  const { appId, configId, graphVersion, forcedConnectionId } = resolveConnectionConfig(
    queue,
    options
  )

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

  const targetConnectionId = forcedConnectionId ?? `meta:${connection.metaUserId}`
  const previousConnection = queue.listConnections().find((item) => item.id === targetConnectionId)
  const wasInactive = previousConnection !== undefined && previousConnection.status !== 'active'

  const result = queue.saveConnection(
    {
      id: forcedConnectionId,
      metaUserId: connection.metaUserId,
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

  if (options.connectionId || wasInactive) {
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
