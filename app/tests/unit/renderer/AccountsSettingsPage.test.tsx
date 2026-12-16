import './testSetup'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ConfigProvider } from 'antd'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AppSettings,
  Channel,
  ImportApi,
  PlatformConnectionSummary,
  SchedulerSettings
} from '../../../src/shared/importTypes'
import { AccountsSettingsPage } from '../../../src/renderer/src/pages/AccountsSettingsPage'
import { handleTtTheme } from '../../../src/renderer/src/styles/theme'

function makeMockApi(overrides: Partial<ImportApi> = {}): ImportApi {
  return {
    channels: vi.fn().mockResolvedValue([]),
    connections: vi.fn().mockResolvedValue([]),
    connect: vi.fn().mockResolvedValue([]),
    connectAccount: vi.fn().mockResolvedValue({
      connection: makeConnections()[0],
      channels: makeChannels(),
      reassignedChannelIds: []
    }),
    connectYoutubeAccount: vi.fn().mockResolvedValue({
      connection: makeYoutubeConnection(),
      channels: [makeYoutubeChannel()],
      reassignedChannelIds: []
    }),
    reconnectConnection: vi.fn().mockResolvedValue({
      connection: makeConnections()[0],
      channels: makeChannels(),
      reassignedChannelIds: []
    }),
    disconnectConnection: vi.fn().mockResolvedValue(undefined),
    setChannelEnabled: vi.fn().mockResolvedValue({ ...makeChannels()[0], enabled: false }),
    setChannelYoutubeOptions: vi.fn().mockResolvedValue(makeYoutubeChannel()),
    appSettings: vi.fn().mockResolvedValue(makeAppSettings()),
    updateAppSettings: vi.fn().mockImplementation(async (patch) => ({
      ...makeAppSettings(),
      ...patch
    })),
    auditEvents: vi.fn().mockResolvedValue([]),
    preview: vi.fn().mockResolvedValue(null),
    save: vi.fn().mockResolvedValue(0),
    queue: vi.fn().mockResolvedValue([]),
    updateScheduled: vi.fn(),
    unlockScheduled: vi.fn(),
    requeueReview: vi.fn(),
    scheduler: vi.fn().mockResolvedValue(makeScheduler()),
    setScheduler: vi.fn().mockResolvedValue(makeScheduler()),
    setKeepInTray: vi.fn().mockResolvedValue(makeScheduler()),
    setOpenAtLogin: vi.fn().mockResolvedValue(makeScheduler()),
    setNotifications: vi.fn().mockResolvedValue(makeScheduler()),
    retryComment: vi.fn().mockResolvedValue(undefined),
    resumeInstagram: vi.fn().mockResolvedValue(''),
    channelSchedule: vi.fn(),
    setChannelSchedule: vi.fn(),
    applyScheduleBulk: vi.fn().mockResolvedValue(undefined),
    moveScheduled: vi.fn().mockResolvedValue(undefined),
    cancelScheduled: vi.fn().mockResolvedValue(undefined),
    cancelBulk: vi.fn().mockResolvedValue({ cancelledIds: [], skippedCount: 0 }),
    requeueReviewBulk: vi.fn().mockResolvedValue({ requeuedIds: [], skippedCount: 0 }),
    reorderChannelItem: vi.fn().mockResolvedValue([]),
    shuffleChannelQueue: vi.fn().mockResolvedValue(0),
    ...overrides
  }
}

function makeAppSettings(overrides: Partial<AppSettings> = {}): AppSettings {
  return {
    defaultMetaAppId: 'app-default',
    defaultMetaConfigId: 'cfg-default',
    defaultMetaGraphVersion: 'v25.0',
    maxConcurrentUploads: 2,
    defaultYoutubeClientId: '',
    hasDefaultYoutubeClientSecret: false,
    ...overrides
  }
}

function makeScheduler(): SchedulerSettings {
  return {
    enabled: true,
    connectedChannels: 2,
    trayAvailable: true,
    keepInTray: true,
    loginAvailable: true,
    openAtLogin: false,
    notifications: true
  }
}

