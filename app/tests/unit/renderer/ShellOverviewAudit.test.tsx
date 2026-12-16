import './testSetup'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ConfigProvider } from 'antd'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  AuditEvent,
  AuditFilter,
  Channel,
  ChannelSchedule,
  ImportApi,
  PlatformConnectionSummary,
  QueueItem,
  SchedulerSettings
} from '../../../src/shared/importTypes'
import App from '../../../src/renderer/src/App'
import { AppShell } from '../../../src/renderer/src/components/AppShell'
import { PlatformBadge } from '../../../src/renderer/src/components/PlatformBadge'
import { AuditLogPage } from '../../../src/renderer/src/pages/AuditLogPage'
import { OverviewPage } from '../../../src/renderer/src/pages/OverviewPage'
import { handleTtTheme } from '../../../src/renderer/src/styles/theme'

function makeScheduler(overrides: Partial<SchedulerSettings> = {}): SchedulerSettings {
  return {
    enabled: true,
    connectedChannels: 2,
    trayAvailable: true,
    keepInTray: true,
    loginAvailable: true,
    openAtLogin: false,
    notifications: true,
    ...overrides
  }
}

function makeConnections(): PlatformConnectionSummary[] {
  return [
    {
      id: 'meta:u1',
      metaUserId: 'u1',
      name: 'Tài khoản Chính',
      appId: 'app-1',
      configId: 'cfg-1',
      graphVersion: 'v26.0',
      status: 'active',
      lastError: null,
      grantedScopes: ['pages_show_list'],
      declinedScopes: [],
      connectedAt: '2026-12-10T01:00:00.000Z',
      updatedAt: '2026-12-10T01:00:00.000Z'
    },
    {
      id: 'meta:u2',
      metaUserId: 'u2',
      name: 'Tài khoản Phụ',
      appId: 'app-2',
      configId: 'cfg-2',
      graphVersion: 'v26.0',
      status: 'reconnect_required',
      lastError: 'Phiên đăng nhập hết hạn (#190)',
      grantedScopes: ['pages_show_list'],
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
      name: 'Page Chính',
      platform: 'facebook',
      connectionId: 'meta:u1',
      enabled: true,
      linkedPageId: null,
      lastImportDir: null
    },
    {
      id: 'instagram:ig1',
      name: 'IG Phụ',
      platform: 'instagram',
      connectionId: 'meta:u2',
      enabled: true,
      linkedPageId: 'p2',
      lastImportDir: null
    },
    {
      id: 'facebook:p_off',
      name: 'Page Đã Tắt',
      platform: 'facebook',
      connectionId: 'meta:u1',
      enabled: false,
      linkedPageId: null,
      lastImportDir: null
    }
  ]
}

function makeQueue(): QueueItem[] {
  return [
    {
      id: 1,
      channelId: 'facebook:p1',
      videoPath: 'C:/videos/clip-1.mp4',
      caption: 'Clip 1',
      comment: '',
      scheduledAt: '2026-12-15T02:00:00.000Z', // 09:00 15/12/2026 VN
      locked: false,
      state: 'scheduled',
      remotePostId: null,
      remoteCommentId: null,
      error: null,
      retryCount: 0,
      nextRetryAt: null,
      retryStage: null
    },
    {
      id: 2,
      channelId: 'facebook:p1',
      videoPath: 'C:/videos/clip-2.mp4',
      caption: 'Clip 2',
      comment: '',
      scheduledAt: '2026-12-20T12:00:00.000Z', // 19:00 20/12/2026 VN
      locked: false,
      state: 'retry_wait',
      remotePostId: null,
      remoteCommentId: null,
      error: 'Timeout tạm thời',
      retryCount: 1,
      nextRetryAt: '2026-12-15T01:30:00.000Z',
      retryStage: 'publish'
    },
    {
      id: 3,
      channelId: 'instagram:ig1',
      videoPath: 'C:/videos/clip-3.mp4',
      caption: 'Clip 3',
      comment: '',
      scheduledAt: '2026-12-14T12:00:00.000Z',
      locked: false,
      state: 'review',
      remotePostId: null,
      remoteCommentId: null,
      error: 'Lỗi định dạng video',
      retryCount: 0,
      nextRetryAt: null,
      retryStage: null
    }
  ]
}

