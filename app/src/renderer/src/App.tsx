import { Alert, ConfigProvider } from 'antd'
import { useCallback, useEffect, useRef, useState } from 'react'
import type {
  AppSettings,
  AppSettingsPatch,
  AuditEvent,
  AuditFilter,
  Channel,
  ChannelSchedule,
  PlatformConnectionSummary,
  QueueItem,
  SchedulerSettings,
  UpdateScheduledInput,
  YouTubePrivacyStatus
} from '../../shared/importTypes'
import { AppShell } from './components/AppShell'
import { AccountsSettingsPage } from './pages/AccountsSettingsPage'
import { AuditLogPage } from './pages/AuditLogPage'
import { ImportPage } from './pages/ImportPage'
import { OverviewPage } from './pages/OverviewPage'
import { QueuePage, type QueueStatusTab } from './pages/QueuePage'
import { type AppRoute, formatIpcError, handleTtTheme, queueIssueStates } from './styles/theme'
import './assets/workspace.css'

const DEFAULT_APP_SETTINGS: AppSettings = {
  defaultMetaAppId: '',
  defaultMetaConfigId: '',
  defaultMetaGraphVersion: 'v26.0',
  maxConcurrentUploads: 2,
  defaultYoutubeClientId: '',
  hasDefaultYoutubeClientSecret: false
}

async function fetchChannelSchedules(
  channelList: Channel[]
): Promise<Record<string, ChannelSchedule>> {
  const entries = await Promise.all(
    channelList.map(async (channel) => {
      const schedule = await window.api.channelSchedule(channel.id)
      return [channel.id, schedule] as const
    })
  )
  return Object.fromEntries(entries)
}

