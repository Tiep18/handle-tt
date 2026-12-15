import './testSetup'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ConfigProvider } from 'antd'
import { describe, expect, it, vi } from 'vitest'
import type {
  AuditEvent,
  Channel,
  ChannelSchedule,
  MetaConnectionSummary,
  QueueItem,
  SchedulerSettings
} from '../../../src/shared/importTypes'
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

function makeConnections(): MetaConnectionSummary[] {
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
      </ConfigProvider>
    )

    expect(screen.getByText('Facebook')).toBeInTheDocument()
    expect(screen.getByText('IG Shop')).toBeInTheDocument()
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

    fireEvent.click(screen.getByRole('button', { name: 'Kết nối tài khoản Meta' }))
    expect(onOpenSettings).toHaveBeenCalledTimes(1)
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
})
