import {
  Alert,
  Button,
  Card,
  Input,
  Popconfirm,
  Space,
  Switch,
  Table,
  Tabs,
  Tag,
  Typography
} from 'antd'
import type { TableColumnsType, TableProps } from 'antd'
import { useState } from 'react'
import type {
  AuditEvent,
  BulkCancelResult,
  BulkRequeueResult,
  Channel,
  ChannelSchedule,
  PlatformConnectionSummary,
  QueueItem,
  UpdateScheduledInput,
  YouTubePrivacyStatus
} from '../../../shared/importTypes'
import { ChannelScheduleDrawer } from '../components/ChannelScheduleDrawer'
import { PlatformBadge } from '../components/PlatformBadge'
import { QueueItemDrawer } from '../components/QueueItemDrawer'
import {
  QUEUE_STATE_META,
  formatIpcError,
  formatVietnamDate,
  formatVietnamDateTime,
  queueIssueStates,
  queueWaitingStates
} from '../styles/theme'

export type QueueStatusTab = 'waiting' | 'issues' | 'completed' | 'cancelled'
export type QueueQuickFilter = 'all' | 'facebook' | 'instagram' | 'youtube' | 'issues'

export interface QueuePageProps {
  connections: PlatformConnectionSummary[]
  channels: Channel[]
  queue: QueueItem[]
  channelSchedules: Record<string, ChannelSchedule>
  auditEvents: AuditEvent[]
  schedulerEnabled?: boolean
  busy?: boolean
  selectedChannelId?: string | null
  initialChannelId?: string | null
  onSelectChannel?: (channelId: string | null) => void
  statusTab?: QueueStatusTab
  initialStatusTab?: QueueStatusTab
  onStatusTabChange?: (tab: QueueStatusTab) => void
  onImportForChannel: (channelId?: string) => void
  onSaveChannelSchedule: (channelId: string, settings: ChannelSchedule) => Promise<void>
  onSaveYoutubeOptions?: (
    channelId: string,
    options: { privacyStatus: YouTubePrivacyStatus; madeForKids: boolean }
  ) => Promise<void>
  onApplyScheduleBulk: (input: {
    settings: ChannelSchedule
    channelIds: string[]
    includePaused?: boolean
  }) => Promise<void>
  onUpdateScheduled: (id: number, input: UpdateScheduledInput) => Promise<void>
  onMoveScheduled: (id: number, scheduledAt: string) => Promise<void>
  onUnlockScheduled: (id: number) => Promise<void>
  onCancelScheduled: (id: number) => Promise<void>
  onRetryComment: (id: number) => Promise<void>
  onResumeInstagram: (id: number) => Promise<string | void>
  onRequeueReview: (id: number) => Promise<void>
  onCancelBulk?: (ids: number[]) => Promise<BulkCancelResult | void>
  onRequeueReviewBulk?: (ids: number[]) => Promise<BulkRequeueResult | void>
  onReorderItem?: (id: number, direction: 'up' | 'down') => Promise<void>
  onShuffleChannel?: (channelId: string) => Promise<number | void>
  onLoadItemAuditEvents?: (queueItemId: number) => Promise<AuditEvent[]>
}

const DEFAULT_SCHEDULE: ChannelSchedule = {
  weekdays: [0, 1, 2, 3, 4, 5, 6],
  times: ['09:00', '12:00', '19:00'],
  paused: false,
  excludedDates: [],
  pausedRanges: []
}

const QUICK_FILTERS: Array<{ key: QueueQuickFilter; label: string }> = [
  { key: 'all', label: 'Tất cả' },
  { key: 'facebook', label: 'FB' },
  { key: 'instagram', label: 'IG' },
  { key: 'youtube', label: 'YT' },
  { key: 'issues', label: 'Có lỗi' }
]

const IN_FLIGHT_STATES: ReadonlySet<QueueItem['state']> = new Set([
  'publishing',
  'comment_pending',
  'commenting'
])

function isRowSelectable(item: QueueItem, tab: QueueStatusTab): boolean {
  if (tab === 'waiting') return !IN_FLIGHT_STATES.has(item.state)
  if (tab === 'issues') return true
  return false
}