function App(): React.JSX.Element {
  const [activePage, setActivePage] = useState<AppRoute>('overview')
  const [connections, setConnections] = useState<PlatformConnectionSummary[]>([])
  const [channels, setChannels] = useState<Channel[]>([])
  const [queue, setQueue] = useState<QueueItem[]>([])
  const [scheduler, setScheduler] = useState<SchedulerSettings | null>(null)
  const [appSettings, setAppSettings] = useState<AppSettings>(DEFAULT_APP_SETTINGS)
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([])
  const [channelSchedules, setChannelSchedules] = useState<Record<string, ChannelSchedule>>({})
  const [queueChannelId, setQueueChannelId] = useState<string | null>(null)
  const [queueStatusTab, setQueueStatusTab] = useState<QueueStatusTab>('waiting')
  const [importInitialChannelId, setImportInitialChannelId] = useState<string | undefined>(
    undefined
  )
  const [importSessionKey, setImportSessionKey] = useState(0)
  const [auditSessionKey, setAuditSessionKey] = useState(0)
  const [busy, setBusy] = useState(true)
  const [auditLoading, setAuditLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const auditFilterRef = useRef<AuditFilter>({})
  const auditRequestIdRef = useRef(0)

  const loadItemAuditEvents = useCallback(
    (queueItemId: number) => window.api.auditEvents({ queueItemId, limit: 20 }),
    []
  )

  const loadAuditEvents = useCallback((nextFilter: AuditFilter): void => {
    auditFilterRef.current = nextFilter
    const requestId = ++auditRequestIdRef.current
    setAuditLoading(true)
    void window.api
      .auditEvents(nextFilter)
      .then((events) => {
        if (auditRequestIdRef.current === requestId) {
          setAuditEvents(events)
        }
      })
      .catch((reason) => {
        if (auditRequestIdRef.current === requestId) {
          setError(formatIpcError(reason))
        }
      })
      .finally(() => {
        if (auditRequestIdRef.current === requestId) {
          setAuditLoading(false)
        }
      })
  }, [])

  const refreshState = useCallback(async (includeSchedules = false): Promise<void> => {
    const requestId = auditRequestIdRef.current
    const [nextConnections, nextChannels, nextQueue, nextScheduler, nextAppSettings, nextEvents] =
      await Promise.all([
        window.api.connections(),
        window.api.channels(),
        window.api.queue(),
        window.api.scheduler(),
        window.api.appSettings(),
        window.api.auditEvents(auditFilterRef.current)
      ])
    setConnections(nextConnections)
    setChannels(nextChannels)
    setQueue(nextQueue)
    setScheduler(nextScheduler)
    setAppSettings(nextAppSettings)
    if (auditRequestIdRef.current === requestId) {
      setAuditEvents(nextEvents)
    }
    if (includeSchedules) {
      setChannelSchedules(await fetchChannelSchedules(nextChannels))
    }
  }, [])

  useEffect(() => {
    let active = true
    void refreshState(true)
      .catch((reason) => {
        if (active) setError(formatIpcError(reason))
      })
      .finally(() => {
        if (active) setBusy(false)
      })

    const timer = setInterval(() => {
      const requestId = auditRequestIdRef.current
      void Promise.all([
        window.api.queue(),
        window.api.scheduler(),
        window.api.connections(),
        window.api.auditEvents(auditFilterRef.current)
      ])
        .then(([nextQueue, nextScheduler, nextConnections, nextEvents]) => {
          if (!active) return
          setQueue(nextQueue)
          setScheduler(nextScheduler)
          setConnections(nextConnections)
          if (auditRequestIdRef.current === requestId) {
            setAuditEvents(nextEvents)
          }
        })
        .catch((reason) => {
          if (active) setError(formatIpcError(reason))
        })
    }, 5000)

    return () => {
      active = false
      clearInterval(timer)
    }
  }, [refreshState])

  async function runGlobalAction(
    action: () => Promise<void>,
    successMessage?: string
  ): Promise<void> {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
      if (successMessage) setNotice(successMessage)
    } catch (reason) {
      setError(formatIpcError(reason))
    } finally {
      setBusy(false)
    }
  }

  function openImportView(channelId?: string): void {
    setError('')
    setNotice('')
    if (activePage === 'audit') {
      auditFilterRef.current = {}
      auditRequestIdRef.current++
    }
    setImportInitialChannelId(channelId)
    setImportSessionKey((current) => current + 1)
    setActivePage('import')
  }

  function navigate(page: AppRoute): void {
    setError('')
    setNotice('')
    if (page === 'import') {
      openImportView(undefined)
      return
    }
    if (page === 'audit') {
      setAuditSessionKey((current) => current + 1)
      loadAuditEvents({})
    } else if (activePage === 'audit') {
      auditFilterRef.current = {}
      auditRequestIdRef.current++
    }
    setActivePage(page)
  }

  const issueCount =
    queue.filter((item) => queueIssueStates.has(item.state)).length +
    connections.filter((connection) => connection.status === 'reconnect_required').length

  const handleSaveYoutubeOptions = useCallback(
    async (
      channelId: string,
      options: { privacyStatus: YouTubePrivacyStatus; madeForKids: boolean }
    ): Promise<void> => {
      if (!window.api.setChannelYoutubeOptions) {
        throw new Error('Tính năng cài đặt YouTube chưa khả dụng.')
      }
      await window.api.setChannelYoutubeOptions(channelId, options)
      await refreshState(false)
    },
    [refreshState]
  )

  return (
    <ConfigProvider theme={handleTtTheme}>
      <AppShell
        activePage={activePage}
        onNavigate={navigate}
        scheduler={scheduler}
        issueCount={issueCount}
        busy={busy}
        onToggleScheduler={(enabled) =>
          void runGlobalAction(async () => {
            setScheduler(await window.api.setScheduler(enabled))
          })
        }
        onQuickImport={() => openImportView(undefined)}
        onOpenIssues={() => {
          setQueueChannelId(null)
          setQueueStatusTab('issues')
          navigate('queue')
        }}
      >
        <div className="app-global-alerts">
          {error && (
            <Alert type="error" showIcon title={error} closable={{ onClose: () => setError('') }} />
          )}
          {notice && (
            <Alert
              type="success"
              showIcon
              title={notice}
              closable={{ onClose: () => setNotice('') }}
            />
          )}
        </div>

        {activePage === 'overview' && (
          <OverviewPage
            connections={connections}
            channels={channels}
            queue={queue}
            channelSchedules={channelSchedules}
            busy={busy}
            onOpenChannelQueue={(channelId) => {
              setQueueChannelId(channelId)
              setQueueStatusTab('waiting')
              navigate('queue')
            }}
            onImportForChannel={(channelId) => openImportView(channelId)}
            onReconnectConnection={(connectionId) =>
              void runGlobalAction(async () => {
                const result = await window.api.reconnectConnection(connectionId)
                await refreshState(true)
                setNotice(`Đã kết nối lại tài khoản ${result.connection.name}.`)
              })
            }
            onOpenSettings={() => navigate('settings')}
          />
        )}

        {activePage === 'queue' && (
          <QueuePage
            connections={connections}
            channels={channels}
            queue={queue}
            channelSchedules={channelSchedules}
            auditEvents={auditEvents}
            schedulerEnabled={Boolean(scheduler?.enabled)}
            busy={busy}
            selectedChannelId={queueChannelId}
            onSelectChannel={setQueueChannelId}
            statusTab={queueStatusTab}
            onStatusTabChange={setQueueStatusTab}
            onImportForChannel={(channelId) => openImportView(channelId)}
            onSaveChannelSchedule={async (channelId, settings) => {
              const saved = await window.api.setChannelSchedule(channelId, settings)
              setChannelSchedules((current) => ({ ...current, [channelId]: saved }))
              await refreshState(false)
            }}
            onSaveYoutubeOptions={handleSaveYoutubeOptions}
            onApplyScheduleBulk={async (input) => {
              await window.api.applyScheduleBulk(input)
              await refreshState(true)
            }}
            onUpdateScheduled={async (id: number, input: UpdateScheduledInput) => {
              await window.api.updateScheduled(id, input)
              await refreshState(false)
            }}
            onMoveScheduled={async (id, scheduledAt) => {
              await window.api.moveScheduled(id, scheduledAt)
              await refreshState(false)
            }}
            onUnlockScheduled={async (id) => {
              await window.api.unlockScheduled(id)
              await refreshState(false)
            }}
            onCancelScheduled={async (id) => {
              await window.api.cancelScheduled(id)
              await refreshState(false)
            }}
            onRetryComment={async (id) => {
              await window.api.retryComment(id)
              await refreshState(false)
            }}
            onResumeInstagram={async (id) => {
              const message = await window.api.resumeInstagram(id)
              await refreshState(false)
              return message
            }}
            onRequeueReview={async (id) => {
              await window.api.requeueReview(id)
              await refreshState(false)
            }}
            onCancelBulk={async (ids) => {
              const result = await window.api.cancelBulk(ids)
              await refreshState(false)
              setError('')
              if (result.cancelledIds.length > 0) {
                setNotice(
                  result.skippedCount > 0
                    ? `Đã hủy ${result.cancelledIds.length} mục (bỏ qua ${result.skippedCount} mục đang chạy hoặc không thể hủy).`
                    : `Đã hủy ${result.cancelledIds.length} mục trong hàng đợi.`
                )
              } else if (result.skippedCount > 0) {
                setNotice(
                  'Không có mục nào được hủy vì các mục đã chọn đang chạy hoặc đã kết thúc.'
                )
              }
              return result
            }}
            onRequeueReviewBulk={async (ids) => {
              const result = await window.api.requeueReviewBulk(ids)
              await refreshState(false)
              setError('')
              if (result.requeuedIds.length > 0) {
                setNotice(
                  result.skippedCount > 0
                    ? `Đã xếp lại lịch ${result.requeuedIds.length} bài (bỏ qua ${result.skippedCount} bài đã có ID trên nền tảng hoặc không hợp lệ).`
                    : `Đã xếp lại lịch ${result.requeuedIds.length} bài vào khung giờ rảnh tiếp theo.`
                )
              } else if (result.skippedCount > 0) {
                setNotice(
                  'Không có bài nào được xếp lại lịch vì các bài đã chọn đã có ID trên nền tảng hoặc không thuộc trạng thái cần kiểm tra.'
                )
              }
              return result
            }}
            onReorderItem={async (id, direction) => {
              await window.api.reorderChannelItem(id, direction)
              await refreshState(false)
              setError('')
              setNotice(
                direction === 'up'
                  ? 'Đã đưa bài lên khung giờ đăng sớm hơn.'
                  : 'Đã đưa bài xuống khung giờ đăng muộn hơn.'
              )
            }}
            onShuffleChannel={async (channelId) => {
              const count = await window.api.shuffleChannelQueue(channelId)
              await refreshState(false)
              setError('')
              setNotice(
                count > 0
                  ? `Đã trộn thứ tự ${count} bài chờ đăng (giữ nguyên các bài Đặt tay).`
                  : 'Cần ít nhất 2 bài chờ đăng chưa khóa để trộn thứ tự.'
              )
              return count
            }}
            onLoadItemAuditEvents={loadItemAuditEvents}
          />
        )}

        {activePage === 'import' && (
          <ImportPage
            key={importSessionKey}
            connections={connections}
            channels={channels}
            initialChannelId={importInitialChannelId}
            busy={busy}
            onPreview={(preferredChannelId) => window.api.preview(preferredChannelId)}
            onPreviewFile={async (file, preferredChannelId) => {
              if (!window.api.previewFile) {
                throw new Error('Tính năng kéo-thả file Excel chưa khả dụng.')
              }
              return window.api.previewFile(file, preferredChannelId)
            }}
            onSave={async (input) => {
              const count = await window.api.save(input)
              await refreshState(true)
              return count
            }}
            onOpenSettings={() => navigate('settings')}
          />
        )}

        {activePage === 'audit' && (
          <AuditLogPage
            key={auditSessionKey}
            connections={connections}
            channels={channels}
            events={auditEvents}
            loading={auditLoading}
            onFilterChange={loadAuditEvents}
          />
        )}

        {activePage === 'settings' && (
          <AccountsSettingsPage
            connections={connections}
            channels={channels}
            appSettings={appSettings}
            scheduler={scheduler}
            busy={busy}
            onSaveAppSettings={async (patch: AppSettingsPatch) => {
              setAppSettings(await window.api.updateAppSettings(patch))
            }}
            onConnectAccount={async (config) => {
              const result = await window.api.connectAccount(config)
              await refreshState(true)
              if (result.reassignedChannelIds.length > 0) {
                setNotice(
                  `Đã kết nối ${result.connection.name} và cập nhật ${result.reassignedChannelIds.length} kênh.`
                )
              }
            }}
            onConnectYoutubeAccount={async (config) => {
              if (!window.api.connectYoutubeAccount) {
                throw new Error('Tính năng kết nối YouTube chưa khả dụng.')
              }
              const result = await window.api.connectYoutubeAccount(config)
              await refreshState(true)
              if (result.reassignedChannelIds.length > 0) {
                setNotice(
                  `Đã kết nối ${result.connection.name} và cập nhật ${result.reassignedChannelIds.length} kênh.`
                )
              } else {
                setNotice(`Đã kết nối tài khoản YouTube ${result.connection.name}.`)
              }
            }}
            onReconnectConnection={async (connectionId) => {
              const result = await window.api.reconnectConnection(connectionId)
              await refreshState(true)
              setNotice(`Đã kết nối lại tài khoản ${result.connection.name}.`)
            }}
            onDisconnectConnection={async (connectionId) => {
              await window.api.disconnectConnection(connectionId)
              await refreshState(true)
            }}
            onToggleChannelEnabled={async (channelId, enabled) => {
              await window.api.setChannelEnabled(channelId, enabled)
              await refreshState(true)
            }}
            onUpdateDesktopSettings={{
              setKeepInTray: async (enabled) => {
                setScheduler(await window.api.setKeepInTray(enabled))
              },
              setOpenAtLogin: async (enabled) => {
                setScheduler(await window.api.setOpenAtLogin(enabled))
              },
              setNotifications: async (enabled) => {
                setScheduler(await window.api.setNotifications(enabled))
              }
            }}
          />
        )}
      </AppShell>
    </ConfigProvider>
  )
}

export default App