function makeConnections(): PlatformConnectionSummary[] {
  return [
    {
      id: 'meta:u1',
      provider: 'meta',
      metaUserId: 'u1',
      name: 'Nguyễn Văn A',
      appId: 'app-1',
      configId: 'cfg-1',
      graphVersion: 'v25.0',
      status: 'active',
      lastError: null,
      grantedScopes: ['pages_show_list', 'pages_manage_posts'],
      declinedScopes: [],
      connectedAt: '2026-12-10T01:00:00.000Z',
      updatedAt: '2026-12-10T01:00:00.000Z'
    }
  ]
}

function makeYoutubeConnection(): PlatformConnectionSummary {
  return {
    id: 'youtube:yt1',
    provider: 'youtube',
    externalAccountId: 'UC-yt1',
    name: 'Kênh Google Studio',
    appId: 'yt-client-1',
    configId: '',
    graphVersion: 'youtube-v3',
    status: 'active',
    lastError: null,
    grantedScopes: ['https://www.googleapis.com/auth/youtube.upload'],
    declinedScopes: [],
    connectedAt: '2026-12-10T01:00:00.000Z',
    updatedAt: '2026-12-10T01:00:00.000Z'
  }
}

function makeChannels(): Channel[] {
  return [
    {
      id: 'facebook:p1',
      name: 'Shop Hoa Mùa Thu',
      platform: 'facebook',
      connectionId: 'meta:u1',
      enabled: true,
      linkedPageId: null,
      lastImportDir: null
    },
    {
      id: 'instagram:ig1',
      name: 'Instagram · Shop Hoa Mùa Thu',
      platform: 'instagram',
      connectionId: 'meta:u1',
      enabled: true,
      linkedPageId: 'p1',
      lastImportDir: null
    }
  ]
}

function makeYoutubeChannel(): Channel {
  return {
    id: 'youtube:UC-yt1',
    name: 'Kênh Shorts Chính',
    platform: 'youtube',
    connectionId: 'youtube:yt1',
    enabled: true,
    linkedPageId: null,
    lastImportDir: null,
    youtubePrivacy: 'public',
    youtubeMadeForKids: false
  }
}

function renderAccountsSettingsPage(options?: {
  connections?: PlatformConnectionSummary[]
  channels?: Channel[]
  appSettings?: Partial<AppSettings>
  apiOverrides?: Partial<ImportApi>
}): { api: ImportApi } {
  const api = makeMockApi(options?.apiOverrides)
  Object.defineProperty(window, 'api', {
    writable: true,
    configurable: true,
    value: api
  })

  render(
    <ConfigProvider theme={handleTtTheme}>
      <AccountsSettingsPage
        connections={options?.connections ?? makeConnections()}
        channels={options?.channels ?? makeChannels()}
        appSettings={makeAppSettings(options?.appSettings)}
        scheduler={makeScheduler()}
        onSaveAppSettings={async (patch) => {
          await window.api.updateAppSettings(patch as Partial<AppSettings>)
        }}
        onConnectAccount={async (config) => {
          await window.api.connectAccount(config)
        }}
        onConnectYoutubeAccount={async (config) => {
          await window.api.connectYoutubeAccount?.(config)
        }}
        onReconnectConnection={async (connectionId) => {
          await window.api.reconnectConnection(connectionId)
        }}
        onDisconnectConnection={async (connectionId) => {
          await window.api.disconnectConnection(connectionId)
        }}
        onToggleChannelEnabled={async (channelId, enabled) => {
          await window.api.setChannelEnabled(channelId, enabled)
        }}
        onUpdateDesktopSettings={{
          setKeepInTray: async (v) => {
            await window.api.setKeepInTray(v)
          },
          setOpenAtLogin: async (v) => {
            await window.api.setOpenAtLogin(v)
          },
          setNotifications: async (v) => {
            await window.api.setNotifications(v)
          }
        }}
      />
    </ConfigProvider>
  )

  return { api }
}

