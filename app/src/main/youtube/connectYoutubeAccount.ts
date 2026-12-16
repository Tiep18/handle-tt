import { safeStorage } from 'electron'
import type { PlatformConnectionSummary, SaveConnectionResult } from '../../shared/importTypes'
import type { ImportQueue, SecretCrypto } from '../import/importQueue'
import { canStoreCredentials } from '../scheduler/metaPublisher'
import {
  authorizeYoutubeInBrowser,
  sanitizeOAuthError,
  type YoutubeOAuthCredentials
} from './youtubeOAuth'

const DEFAULT_YOUTUBE_SECRET_KEY = 'defaultYoutubeClientSecret'
const YOUTUBE_SECRET_PREFIX = 'youtubeClientSecret:'
const YOUTUBE_CHANNELS_ENDPOINT =
  'https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true'

export interface ConnectYoutubeAccountOptions {
  config?: { clientId: string; clientSecret: string }
  connectionId?: string
  env?: Record<string, string | undefined>
  openExternal?: (url: string) => Promise<void>
  authorize?: (opts: { clientId: string; clientSecret: string }) => Promise<YoutubeOAuthCredentials>
  fetchImpl?: typeof fetch
  canStore?: () => boolean
  encryptString?: (raw: string) => Buffer
  decryptString?: (buf: Buffer) => string
}

interface StoredYoutubeCredentials {
  provider?: string
  clientId?: string
  clientSecret?: string
  accessToken?: string
  refreshToken?: string
  expiresAt?: string
}

interface ResolvedYoutubeConfig {
  clientId: string
  clientSecret: string
  existing?: PlatformConnectionSummary
}

function decryptSecretBuffer(
  buf: Buffer | null,
  decryptString: (buf: Buffer) => string
): string | null {
  if (!buf) return null
  try {
    const value = decryptString(buf).trim()
    return value || null
  } catch {
    return null
  }
}

function parseStoredCredentials(
  buf: Buffer | null,
  decryptString: (buf: Buffer) => string
): StoredYoutubeCredentials | null {
  const text = decryptSecretBuffer(buf, decryptString)
  if (!text) return null
  try {
    const parsed: unknown = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object') return null
    return parsed as StoredYoutubeCredentials
  } catch {
    return null
  }
}

function resolveReconnectClientSecret(
  queue: ImportQueue,
  existing: PlatformConnectionSummary,
  clientId: string,
  defaultClientId: string,
  decryptString: (buf: Buffer) => string
): string | null {
  // (1) Encrypted per-channel credentials matching this connection's clientId
  const connectionChannels = queue
    .channels()
    .filter((channel) => channel.connectionId === existing.id)
  for (const channel of connectionChannels) {
    const parsed = parseStoredCredentials(queue.credentials(channel.id), decryptString)
    const credClientId = typeof parsed?.clientId === 'string' ? parsed.clientId.trim() : ''
    const credSecret = typeof parsed?.clientSecret === 'string' ? parsed.clientSecret.trim() : ''
    if (credClientId === clientId && credSecret) {
      return credSecret
    }
  }

  // (2) Per-connection secret in app_secrets
  const connectionSecret = decryptSecretBuffer(
    queue.getAppSecret(`${YOUTUBE_SECRET_PREFIX}${existing.id}`),
    decryptString
  )
  if (connectionSecret) {
    return connectionSecret
  }

  // (3) Default secret ONLY when clientId matches settings.defaultYoutubeClientId
  if (defaultClientId && clientId === defaultClientId) {
    return decryptSecretBuffer(queue.getAppSecret(DEFAULT_YOUTUBE_SECRET_KEY), decryptString)
  }

  return null
}

