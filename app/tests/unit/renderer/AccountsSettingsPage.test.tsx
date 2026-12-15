import './testSetup'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ConfigProvider } from 'antd'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AppSettings,
  Channel,
  ImportApi,
  MetaConnectionSummary,
  SchedulerSettings
} from '../../../src/shared/importTypes'
import { AccountsSettingsPage } from '../../../src/renderer/src/pages/AccountsSettingsPage'
import { handleTtTheme } from '../../../src/renderer/src/styles/theme'

function makeMockApi(): ImportApi {
  return {
    channels: vi.fn().mockResolvedValue([]),
    connections: vi.fn().mockResolvedValue([]),
    connect: vi.fn().mockResolvedValue([]),
    connectAccount: vi.fn().mockResolvedValue({
      connection: makeConnections()[0],
      channels: makeChannels(),
      reassignedChannelIds: []
    }),
    reconnectConnection: vi.fn().mockResolvedValue({
      connection: makeConnections()[0],
      channels: makeChannels(),
      reassignedChannelIds: []
    }),
    disconnectConnection: vi.fn().mockResolvedValue(undefined),
    setChannelEnabled: vi.fn().mockResolvedValue({ ...makeChannels()[0], enabled: false }),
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
    cancelScheduled: vi.fn().mockResolvedValue(undefined)
  }
}

function makeAppSettings(): AppSettings {
  return {
    defaultMetaAppId: 'app-default',
    defaultMetaConfigId: 'cfg-default',
    defaultMetaGraphVersion: 'v25.0',
    maxConcurrentUploads: 2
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

function makeConnections(): MetaConnectionSummary[] {
  return [
    {
      id: 'meta:u1',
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

function renderAccountsSettingsPage(): { api: ImportApi } {
  const api = makeMockApi()
  Object.defineProperty(window, 'api', {
    writable: true,
    configurable: true,
    value: api
  })

  render(
    <ConfigProvider theme={handleTtTheme}>
      <AccountsSettingsPage
        connections={makeConnections()}
        channels={makeChannels()}
        appSettings={makeAppSettings()}
        scheduler={makeScheduler()}
        onSaveAppSettings={async (patch) => {
          await window.api.updateAppSettings(patch)
        }}
        onConnectAccount={async (config) => {
          await window.api.connectAccount(config)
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
})