describe('PlatformBadge, AppShell, OverviewPage, AuditLogPage', () => {
  it('renders PlatformBadge with explicit icon and accessible text label', () => {
    render(
      <ConfigProvider theme={handleTtTheme}>
        <PlatformBadge platform="facebook" />
        <PlatformBadge platform="instagram" label="IG Shop" />
        <PlatformBadge platform="youtube" />
      </ConfigProvider>
    )

    expect(screen.getByText('Facebook')).toBeInTheDocument()
    expect(screen.getByText('IG Shop')).toBeInTheDocument()
    const youtubeLabel = screen.getByText('YouTube')
    expect(youtubeLabel).toBeInTheDocument()
    expect(youtubeLabel.closest('.platform-badge')).toHaveClass('platform-badge--youtube')
  })

  it('renders AppShell top status bar, navigation rail, issue pill, and triggers callbacks', () => {
    const onNavigate = vi.fn()
    const onToggleScheduler = vi.fn()
    const onQuickImport = vi.fn()
    const onOpenIssues = vi.fn()

    render(
      <ConfigProvider theme={handleTtTheme}>
        <AppShell
          activePage="overview"
          onNavigate={onNavigate}
          scheduler={makeScheduler({ enabled: true })}
          issueCount={3}
          onToggleScheduler={onToggleScheduler}
          onQuickImport={onQuickImport}
          onOpenIssues={onOpenIssues}
        >
          <div>Nội dung chính</div>
        </AppShell>
      </ConfigProvider>
    )

    expect(screen.getByText('Handle TT')).toBeInTheDocument()
    expect(screen.getByText('Tự động đăng: Đang chạy')).toBeInTheDocument()
    expect(screen.getByText('Nội dung chính')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Tạm dừng' }))
    expect(onToggleScheduler).toHaveBeenCalledWith(false)

    fireEvent.click(screen.getByRole('button', { name: /3 cần xử lý/i }))
    expect(onOpenIssues).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '+ Nhập Excel' }))
    expect(onQuickImport).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByText('Nhật ký'))
    expect(onNavigate).toHaveBeenCalledWith('audit')
  })

  it('computes OverviewPage KPIs, depletion dates, and quick actions', () => {
    const onOpenChannelQueue = vi.fn()
    const onImportForChannel = vi.fn()
    const onReconnectConnection = vi.fn()
    const onOpenSettings = vi.fn()

    const schedules: Record<string, ChannelSchedule> = {
      'facebook:p1': { weekdays: [1, 2, 3, 4, 5], times: ['09:00'], paused: false },
      'instagram:ig1': { weekdays: [1, 2, 3, 4, 5], times: ['19:00'], paused: false }
    }

    render(
      <ConfigProvider theme={handleTtTheme}>
        <OverviewPage
          connections={makeConnections()}
          channels={makeChannels()}
          queue={makeQueue()}
          channelSchedules={schedules}
          onOpenChannelQueue={onOpenChannelQueue}
          onImportForChannel={onImportForChannel}
          onReconnectConnection={onReconnectConnection}
          onOpenSettings={onOpenSettings}
        />
      </ConfigProvider>
    )

    expect(screen.getByText('1 / 2')).toBeInTheDocument()
    expect(screen.getByText('20/12/2026')).toBeInTheDocument()
    expect(screen.getAllByText('Cần kết nối lại').length).toBeGreaterThan(0)
    expect(screen.queryByText('Page Đã Tắt')).not.toBeInTheDocument()

    fireEvent.click(screen.getAllByText('Xem hàng đợi')[0])
    expect(onOpenChannelQueue).toHaveBeenCalledWith('facebook:p1')

    fireEvent.click(screen.getAllByText('Nhập Excel')[0])
    expect(onImportForChannel).toHaveBeenCalledWith('facebook:p1')

    fireEvent.click(screen.getByText('Kết nối lại'))
    expect(onReconnectConnection).toHaveBeenCalledWith('meta:u2')
  })

  it('renders OverviewPage empty state leading to Accounts & Settings when no channels exist', () => {
    const onOpenSettings = vi.fn()

    render(
      <ConfigProvider theme={handleTtTheme}>
        <OverviewPage
          connections={[]}
          channels={[]}
          queue={[]}
          channelSchedules={{}}
          onOpenChannelQueue={vi.fn()}
          onImportForChannel={vi.fn()}
          onReconnectConnection={vi.fn()}
          onOpenSettings={onOpenSettings}
        />
      </ConfigProvider>
    )

    fireEvent.click(screen.getByRole('button', { name: 'Kết nối tài khoản' }))
    expect(onOpenSettings).toHaveBeenCalledTimes(1)
  })

  it('renders YouTube channel badge and reconnect alert in OverviewPage and YouTube filter in AuditLogPage', async () => {
    const onReconnectConnection = vi.fn()
    const onFilterChange = vi.fn()
    const ytConnection: PlatformConnectionSummary = {
      id: 'youtube:yt1',
      provider: 'youtube',
      externalAccountId: 'UC-yt1',
      name: 'Kênh Google Shorts',
      appId: 'yt-client-1',
      configId: '',
      graphVersion: 'youtube-v3',
      status: 'reconnect_required',
      lastError: null,
      grantedScopes: ['https://www.googleapis.com/auth/youtube.upload'],
      declinedScopes: [],
      connectedAt: '2026-12-10T01:00:00.000Z',
      updatedAt: '2026-12-10T01:00:00.000Z'
    }
    const ytChannel: Channel = {
      id: 'youtube:UC-yt1',
      name: 'Shorts Channel',
      platform: 'youtube',
      connectionId: 'youtube:yt1',
      enabled: true,
      linkedPageId: null,
      lastImportDir: null,
      youtubePrivacy: 'public',
      youtubeMadeForKids: false
    }

    const { unmount } = render(
      <ConfigProvider theme={handleTtTheme}>
        <OverviewPage
          connections={[ytConnection]}
          channels={[ytChannel]}
          queue={[]}
          channelSchedules={{
            'youtube:UC-yt1': { weekdays: [1, 2, 3, 4, 5], times: ['09:00'], paused: false }
          }}
          onOpenChannelQueue={vi.fn()}
          onImportForChannel={vi.fn()}
          onReconnectConnection={onReconnectConnection}
          onOpenSettings={vi.fn()}
        />
      </ConfigProvider>
    )

    expect(screen.getByText('YouTube')).toBeInTheDocument()
    expect(screen.getByText('Shorts Channel')).toBeInTheDocument()
    expect(screen.getByText('Phiên đăng nhập YouTube đã hết hạn.')).toBeInTheDocument()
    expect(screen.getByText('Có 1 tài khoản cần kết nối lại')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Kết nối lại' }))
    expect(onReconnectConnection).toHaveBeenCalledWith('youtube:yt1')

    unmount()

    render(
      <ConfigProvider theme={handleTtTheme}>
        <AuditLogPage
          connections={[...makeConnections(), ytConnection]}
          channels={[...makeChannels(), ytChannel]}
          events={[
            {
              id: 21,
              createdAt: '2026-12-15T02:00:00.000Z',
              level: 'info',
              category: 'auth',
              connectionId: 'youtube:yt1',
              channelId: 'youtube:UC-yt1',
              queueItemId: null,
              summary: 'Kết nối tài khoản YouTube thành công',
              detail: null
            }
          ]}
          onFilterChange={onFilterChange}
        />
      </ConfigProvider>
    )

    expect(screen.getByText('Shorts Channel · Kênh Google Shorts')).toBeInTheDocument()

    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Tài khoản' }))
    fireEvent.click(await screen.findByText('Kênh Google Shorts (YouTube)'))

    await waitFor(() => {
      expect(onFilterChange).toHaveBeenCalledWith({ connectionId: 'youtube:yt1' })
    })
  })

  it('renders AuditLogPage localized rows and emits filter updates', async () => {
    const onFilterChange = vi.fn()
    const events: AuditEvent[] = [
      {
        id: 11,
        createdAt: '2026-12-15T02:00:00.000Z',
        level: 'warning',
        category: 'publish',
        connectionId: 'meta:u1',
        channelId: 'facebook:p1',
        queueItemId: 42,
        summary: 'Tạm thử lại sau 1 phút',
        detail: 'HTTP 503'
      }
    ]

    render(
      <ConfigProvider theme={handleTtTheme}>
        <AuditLogPage
          connections={makeConnections()}
          channels={makeChannels()}
          events={events}
          onFilterChange={onFilterChange}
        />
      </ConfigProvider>
    )

    expect(screen.getByText('Tạm thử lại sau 1 phút')).toBeInTheDocument()
    expect(screen.getByText('Đăng bài')).toBeInTheDocument()
    expect(screen.getByText('Cảnh báo')).toBeInTheDocument()
    expect(screen.getByText('Page Chính · Tài khoản Chính · Bài #42')).toBeInTheDocument()

    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Mức độ' }))
    fireEvent.click(await screen.findByText('Cảnh báo & Lỗi'))

    await waitFor(() => {
      expect(onFilterChange).toHaveBeenCalledWith({ level: 'warning_or_error' })
    })
  })

  it('uses fixed table layout on OverviewPage and AuditLogPage with wrapping for long IDs', () => {
    const longDetail =
      'Client ID 1057837908211-camqlgp3883juhuaunjotop6774ntfv7.apps.googleusercontent.com · 1 kênh'
    const longSummary = 'Kết nối tài khoản YouTube: Tiếp Phạm'
    const { container, unmount } = render(
      <ConfigProvider theme={handleTtTheme}>
        <OverviewPage
          connections={makeConnections()}
          channels={makeChannels()}
          queue={makeQueue()}
          channelSchedules={{}}
          onOpenChannelQueue={vi.fn()}
          onImportForChannel={vi.fn()}
          onReconnectConnection={vi.fn()}
          onOpenSettings={vi.fn()}
        />
      </ConfigProvider>
    )

    const overviewTable = container.querySelector('.ant-table-content table') as HTMLElement | null
    expect(overviewTable).not.toBeNull()
    expect(overviewTable!.style.tableLayout).toBe('fixed')
    expect(overviewTable!.style.width).toBe('960px')
    expect(overviewTable!.style.minWidth).toBe('100%')

    unmount()

    const { container: auditContainer } = render(
      <ConfigProvider theme={handleTtTheme}>
        <AuditLogPage
          connections={makeConnections()}
          channels={makeChannels()}
          events={[
            {
              id: 99,
              createdAt: '2026-12-16T06:55:43.000Z',
              level: 'info',
              category: 'auth',
              connectionId: 'meta:u1',
              channelId: 'facebook:p1',
              queueItemId: null,
              summary: longSummary,
              detail: longDetail
            }
          ]}
          onFilterChange={vi.fn()}
        />
      </ConfigProvider>
    )

    const auditTable = auditContainer.querySelector(
      '.ant-table-content table'
    ) as HTMLElement | null
    expect(auditTable).not.toBeNull()
    expect(auditTable!.style.tableLayout).toBe('fixed')
    expect(auditTable!.style.width).toBe('920px')
    expect(auditTable!.style.minWidth).toBe('100%')
    expect(screen.getByText(longSummary)).toHaveClass('table-wrap-cell')
    expect(screen.getByText(longDetail)).toHaveClass('table-wrap-cell')
  })
})