function resolveYoutubeConfig(
  queue: ImportQueue,
  options: ConnectYoutubeAccountOptions,
  secretCrypto: SecretCrypto,
  decryptString: (buf: Buffer) => string
): ResolvedYoutubeConfig {
  const settings = queue.appSettings(options.env, secretCrypto)
  const defaultClientId = (settings.defaultYoutubeClientId ?? '').trim()

  if (options.connectionId) {
    const existing = queue.listConnections().find((item) => item.id === options.connectionId)
    if (!existing) {
      throw new Error('Không tìm thấy kết nối YouTube cần kết nối lại.')
    }
    if (existing.provider !== 'youtube') {
      throw new Error('Kết nối đã chọn không phải tài khoản YouTube.')
    }

    const clientId = existing.appId.trim() || options.config?.clientId?.trim() || defaultClientId
    if (!clientId) {
      throw new Error('Thiếu YouTube OAuth Client ID cho kết nối này.')
    }

    const clientSecret = resolveReconnectClientSecret(
      queue,
      existing,
      clientId,
      defaultClientId,
      decryptString
    )
    if (!clientSecret) {
      throw new Error(
        'Thiếu YouTube OAuth Client Secret cho kết nối này. Hãy cấu hình lại hoặc thêm kết nối mới.'
      )
    }

    return { clientId, clientSecret, existing }
  }

  const clientId = options.config ? options.config.clientId.trim() : defaultClientId
  const clientSecret = options.config
    ? options.config.clientSecret.trim()
    : (decryptSecretBuffer(queue.getAppSecret(DEFAULT_YOUTUBE_SECRET_KEY), decryptString) ?? '')

  if (!clientId || !clientSecret) {
    throw new Error('Kiểm tra YouTube OAuth Client ID và Client Secret trong Cài đặt.')
  }

  return { clientId, clientSecret }
}

async function fetchAuthenticatedYoutubeChannel(
  accessToken: string,
  fetchImpl: typeof fetch,
  secretsToRedact: ReadonlyArray<string>
): Promise<{ channelId: string; channelTitle: string }> {
  let response: Response
  try {
    response = await fetchImpl(YOUTUBE_CHANNELS_ENDPOINT, {
      headers: { Authorization: `Bearer ${accessToken}` }
    })
  } catch (error) {
    throw new Error(
      `Không thể lấy thông tin kênh YouTube: ${sanitizeOAuthError(error, secretsToRedact)}`
    )
  }

  const payload = (await response.json().catch(() => null)) as {
    items?: Array<{ id?: string; snippet?: { title?: string } }>
    error?: { message?: string }
  } | null

  if (!response.ok) {
    const safeReason = payload?.error?.message
      ? sanitizeOAuthError(payload.error.message, secretsToRedact)
      : ''
    throw new Error(
      `YouTube API trả về lỗi (${response.status})${safeReason ? `: ${safeReason}` : ''}.`
    )
  }

  const first = payload?.items?.[0]
  const channelId = first?.id?.trim() ?? ''
  if (!channelId) {
    throw new Error(
      'Tài khoản Google vừa đăng nhập chưa có kênh YouTube nào. Hãy tạo kênh YouTube rồi thử kết nối lại.'
    )
  }

  const channelTitle = first?.snippet?.title?.trim() || channelId
  return { channelId, channelTitle }
}

function findPriorRefreshToken(
  queue: ImportQueue,
  channelId: string,
  existing: PlatformConnectionSummary | undefined,
  decryptString: (buf: Buffer) => string
): string | null {
  const candidateIds = new Set<string>([`youtube:${channelId}`])
  if (existing) {
    for (const channel of queue.channels()) {
      if (channel.connectionId === existing.id) {
        candidateIds.add(channel.id)
      }
    }
  }
  for (const id of candidateIds) {
    const parsed = parseStoredCredentials(queue.credentials(id), decryptString)
    const refreshToken = typeof parsed?.refreshToken === 'string' ? parsed.refreshToken.trim() : ''
    if (refreshToken) return refreshToken
  }
  return null
}

/**
 * Orchestrates YouTube Desktop PKCE OAuth, resolves the authenticated YouTube channel,
 * encrypts per-channel credentials and per-connection client secrets, persists the
 * connection, logs redacted audit events, and reschedules missed posts on reconnect.
 */