function formatBulkIssuesGuidance(
  selectedItems: QueueItem[],
  requeueEligibleCount: number
): string {
  const remoteIdCount = selectedItems.filter(
    (item) => item.state === 'review' && item.remotePostId !== null
  ).length
  const commentIssueCount = selectedItems.filter((item) => item.state !== 'review').length

  if (remoteIdCount > 0 && requeueEligibleCount > 0) {
    return `Chỉ xếp lại ${requeueEligibleCount} bài chưa có ID trên nền tảng; bỏ qua ${remoteIdCount} bài đã có ID trên nền tảng để tránh đăng trùng.`
  }
  if (remoteIdCount > 0 && requeueEligibleCount === 0) {
    return 'Các bài đã chọn đã có ID trên nền tảng (hoặc lỗi bình luận) nên không thể xếp lại lịch tự động để tránh đăng trùng.'
  }
  if (requeueEligibleCount > 0 && commentIssueCount > 0) {
    return `Chỉ xếp lại ${requeueEligibleCount} bài chưa có ID trên nền tảng; bỏ qua ${commentIssueCount} bài lỗi bình luận.`
  }
  if (requeueEligibleCount > 0) {
    return `Sẽ xếp lại ${requeueEligibleCount} bài chưa có ID trên nền tảng vào các khung giờ rảnh tiếp theo.`
  }
  return 'Chỉ xếp lại được bài cần kiểm tra chưa có ID trên nền tảng.'
}

function computeDepletionIso(items: QueueItem[]): string | null {
  let maxMs = -Infinity
  let latestIso: string | null = null
  for (const item of items) {
    if (!queueWaitingStates.has(item.state)) continue
    const ms = Date.parse(item.scheduledAt)
    if (Number.isFinite(ms) && ms > maxMs) {
      maxMs = ms
      latestIso = item.scheduledAt
    }
  }
  return latestIso
}