describe('AccountsSettingsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('saves updated default Meta App configuration via updateAppSettings', async () => {
    const { api } = renderAccountsSettingsPage()

    fireEvent.change(screen.getByLabelText(/App ID mặc định/i), {
      target: { value: 'app-updated' }
    })
    fireEvent.change(screen.getByLabelText(/Config ID mặc định/i), {
      target: { value: 'cfg-updated' }
    })
    fireEvent.change(screen.getByLabelText(/Graph Version mặc định/i), {
      target: { value: 'v26.0' }
    })

    fireEvent.click(screen.getByRole('button', { name: 'Lưu cấu hình' }))

    await waitFor(() => {
      expect(api.updateAppSettings).toHaveBeenCalledWith({
        defaultMetaAppId: 'app-updated',
        defaultMetaConfigId: 'cfg-updated',
        defaultMetaGraphVersion: 'v26.0'
      })
    })
  })

  it('opens Add Meta Account modal, accepts custom App credentials, and calls connectAccount', async () => {
    const { api } = renderAccountsSettingsPage()

    fireEvent.click(screen.getByRole('button', { name: 'Thêm tài khoản Meta' }))

    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByLabelText(/Nhập App ID \/ Config ID riêng/i))

    fireEvent.change(within(dialog).getByLabelText(/^App ID$/i), {
      target: { value: 'app-2' }
    })
    fireEvent.change(within(dialog).getByLabelText(/^Config ID$/i), {
      target: { value: 'cfg-2' }
    })
    fireEvent.change(within(dialog).getByLabelText(/^Graph Version$/i), {
      target: { value: 'v26.0' }
    })

    fireEvent.click(within(dialog).getByRole('button', { name: /Đăng nhập Meta/i }))

    await waitFor(() => {
      expect(api.connectAccount).toHaveBeenCalledWith({
        appId: 'app-2',
        configId: 'cfg-2',
        graphVersion: 'v26.0'
      })
    })
  })

  it('toggles channel management switch via setChannelEnabled', async () => {
    const { api } = renderAccountsSettingsPage()

    const channelSwitch = screen.getByRole('switch', {
      name: 'Quản lý kênh Shop Hoa Mùa Thu'
    })
    fireEvent.click(channelSwitch)

    await waitFor(() => {
      expect(api.setChannelEnabled).toHaveBeenCalledWith('facebook:p1', false)
    })
  })

  it('confirms disconnect and invokes disconnectConnection', async () => {
    const { api } = renderAccountsSettingsPage()

    fireEvent.click(screen.getByRole('button', { name: 'Ngắt kết nối' }))
    const confirmButton = await screen.findByRole('button', { name: 'Xác nhận' })
    fireEvent.click(confirmButton)

    await waitFor(() => {
      expect(api.disconnectConnection).toHaveBeenCalledWith('meta:u1')
    })
  })

  it('supports default Meta App modal submission, reconnect, concurrency update, and Windows toggles', async () => {
    const { api } = renderAccountsSettingsPage()

    fireEvent.click(screen.getByRole('button', { name: 'Thêm tài khoản Meta' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(within(dialog).getByRole('button', { name: /Đăng nhập Meta/i }))

    await waitFor(() => {
      expect(api.connectAccount).toHaveBeenCalledWith(undefined)
    })

    fireEvent.click(screen.getByRole('button', { name: 'Kết nối lại' }))
    await waitFor(() => {
      expect(api.reconnectConnection).toHaveBeenCalledWith('meta:u1')
    })

    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Số lượt upload đồng thời tối đa' }))
    fireEvent.click(await screen.findByText('4 lượt'))
    await waitFor(() => {
      expect(api.updateAppSettings).toHaveBeenCalledWith({ maxConcurrentUploads: 4 })
    })

    fireEvent.click(screen.getByRole('switch', { name: 'Khởi động cùng Windows' }))
    await waitFor(() => {
      expect(api.setOpenAtLogin).toHaveBeenCalledWith(true)
    })
  })

  it('renders Google OAuth defaults, encrypted secret status without plaintext leakage, and supports saving and clearing secret', async () => {
    const { api } = renderAccountsSettingsPage({
      appSettings: {
        defaultYoutubeClientId: 'yt-client-1',
        hasDefaultYoutubeClientSecret: true
      }
    })

    const clientIdInput = screen.getByLabelText(/Client ID mặc định/i) as HTMLInputElement
    const secretInput = screen.getByLabelText(/Client Secret mặc định/i) as HTMLInputElement

    expect(clientIdInput.value).toBe('yt-client-1')
    expect(secretInput.value).toBe('')
    expect(secretInput.type).toBe('password')
    expect(screen.getByText('Đã lưu Client Secret được mã hóa')).toBeInTheDocument()

    // Saving Client ID while leaving secret blank preserves existing encrypted secret
    fireEvent.change(clientIdInput, { target: { value: 'yt-client-2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu cấu hình Google' }))

    await waitFor(() => {
      expect(api.updateAppSettings).toHaveBeenCalledWith({
        defaultYoutubeClientId: 'yt-client-2'
      })
    })

    // Saving a new secret sends it and clears the local secret input
    fireEvent.change(secretInput, { target: { value: 'new-google-secret' } })
    fireEvent.click(screen.getByRole('button', { name: 'Lưu cấu hình Google' }))

    await waitFor(() => {
      expect(api.updateAppSettings).toHaveBeenCalledWith({
        defaultYoutubeClientId: 'yt-client-2',
        defaultYoutubeClientSecret: 'new-google-secret'
      })
    })
    expect(secretInput.value).toBe('')

    // Clearing stored secret explicitly sends empty string
    fireEvent.click(screen.getByRole('button', { name: 'Xóa Client Secret' }))
    await waitFor(() => {
      expect(api.updateAppSettings).toHaveBeenCalledWith({
        defaultYoutubeClientSecret: ''
      })
    })
  })

  it('opens Add YouTube Account modal and submits default and custom Google credentials', async () => {
    const { api } = renderAccountsSettingsPage({
      appSettings: {
        defaultYoutubeClientId: 'yt-client-default',
        hasDefaultYoutubeClientSecret: true
      }
    })

    fireEvent.click(screen.getByRole('button', { name: 'Thêm tài khoản YouTube' }))

    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('Thêm tài khoản YouTube')).toBeInTheDocument()
    expect(within(dialog).getByText(/Google sẽ mở trình duyệt hệ thống/i)).toBeInTheDocument()

    fireEvent.click(within(dialog).getByRole('button', { name: /Đăng nhập Google/i }))

    await waitFor(() => {
      expect(api.connectYoutubeAccount).toHaveBeenCalledWith(undefined)
    })

    fireEvent.click(screen.getByRole('button', { name: 'Thêm tài khoản YouTube' }))
    const customDialog = await screen.findByRole('dialog')
    fireEvent.click(within(customDialog).getByLabelText(/Nhập Client ID \/ Client Secret riêng/i))
    fireEvent.change(within(customDialog).getByLabelText(/^Client ID$/i), {
      target: { value: 'custom-yt-id' }
    })
    fireEvent.change(within(customDialog).getByLabelText(/^Client Secret$/i), {
      target: { value: 'custom-yt-secret' }
    })
    fireEvent.click(within(customDialog).getByRole('button', { name: /Đăng nhập Google/i }))

    await waitFor(() => {
      expect(api.connectYoutubeAccount).toHaveBeenCalledWith({
        clientId: 'custom-yt-id',
        clientSecret: 'custom-yt-secret'
      })
    })
  })

  it('renders YouTube connection card alongside Meta card with reconnect, disconnect, and channel toggle', async () => {
    const { api } = renderAccountsSettingsPage({
      connections: [...makeConnections(), makeYoutubeConnection()],
      channels: [...makeChannels(), makeYoutubeChannel()]
    })

    expect(screen.getByText('Kênh Google Studio')).toBeInTheDocument()
    expect(screen.getByText('Client ID: yt-client-1')).toBeInTheDocument()
    expect(screen.getAllByText('Meta').length).toBeGreaterThan(0)
    expect(screen.getAllByText('YouTube').length).toBeGreaterThan(0)

    const youtubeCard = screen.getByText('Kênh Google Studio').closest('section')
    expect(youtubeCard).not.toBeNull()

    fireEvent.click(within(youtubeCard!).getByRole('button', { name: 'Kết nối lại' }))
    await waitFor(() => {
      expect(api.reconnectConnection).toHaveBeenCalledWith('youtube:yt1')
    })

    const ytChannelSwitch = within(youtubeCard!).getByRole('switch', {
      name: 'Quản lý kênh Kênh Shorts Chính'
    })
    fireEvent.click(ytChannelSwitch)
    await waitFor(() => {
      expect(api.setChannelEnabled).toHaveBeenCalledWith('youtube:UC-yt1', false)
    })

    fireEvent.click(within(youtubeCard!).getByRole('button', { name: 'Ngắt kết nối' }))
    const confirmButton = await screen.findByRole('button', { name: 'Xác nhận' })
    fireEvent.click(confirmButton)
    await waitFor(() => {
      expect(api.disconnectConnection).toHaveBeenCalledWith('youtube:yt1')
    })
  })
})