export async function connectYoutubeAccount(
  queue: ImportQueue,
  options: ConnectYoutubeAccountOptions = {}
): Promise<SaveConnectionResult> {
  const canStore = options.canStore ?? canStoreCredentials
  if (!canStore()) {
    throw new Error('Hệ điều hành chưa có kho lưu token an toàn.')
  }

  const encryptString = options.encryptString ?? ((raw: string) => safeStorage.encryptString(raw))
  const decryptString = options.decryptString ?? ((buf: Buffer) => safeStorage.decryptString(buf))
  const secretCrypto: SecretCrypto = { canStore, encrypt: encryptString }

  const { clientId, clientSecret, existing } = resolveYoutubeConfig(
    queue,
    options,
    secretCrypto,
    decryptString
  )

  const authorize =
    options.authorize ??
    ((opts: { clientId: string; clientSecret: string }) =>
      authorizeYoutubeInBrowser({
        clientId: opts.clientId,
        clientSecret: opts.clientSecret,
        openExternal: options.openExternal,
        fetchImpl: options.fetchImpl
      }))

  let oauth: YoutubeOAuthCredentials
  try {
    oauth = await authorize({ clientId, clientSecret })
  } catch (error) {
    throw new Error(sanitizeOAuthError(error, [clientSecret]))
  }

  const fetchImpl = options.fetchImpl ?? fetch
  const secretsToRedact = [clientSecret, oauth.accessToken, oauth.refreshToken ?? ''].filter(
    Boolean
  )
  const { channelId, channelTitle } = await fetchAuthenticatedYoutubeChannel(
    oauth.accessToken,
    fetchImpl,
    secretsToRedact
  )

  const expectedAccountId =
    existing?.externalAccountId?.trim() || existing?.metaUserId?.trim() || ''
  if (existing && (!expectedAccountId || channelId !== expectedAccountId)) {
    throw new Error(
      `Kênh YouTube vừa đăng nhập (${channelTitle}) không khớp với kết nối "${existing.name}". Hãy đăng nhập đúng kênh hoặc dùng "Thêm tài khoản YouTube".`
    )
  }

  const refreshToken =
    oauth.refreshToken?.trim() || findPriorRefreshToken(queue, channelId, existing, decryptString)
  if (!refreshToken) {
    throw new Error(
      'Google chưa cấp refresh token cho kênh YouTube này. Hãy thu hồi quyền ứng dụng trong tài khoản Google rồi kết nối lại.'
    )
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
  const targetConnectionId = existing?.id ?? `youtube:${channelId}`
  const previousConnection = previousConnections.get(targetConnectionId)
  const wasInactive = previousConnection !== undefined && previousConnection.status !== 'active'

  const credentialKey = `youtube:${channelId}`
  const encryptedCredentials = encryptString(
    JSON.stringify({
      provider: 'youtube',
      clientId,
      clientSecret,
      accessToken: oauth.accessToken,
      refreshToken,
      expiresAt: oauth.expiresAt
    })
  )
  const credentials = new Map<string, Buffer>([[credentialKey, encryptedCredentials]])

  const result = queue.saveConnection(
    {
      id: existing?.id,
      provider: 'youtube',
      externalAccountId: channelId,
      name: channelTitle,
      appId: clientId,
      configId: '',
      graphVersion: 'v3',
      grantedScopes: oauth.grantedScopes,
      declinedScopes: [],
      channels: [
        {
          id: credentialKey,
          name: channelTitle,
          platform: 'youtube'
        }
      ]
    },
    credentials
  )

  queue.setAppSecret(`${YOUTUBE_SECRET_PREFIX}${result.connection.id}`, encryptString(clientSecret))

  const detailParts = [
    `Client ID ${clientId}`,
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
      ? `Kết nối lại tài khoản YouTube: ${result.connection.name}`
      : `Kết nối tài khoản YouTube: ${result.connection.name}`,
    detail: detailParts.join(' · ')
  })

  const anyReassignedFromInactive = result.reassignedChannelIds.some((id) => {
    const previous = previousChannelInfo.get(id)
    return previous !== undefined && previous.status !== null && previous.status !== 'active'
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