/** Master-Detail queue workspace with left Channel Switcher, status tabs, and detail/schedule drawers. */
export function QueuePage({
  connections,
  channels,
  queue,
  channelSchedules,
  auditEvents,
  schedulerEnabled = true,
  busy = false,
  selectedChannelId: controlledChannelId,
  initialChannelId = null,
  onSelectChannel,
  statusTab: controlledStatusTab,
  initialStatusTab = 'waiting',
  onStatusTabChange,
  onImportForChannel,
  onSaveChannelSchedule,
  onSaveYoutubeOptions,
  onApplyScheduleBulk,
  onUpdateScheduled,
  onMoveScheduled,
  onUnlockScheduled,
  onCancelScheduled,
  onRetryComment,
  onResumeInstagram,
  onRequeueReview,
  onCancelBulk,
  onRequeueReviewBulk,
  onReorderItem,
  onShuffleChannel,
  onLoadItemAuditEvents
}: QueuePageProps): React.JSX.Element {
  const [internalChannelId, setInternalChannelId] = useState<string | null>(initialChannelId)
  const [internalTab, setInternalTab] = useState<QueueStatusTab>(initialStatusTab)
  const [search, setSearch] = useState('')
  const [quickFilter, setQuickFilter] = useState<QueueQuickFilter>('all')
  const [drawerItemId, setDrawerItemId] = useState<number | null>(null)
  const [scheduleDrawerOpen, setScheduleDrawerOpen] = useState(false)
  const [selectionState, setSelectionState] = useState<{ scopeKey: string; ids: number[] }>({
    scopeKey: '',
    ids: []
  })
  const [submittingAction, setSubmittingAction] = useState(false)
  const [pageError, setPageError] = useState('')

  const activeChannelId =
    controlledChannelId !== undefined ? controlledChannelId : internalChannelId
  const activeTab = controlledStatusTab !== undefined ? controlledStatusTab : internalTab
  const effectiveBusy = busy || submittingAction

  function selectChannel(nextId: string | null): void {
    setSelectionState({ scopeKey: '', ids: [] })
    if (controlledChannelId === undefined) setInternalChannelId(nextId)
    onSelectChannel?.(nextId)
  }

  function changeStatusTab(nextTab: QueueStatusTab): void {
    setSelectionState({ scopeKey: '', ids: [] })
    if (controlledStatusTab === undefined) setInternalTab(nextTab)
    onStatusTabChange?.(nextTab)
  }

  const enabledChannels = channels.filter((channel) => channel.enabled)
  const channelById = new Map(channels.map((channel) => [channel.id, channel]))
  const connectionById = new Map(connections.map((connection) => [connection.id, connection]))

  const waitingCountByChannel = new Map<string, number>()
  const issueCountByChannel = new Map<string, number>()
  let totalWaiting = 0
  let totalIssues = 0
  for (const item of queue) {
    if (queueWaitingStates.has(item.state)) {
      totalWaiting++
      waitingCountByChannel.set(
        item.channelId,
        (waitingCountByChannel.get(item.channelId) ?? 0) + 1
      )
    }
    if (queueIssueStates.has(item.state)) {
      totalIssues++
      issueCountByChannel.set(item.channelId, (issueCountByChannel.get(item.channelId) ?? 0) + 1)
    }
  }

  const normalizedSearch = search.trim().toLowerCase()
  const visibleChannels = enabledChannels.filter((channel) => {
    if (normalizedSearch && !channel.name.toLowerCase().includes(normalizedSearch)) {
      return false
    }
    if (quickFilter === 'facebook') return channel.platform === 'facebook'
    if (quickFilter === 'instagram') return channel.platform === 'instagram'
    if (quickFilter === 'youtube') return channel.platform === 'youtube'
    if (quickFilter === 'issues') {
      const connection = channel.connectionId ? connectionById.get(channel.connectionId) : undefined
      const hasChannelIssues = (issueCountByChannel.get(channel.id) ?? 0) > 0
      return connection?.status === 'reconnect_required' || hasChannelIssues
    }
    return true
  })

  const channelsByConnection = new Map<string, Channel[]>()
  const unassignedChannels: Channel[] = []
  for (const channel of visibleChannels) {
    if (channel.connectionId && connectionById.has(channel.connectionId)) {
      const list = channelsByConnection.get(channel.connectionId)
      if (list) list.push(channel)
      else channelsByConnection.set(channel.connectionId, [channel])
    } else {
      unassignedChannels.push(channel)
    }
  }

  const selectedChannel = activeChannelId
    ? (enabledChannels.find((channel) => channel.id === activeChannelId) ?? null)
    : null
  const selectedConnection = selectedChannel?.connectionId
    ? (connectionById.get(selectedChannel.connectionId) ?? null)
    : null
  const selectedSchedule = selectedChannel
    ? (channelSchedules[selectedChannel.id] ?? DEFAULT_SCHEDULE)
    : undefined

  const scopedQueue = selectedChannel
    ? queue.filter((item) => item.channelId === selectedChannel.id)
    : queue

  const waitingItems = scopedQueue.filter((item) => queueWaitingStates.has(item.state))
  const issueItems = scopedQueue.filter((item) => queueIssueStates.has(item.state))
  const completedItems = scopedQueue.filter((item) => item.state === 'completed')
  const cancelledItems = scopedQueue.filter((item) => item.state === 'cancelled')

  const displayedItems =
    activeTab === 'waiting'
      ? waitingItems
      : activeTab === 'issues'
        ? issueItems
        : activeTab === 'completed'
          ? completedItems
          : cancelledItems

  const selectionEnabled = activeTab === 'waiting' || activeTab === 'issues'
  const scopeKey = `${selectedChannel?.id ?? '__all__'}\0${activeTab}`
  const selectableIdSet = new Set(
    displayedItems.filter((item) => isRowSelectable(item, activeTab)).map((item) => item.id)
  )
  const activeSelectedIds = (selectionState.scopeKey === scopeKey ? selectionState.ids : []).filter(
    (id) => selectableIdSet.has(id)
  )
  const selectedIdSet = new Set(activeSelectedIds)
  const selectedItems = displayedItems.filter((item) => selectedIdSet.has(item.id))
  const requeueEligibleItems =
    activeTab === 'issues'
      ? selectedItems.filter((item) => item.state === 'review' && item.remotePostId === null)
      : []

  const isSingleChannelWaiting = selectedChannel !== null && activeTab === 'waiting'
  const unlockedScheduledItems = isSingleChannelWaiting
    ? [...waitingItems]
        .filter((item) => item.state === 'scheduled' && !item.locked)
        .sort(
          (a, b) =>
            (Date.parse(a.scheduledAt) || 0) - (Date.parse(b.scheduledAt) || 0) ||
            a.scheduledAt.localeCompare(b.scheduledAt) ||
            a.id - b.id
        )
    : []
  const unlockedIndexById = new Map(unlockedScheduledItems.map((item, idx) => [item.id, idx]))

  const depletionIso = computeDepletionIso(scopedQueue)
  const drawerItem =
    drawerItemId !== null ? (queue.find((item) => item.id === drawerItemId) ?? null) : null
  const drawerChannel = drawerItem ? (channelById.get(drawerItem.channelId) ?? null) : null
  const drawerConnectionName = drawerChannel?.connectionId
    ? (connectionById.get(drawerChannel.connectionId)?.name ?? null)
    : null

  async function runQueueAction(
    action: () => Promise<void>,
    clearSelection = false
  ): Promise<void> {
    setPageError('')
    setSubmittingAction(true)
    try {
      await action()
      if (clearSelection) {
        setSelectionState({ scopeKey: '', ids: [] })
      }
    } catch (reason) {
      setPageError(formatIpcError(reason))
    } finally {
      setSubmittingAction(false)
    }
  }

  async function handleToggleChannelPause(checked: boolean): Promise<void> {
    if (!selectedChannel || !selectedSchedule) return
    await runQueueAction(() =>
      onSaveChannelSchedule(selectedChannel.id, { ...selectedSchedule, paused: checked })
    )
  }

  const columns: TableColumnsType<QueueItem> = [
    {
      title: 'Giờ đăng',
      dataIndex: 'scheduledAt',
      width: 118,
      render: (value: string, item) => (
        <Space orientation="vertical" size={2}>
          <span className="tabular-nums">{formatVietnamDateTime(value)}</span>
          {item.locked && <Tag color="blue">Đặt tay</Tag>}
        </Space>
      )
    },
    ...(!selectedChannel
      ? [
          {
            title: 'Kênh',
            dataIndex: 'channelId',
            width: 136,
            ellipsis: true,
            render: (channelId: string) => {
              const channel = channelById.get(channelId)
              return channel ? (
                <PlatformBadge
                  platform={channel.platform}
                  label={channel.name}
                  title={channel.name}
                />
              ) : (
                <span className="table-ellipsis-cell" title={channelId}>
                  {channelId}
                </span>
              )
            }
          }
        ]
      : []),
    {
      title: 'Video',
      dataIndex: 'videoPath',
      width: 145,
      ellipsis: true,
      render: (value: string) => {
        const filename = value.split(/[\\/]/).at(-1) ?? value
        return (
          <span className="table-ellipsis-cell" title={filename}>
            {filename}
          </span>
        )
      }
    },
    {
      title: 'Nội dung',
      key: 'content',
      render: (_, item) => {
        const title = item.title?.trim() ?? ''
        const description = item.description?.trim() ?? ''
        if (!title && !description) {
          return (
            <span className="queue-content-desc queue-content-desc--primary" title={item.caption}>
              {item.caption}
            </span>
          )
        }
        return (
          <div className="queue-content-cell">
            {title && (
              <span className="queue-content-title" title={title}>
                {title}
              </span>
            )}
            {description && (
              <span
                className={`queue-content-desc${title ? '' : ' queue-content-desc--primary'}`}
                title={description}
              >
                {description}
              </span>
            )}
          </div>
        )
      }
    },
    {
      title: 'Trạng thái',
      key: 'state',
      width: 136,
      render: (_, item) => {
        if (item.state === 'retry_wait' && item.nextRetryAt) {
          return (
            <Tag color="warning" className="table-wrap-tag tabular-nums">
              {`Thử lại ${item.retryCount}/3 · ${formatVietnamDateTime(item.nextRetryAt)}`}
            </Tag>
          )
        }
        const meta = QUEUE_STATE_META[item.state]
        return (
          <Tag className="table-wrap-tag" color={meta.color}>
            {meta.label}
          </Tag>
        )
      }
    },
    {
      title: 'Thao tác',
      key: 'actions',
      width: isSingleChannelWaiting ? 140 : 82,
      render: (_, item) => {
        const unlockedIndex = unlockedIndexById.get(item.id)
        const showReorder = isSingleChannelWaiting && unlockedIndex !== undefined
        return (
          <Space size={4}>
            {showReorder && (
              <>
                <Button
                  size="small"
                  aria-label="Lên"
                  title="Đưa lên lịch sớm hơn"
                  disabled={effectiveBusy || unlockedIndex === 0}
                  onClick={(event) => {
                    event.stopPropagation()
                    if (!onReorderItem) return
                    void runQueueAction(() => onReorderItem(item.id, 'up'))
                  }}
                >
                  ↑
                </Button>
                <Button
                  size="small"
                  aria-label="Xuống"
                  title="Đưa xuống lịch muộn hơn"
                  disabled={effectiveBusy || unlockedIndex === unlockedScheduledItems.length - 1}
                  onClick={(event) => {
                    event.stopPropagation()
                    if (!onReorderItem) return
                    void runQueueAction(() => onReorderItem(item.id, 'down'))
                  }}
                >
                  ↓
                </Button>
              </>
            )}
            <Button
              size="small"
              onClick={(event) => {
                event.stopPropagation()
                setDrawerItemId(item.id)
              }}
            >
              Chi tiết
            </Button>
          </Space>
        )
      }
    }
  ]

  const rowSelection: TableProps<QueueItem>['rowSelection'] = selectionEnabled
    ? {
        selectedRowKeys: activeSelectedIds,
        onChange: (selectedKeys) => {
          const nextIds = selectedKeys
            .map((key) => Number(key))
            .filter((id) => selectableIdSet.has(id))
          setSelectionState({ scopeKey, ids: nextIds })
        },
        getCheckboxProps: (record) => ({
          disabled: effectiveBusy || !isRowSelectable(record, activeTab)
        })
      }
    : undefined

  function renderChannelButton(channel: Channel): React.JSX.Element {
    const waitingCount = waitingCountByChannel.get(channel.id) ?? 0
    const issueCount = issueCountByChannel.get(channel.id) ?? 0
    const connection = channel.connectionId ? connectionById.get(channel.connectionId) : undefined
    const schedule = channelSchedules[channel.id]
    const hasWarning = issueCount > 0 || connection?.status === 'reconnect_required'
    const isPaused = Boolean(schedule?.paused)
    const isActive = selectedChannel?.id === channel.id
    const displayName =
      channel.platform === 'instagram'
        ? channel.name.replace(/^Instagram\s*·\s*/i, '')
        : channel.name

    return (
      <button
        key={channel.id}
        type="button"
        className={`channel-switcher-item ${isActive ? 'channel-switcher-item--active' : ''}`}
        aria-current={isActive ? 'true' : undefined}
        onClick={() => selectChannel(channel.id)}
      >
        <div className="channel-switcher-item-main">
          <PlatformBadge
            platform={channel.platform}
            label={
              channel.platform === 'facebook'
                ? 'FB'
                : channel.platform === 'instagram'
                  ? 'IG'
                  : 'YT'
            }
          />
          <span className="channel-switcher-name" title={channel.name}>
            {displayName}
          </span>
        </div>
        <div className="channel-switcher-badges">
          {hasWarning && (
            <span
              className="channel-indicator channel-indicator--warning"
              title="Có bài lỗi hoặc cần kết nối lại"
              aria-label="Cảnh báo kênh"
            >
              ⚠
            </span>
          )}
          {isPaused && (
            <span
              className="channel-indicator channel-indicator--paused"
              title="Kênh đang tạm dừng"
              aria-label="Kênh tạm dừng"
            >
              ⏸
            </span>
          )}
          <span className="channel-count tabular-nums">{waitingCount}</span>
        </div>
      </button>
    )
  }

  return (
    <div className="app-page">
      <div className="page-header">
        <div>
          <Typography.Title level={1}>Hàng đợi & Lịch đăng</Typography.Title>
          <Typography.Text type="secondary">
            Chọn kênh ở cột trái để quản lý hàng đợi, sửa nội dung, xử lý bài lỗi và cấu hình lịch
            đăng.
          </Typography.Text>
        </div>
      </div>

      {pageError && <Alert type="error" showIcon title={pageError} />}

      <div className="queue-master-detail">
        <aside className="channel-switcher" aria-label="Danh sách kênh">
          <Input
            allowClear
            aria-label="Tìm kiếm kênh"
            placeholder="Tìm tên Page / IG / YT..."
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />

          <div className="channel-filter-chips" role="group" aria-label="Lọc nhanh kênh">
            {QUICK_FILTERS.map((item) => (
              <button
                key={item.key}
                type="button"
                className={`channel-filter-chip ${
                  quickFilter === item.key ? 'channel-filter-chip--active' : ''
                }`}
                aria-pressed={quickFilter === item.key}
                onClick={() => setQuickFilter(item.key)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`channel-switcher-item ${
              selectedChannel === null ? 'channel-switcher-item--active' : ''
            }`}
            aria-current={selectedChannel === null ? 'true' : undefined}
            onClick={() => selectChannel(null)}
          >
            <span className="channel-switcher-name">Tất cả kênh</span>
            <div className="channel-switcher-badges">
              {totalIssues > 0 && (
                <span className="channel-issue-badge tabular-nums">⚠ {totalIssues}</span>
              )}
              <span className="channel-count tabular-nums">{totalWaiting}</span>
            </div>
          </button>

          <div className="channel-groups">
            {connections.map((connection) => {
              const groupChannels = channelsByConnection.get(connection.id) ?? []
              if (groupChannels.length === 0) return null
              return (
                <section key={connection.id} className="channel-group">
                  <div className="channel-group-header">
                    <span className="channel-group-title">{connection.name}</span>
                    {connection.status === 'reconnect_required' && (
                      <Tag color="error">Cần kết nối lại</Tag>
                    )}
                  </div>
                  <div className="channel-group-items">
                    {groupChannels.map((channel) => renderChannelButton(channel))}
                  </div>
                </section>
              )
            })}

            {unassignedChannels.length > 0 && (
              <section className="channel-group">
                <div className="channel-group-header">
                  <span className="channel-group-title">Kênh chưa gắn tài khoản</span>
                </div>
                <div className="channel-group-items">
                  {unassignedChannels.map((channel) => renderChannelButton(channel))}
                </div>
              </section>
            )}

            {visibleChannels.length === 0 && (
              <Typography.Text type="secondary">Không có kênh phù hợp bộ lọc.</Typography.Text>
            )}
          </div>
        </aside>

        <Card className="app-card queue-workspace-card">
          <div className="queue-workspace-header">
            <div className="queue-workspace-title-block">
              <div className="channel-cell">
                {selectedChannel && <PlatformBadge platform={selectedChannel.platform} />}
                <Typography.Title level={2} style={{ margin: 0, fontSize: 18 }}>
                  {selectedChannel ? selectedChannel.name : 'Tất cả kênh'}
                </Typography.Title>
                {selectedSchedule?.paused && <Tag color="warning">Đang tạm dừng</Tag>}
              </div>
              <div className="queue-workspace-meta tabular-nums">
                <span>
                  {selectedChannel
                    ? `Tài khoản: ${selectedConnection?.name ?? 'Chưa gắn tài khoản'}`
                    : `${enabledChannels.length} kênh đang bật`}
                </span>
                <span>
                  Dự kiến cạn: {depletionIso ? formatVietnamDate(depletionIso) : 'Hết hàng đợi'}
                </span>
              </div>
            </div>

            <Space wrap className="queue-workspace-actions">
              {selectedChannel && (
                <>
                  <Space size="small">
                    <Switch
                      aria-label="Tạm dừng kênh"
                      checked={Boolean(selectedSchedule?.paused)}
                      disabled={effectiveBusy}
                      onChange={(checked) => void handleToggleChannelPause(checked)}
                    />
                    <Typography.Text>Tạm dừng kênh</Typography.Text>
                  </Space>
                  {isSingleChannelWaiting && (
                    <Popconfirm
                      title="Trộn ngẫu nhiên thứ tự các bài chờ đăng?"
                      description="Chỉ hoán đổi giờ giữa các bài chưa khóa; các bài Đặt tay được giữ nguyên."
                      okText="Trộn thứ tự"
                      cancelText="Quay lại"
                      disabled={effectiveBusy || unlockedScheduledItems.length < 2}
                      onConfirm={() => {
                        if (!onShuffleChannel) return
                        return runQueueAction(async () => {
                          await onShuffleChannel(selectedChannel.id)
                        })
                      }}
                    >
                      <Button disabled={effectiveBusy || unlockedScheduledItems.length < 2}>
                        Trộn thứ tự
                      </Button>
                    </Popconfirm>
                  )}
                  <Button disabled={effectiveBusy} onClick={() => setScheduleDrawerOpen(true)}>
                    Lịch & Ngày nghỉ
                  </Button>
                </>
              )}
              <Button
                type="primary"
                disabled={effectiveBusy}
                onClick={() => onImportForChannel(selectedChannel?.id)}
              >
                {selectedChannel ? '+ Nhập Excel cho kênh này' : '+ Nhập Excel'}
              </Button>
            </Space>
          </div>

          <Tabs
            activeKey={activeTab}
            onChange={(key) => changeStatusTab(key as QueueStatusTab)}
            items={[
              {
                key: 'waiting',
                label: <span className="tabular-nums">{`Chờ đăng (${waitingItems.length})`}</span>
              },
              {
                key: 'issues',
                label: <span className="tabular-nums">{`Cần xử lý (${issueItems.length})`}</span>
              },
              {
                key: 'completed',
                label: <span className="tabular-nums">{`Hoàn tất (${completedItems.length})`}</span>
              },
              {
                key: 'cancelled',
                label: <span className="tabular-nums">{`Đã hủy (${cancelledItems.length})`}</span>
              }
            ]}
          />

          {selectionEnabled && activeSelectedIds.length > 0 && (
            <div className="queue-bulk-bar" role="region" aria-label="Thao tác hàng loạt">
              <div className="queue-bulk-bar-info">
                <Typography.Text strong className="tabular-nums">
                  {`Đã chọn ${activeSelectedIds.length} mục`}
                </Typography.Text>
                {activeTab === 'issues' && (
                  <Typography.Text type="secondary" className="queue-bulk-bar-hint">
                    {formatBulkIssuesGuidance(selectedItems, requeueEligibleItems.length)}
                  </Typography.Text>
                )}
              </div>
              <Space wrap size="small" className="queue-bulk-bar-actions">
                {activeTab === 'issues' && (
                  <Button
                    size="small"
                    type="primary"
                    disabled={effectiveBusy || requeueEligibleItems.length === 0}
                    onClick={() => {
                      if (!onRequeueReviewBulk) return
                      void runQueueAction(async () => {
                        await onRequeueReviewBulk(activeSelectedIds)
                      }, true)
                    }}
                  >
                    Xếp lại lịch đã chọn
                  </Button>
                )}
                <Popconfirm
                  title={`Hủy ${activeSelectedIds.length} mục đã chọn?`}
                  description="Chỉ hủy các bài đang chờ hoặc cần xử lý; các bài đang đăng sẽ được giữ nguyên."
                  okText="Xác nhận hủy"
                  cancelText="Quay lại"
                  okButtonProps={{ danger: true }}
                  disabled={effectiveBusy}
                  onConfirm={() => {
                    if (!onCancelBulk) return
                    return runQueueAction(async () => {
                      await onCancelBulk(activeSelectedIds)
                    }, true)
                  }}
                >
                  <Button danger size="small" disabled={effectiveBusy}>
                    Hủy đã chọn
                  </Button>
                </Popconfirm>
                <Button
                  size="small"
                  disabled={effectiveBusy}
                  onClick={() => setSelectionState({ scopeKey: '', ids: [] })}
                >
                  Bỏ chọn
                </Button>
              </Space>
            </div>
          )}

          <Table<QueueItem>
            size="small"
            tableLayout="fixed"
            rowKey="id"
            dataSource={displayedItems}
            columns={columns}
            rowSelection={rowSelection}
            scroll={{ x: selectedChannel ? 680 : 790 }}
            pagination={{ pageSize: 10, showSizeChanger: false }}
            locale={{ emptyText: 'Chưa có bài nào trong mục này.' }}
            onRow={(record) => ({
              onClick: () => setDrawerItemId(record.id),
              style: { cursor: 'pointer' }
            })}
          />
        </Card>
      </div>

      <QueueItemDrawer
        open={drawerItem !== null}
        item={drawerItem}
        channel={drawerChannel}
        connectionName={drawerConnectionName}
        auditEvents={auditEvents}
        schedulerEnabled={schedulerEnabled}
        busy={busy}
        onClose={() => setDrawerItemId(null)}
        onUpdateScheduled={onUpdateScheduled}
        onMoveScheduled={onMoveScheduled}
        onUnlockScheduled={onUnlockScheduled}
        onCancelScheduled={onCancelScheduled}
        onRetryComment={onRetryComment}
        onResumeInstagram={onResumeInstagram}
        onRequeueReview={onRequeueReview}
        onLoadAuditEvents={onLoadItemAuditEvents}
      />

      <ChannelScheduleDrawer
        open={scheduleDrawerOpen && selectedChannel !== null}
        channel={selectedChannel}
        schedule={selectedSchedule}
        enabledChannels={enabledChannels}
        busy={busy}
        onClose={() => setScheduleDrawerOpen(false)}
        onSaveSchedule={onSaveChannelSchedule}
        onSaveYoutubeOptions={onSaveYoutubeOptions}
        onApplyBulk={onApplyScheduleBulk}
      />
    </div>
  )
}