describe('App navigation state resets', () => {
  const originalApi = (window as { api?: ImportApi }).api

  afterEach(() => {
    ;(window as { api?: ImportApi }).api = originalApi
  })

  function installAppApiMock(overrides: Partial<ImportApi> = {}): ImportApi {
    const apiMock: ImportApi = {
      channels: vi.fn().mockResolvedValue(makeChannels()),
      connections: vi.fn().mockResolvedValue(makeConnections()),
      connect: vi.fn().mockResolvedValue([]),
      connectAccount: vi.fn(),
      connectYoutubeAccount: vi.fn(),
      reconnectConnection: vi.fn().mockResolvedValue({
        connection: makeConnections()[1],
        channels: makeChannels(),
        reassignedChannelIds: []
      }),
      disconnectConnection: vi.fn().mockResolvedValue(undefined),
      setChannelEnabled: vi.fn(),
      appSettings: vi.fn().mockResolvedValue({
        defaultMetaAppId: 'app-1',
        defaultMetaConfigId: 'cfg-1',
        defaultMetaGraphVersion: 'v26.0',
        maxConcurrentUploads: 2
      }),
      updateAppSettings: vi.fn(),
      auditEvents: vi.fn().mockResolvedValue([]),
      preview: vi.fn().mockResolvedValue(null),
      save: vi.fn().mockResolvedValue(0),
      queue: vi.fn().mockResolvedValue(makeQueue()),
      updateScheduled: vi.fn(),
      unlockScheduled: vi.fn(),
      requeueReview: vi.fn(),
      scheduler: vi.fn().mockResolvedValue(makeScheduler()),
      setScheduler: vi.fn(),
      setKeepInTray: vi.fn(),
      setOpenAtLogin: vi.fn(),
      setNotifications: vi.fn(),
      retryComment: vi.fn(),
      resumeInstagram: vi.fn(),
      channelSchedule: vi.fn().mockResolvedValue({
        weekdays: [1, 2, 3, 4, 5],
        times: ['09:00'],
        paused: false
      }),
      setChannelSchedule: vi.fn(),
      applyScheduleBulk: vi.fn(),
      moveScheduled: vi.fn(),
      cancelScheduled: vi.fn(),
      cancelBulk: vi.fn().mockResolvedValue({ cancelledIds: [], skippedCount: 0 }),
      requeueReviewBulk: vi.fn().mockResolvedValue({ requeuedIds: [], skippedCount: 0 }),
      reorderChannelItem: vi.fn().mockResolvedValue([]),
      shuffleChannelQueue: vi.fn().mockResolvedValue(0),
      ...overrides
    }
    ;(window as { api?: ImportApi }).api = apiMock
    return apiMock
  }

  it('clears stale notice when navigating from OverviewPage Xem hàng đợi', async () => {
    installAppApiMock({
      reconnectConnection: vi.fn().mockResolvedValueOnce({
        connection: makeConnections()[1],
        channels: makeChannels(),
        reassignedChannelIds: []
      })
    })

    render(<App />)
    expect(await screen.findByText('Tự động đăng: Đang chạy')).toBeInTheDocument()

    fireEvent.click(screen.getByText('Kết nối lại'))
    expect(await screen.findByText('Đã kết nối lại tài khoản Tài khoản Phụ.')).toBeInTheDocument()

    fireEvent.click(screen.getAllByText('Xem hàng đợi')[0])
    expect(await screen.findByText('Hàng đợi & Lịch đăng')).toBeInTheDocument()
    expect(screen.queryByText('Đã kết nối lại tài khoản Tài khoản Phụ.')).not.toBeInTheDocument()
  })

  it('clears stale error when navigating from OverviewPage Mở Tài khoản & Cài đặt', async () => {
    installAppApiMock({
      reconnectConnection: vi.fn().mockRejectedValueOnce(new Error('Kết nối thất bại'))
    })

    render(<App />)
    expect(await screen.findByText('Tự động đăng: Đang chạy')).toBeInTheDocument()

    fireEvent.click(screen.getByText('Kết nối lại'))
    expect(await screen.findByText('Kết nối thất bại')).toBeInTheDocument()

    fireEvent.click(screen.getByText('Mở Tài khoản & Cài đặt'))
    expect(await screen.findByText('Cấu hình Meta App mặc định')).toBeInTheDocument()
    expect(screen.queryByText('Kết nối thất bại')).not.toBeInTheDocument()
  })

  it('resets audit filter and reloads unfiltered events when returning to Nhật ký', async () => {
    const allEvents: AuditEvent[] = [
      {
        id: 1,
        createdAt: '2026-12-15T02:00:00.000Z',
        level: 'info',
        category: 'system',
        connectionId: null,
        channelId: null,
        queueItemId: null,
        summary: 'Sự kiện thông tin chung',
        detail: null
      },
      {
        id: 2,
        createdAt: '2026-12-15T02:05:00.000Z',
        level: 'error',
        category: 'publish',
        connectionId: 'meta:u1',
        channelId: 'facebook:p1',
        queueItemId: 1,
        summary: 'Sự kiện lỗi đăng bài',
        detail: 'HTTP 500'
      }
    ]

    const auditEventsMock = vi.fn(async (filter: AuditFilter = {}) => {
      if (filter.level === 'warning_or_error') {
        return allEvents.filter((event) => event.level !== 'info')
      }
      return allEvents
    })

    installAppApiMock({ auditEvents: auditEventsMock })

    render(<App />)
    expect(await screen.findByText('Tổng quan vận hành')).toBeInTheDocument()

    fireEvent.click(screen.getByText('Nhật ký'))
    expect(await screen.findByText('Sự kiện thông tin chung')).toBeInTheDocument()
    expect(screen.getByText('Sự kiện lỗi đăng bài')).toBeInTheDocument()

    fireEvent.mouseDown(screen.getByRole('combobox', { name: 'Mức độ' }))
    fireEvent.click(await screen.findByText('Cảnh báo & Lỗi'))

    await waitFor(() => {
      expect(auditEventsMock).toHaveBeenLastCalledWith({ level: 'warning_or_error' })
      expect(screen.queryByText('Sự kiện thông tin chung')).not.toBeInTheDocument()
    })

    fireEvent.click(screen.getByText('Tổng quan'))
    expect(await screen.findByText('Tổng quan vận hành')).toBeInTheDocument()

    auditEventsMock.mockClear()
    fireEvent.click(screen.getByText('Nhật ký'))

    await waitFor(() => {
      expect(auditEventsMock).toHaveBeenCalledWith({})
      expect(screen.getByText('Sự kiện thông tin chung')).toBeInTheDocument()
      expect(screen.getByText('Sự kiện lỗi đăng bài')).toBeInTheDocument()
      expect(screen.queryByText('Cảnh báo & Lỗi')).not.toBeInTheDocument()
    })
  })

  it('wires App with YouTube channels on Overview and connectYoutubeAccount from Accounts & Settings', async () => {
    const ytConnection: PlatformConnectionSummary = {
      id: 'youtube:yt1',
      provider: 'youtube',
      externalAccountId: 'UC-yt1',
      name: 'Kênh Google Shorts',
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
    const ytChannel: Channel = {
      id: 'youtube:UC-yt1',
      name: 'Shorts Channel',
      platform: 'youtube',
      connectionId: 'youtube:yt1',
      enabled: true,
      linkedPageId: null,
      lastImportDir: null,
      youtubePrivacy: 'public',
      youtubeMadeForKids: false
    }

    const connectYoutubeMock = vi.fn().mockResolvedValue({
      connection: ytConnection,
      channels: [ytChannel],
      reassignedChannelIds: []
    })

    installAppApiMock({
      connections: vi.fn().mockResolvedValue([ytConnection]),
      channels: vi.fn().mockResolvedValue([ytChannel]),
      connectYoutubeAccount: connectYoutubeMock,
      appSettings: vi.fn().mockResolvedValue({
        defaultMetaAppId: '',
        defaultMetaConfigId: '',
        defaultMetaGraphVersion: 'v26.0',
        maxConcurrentUploads: 2,
        defaultYoutubeClientId: 'yt-client-1',
        hasDefaultYoutubeClientSecret: true
      })
    })

    render(<App />)
    expect(await screen.findByText('Shorts Channel')).toBeInTheDocument()
    expect(screen.getByText('YouTube')).toBeInTheDocument()

    fireEvent.click(screen.getByText('Tài khoản & Cài đặt'))
    expect(await screen.findByText('Đã lưu Client Secret được mã hóa')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Thêm tài khoản YouTube' }))
    const dialog = await screen.findByRole('dialog')
    fireEvent.click(dialog.querySelector('button.ant-btn-primary')!)

    await waitFor(() => {
      expect(connectYoutubeMock).toHaveBeenCalledWith(undefined)
    })
  })
})
