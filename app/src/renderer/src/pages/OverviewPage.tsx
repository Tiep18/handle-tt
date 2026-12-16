import { Alert, Button, Card, Empty, Space, Table, Tag, Typography } from 'antd'
import type { TableColumnsType } from 'antd'
import type {
  Channel,
  ChannelSchedule,
  PlatformConnectionSummary,
  QueueItem
} from '../../../shared/importTypes'
import { PlatformBadge } from '../components/PlatformBadge'
import {
  formatVietnamDate,
  formatVietnamDateTime,
  queueIssueStates,
  queueWaitingStates
} from '../styles/theme'

export interface OverviewPageProps {
  connections: PlatformConnectionSummary[]
  channels: Channel[]
  queue: QueueItem[]
  channelSchedules: Record<string, ChannelSchedule>
  busy?: boolean
  onOpenChannelQueue: (channelId: string) => void
  onImportForChannel: (channelId: string) => void
  onReconnectConnection: (connectionId: string) => void
  onOpenSettings: () => void
}

interface ChannelHealthStatus {
  key: 'active' | 'paused' | 'reconnect_required' | 'disconnected'
  label: string
  color: 'success' | 'warning' | 'error' | 'default'
}

interface ChannelHealthRow {
  channel: Channel
  connection: PlatformConnectionSummary | null
  status: ChannelHealthStatus
  queuedCount: number
  depletionIso: string | null
  prominentError: string | null
}

function resolveChannelStatus(
  connection: PlatformConnectionSummary | null,
  schedule: ChannelSchedule | undefined
): ChannelHealthStatus {
  if (connection?.status === 'reconnect_required') {
    return { key: 'reconnect_required', label: 'Cần kết nối lại', color: 'error' }
  }
  if (connection?.status === 'disconnected') {
    return { key: 'disconnected', label: 'Đã ngắt kết nối', color: 'default' }
  }
  if (schedule?.paused) {
    return { key: 'paused', label: 'Tạm dừng', color: 'warning' }
  }
  return { key: 'active', label: 'Đang chạy', color: 'success' }
}

function buildHealthRow(
  channel: Channel,
  connection: PlatformConnectionSummary | null,
  schedule: ChannelSchedule | undefined,
  channelItems: QueueItem[]
): ChannelHealthRow {
  const waitingItems = channelItems.filter((item) => queueWaitingStates.has(item.state))
  const issueItems = channelItems.filter((item) => queueIssueStates.has(item.state))

  let depletionIso: string | null = null
  let maxScheduledMs = -Infinity
  for (const item of waitingItems) {
    const ms = Date.parse(item.scheduledAt)
    if (Number.isFinite(ms) && ms > maxScheduledMs) {
      maxScheduledMs = ms
      depletionIso = item.scheduledAt
    }
  }

  const issueError = issueItems.find((item) => item.error)?.error ?? null
  let prominentError: string | null = null
  if (connection?.status === 'reconnect_required') {
    const providerLabel = connection.provider === 'youtube' ? 'YouTube' : 'Meta'
    prominentError = connection.lastError || `Phiên đăng nhập ${providerLabel} đã hết hạn.`
  } else if (issueItems.length > 0) {
    prominentError = issueError
      ? `${issueItems.length} bài cần xử lý · ${issueError}`
      : `${issueItems.length} bài cần xử lý`
  }

  return {
    channel,
    connection,
    status: resolveChannelStatus(connection, schedule),
    queuedCount: waitingItems.length,
    depletionIso,
    prominentError
  }
}

export function OverviewPage({
  connections,
  channels,
  queue,
  channelSchedules,
  busy = false,
  onOpenChannelQueue,
  onImportForChannel,
  onReconnectConnection,
  onOpenSettings
}: OverviewPageProps): React.JSX.Element {
  const connectionById = new Map(connections.map((connection) => [connection.id, connection]))
  const itemsByChannel = new Map<string, QueueItem[]>()
  for (const item of queue) {
    const list = itemsByChannel.get(item.channelId)
    if (list) list.push(item)
    else itemsByChannel.set(item.channelId, [item])
  }

  const enabledChannels = channels.filter((channel) => channel.enabled)
  const healthRows = enabledChannels.map((channel) =>
    buildHealthRow(
      channel,
      channel.connectionId ? (connectionById.get(channel.connectionId) ?? null) : null,
      channelSchedules[channel.id],
      itemsByChannel.get(channel.id) ?? []
    )
  )

  const totalWaiting = queue.filter((item) => queueWaitingStates.has(item.state)).length
  const activeChannelsCount = healthRows.filter((row) => row.status.key === 'active').length
  const activeChannelIds = new Set(
    healthRows.filter((row) => row.status.key === 'active').map((row) => row.channel.id)
  )

  const reconnectConnections = connections.filter((c) => c.status === 'reconnect_required')
  const queueIssuesCount = queue.filter((item) => queueIssueStates.has(item.state)).length
  const totalIssuesCount = queueIssuesCount + reconnectConnections.length

  let nextScheduledIso: string | null = null
  let nextScheduledMs = Infinity
  for (const item of queue) {
    if (item.state !== 'scheduled' && item.state !== 'retry_wait') continue
    if (!activeChannelIds.has(item.channelId)) continue
    const targetIso =
      item.state === 'retry_wait' && item.nextRetryAt ? item.nextRetryAt : item.scheduledAt
    const ms = Date.parse(targetIso)
    if (Number.isFinite(ms) && ms < nextScheduledMs) {
      nextScheduledMs = ms
      nextScheduledIso = targetIso
    }
  }

  const columns: TableColumnsType<ChannelHealthRow> = [
    {
      title: 'Kênh',
      key: 'channel',
      width: 185,
      render: (_, row) => (
        <div className="channel-cell">
          <PlatformBadge platform={row.channel.platform} />
          <Typography.Text className="table-wrap-cell" strong>
            {row.channel.name}
          </Typography.Text>
        </div>
      )
    },
    {
      title: 'Tài khoản',
      key: 'connection',
      width: 120,
      ellipsis: true,
      render: (_, row) => {
        const name = row.connection?.name ?? 'Chưa gán tài khoản'
        return (
          <span className="table-ellipsis-cell" title={name}>
            {name}
          </span>
        )
      }
    },
    {
      title: 'Trạng thái',
      key: 'status',
      width: 120,
      render: (_, row) => (
        <Tag className="table-wrap-tag" color={row.status.color}>
          {row.status.label}
        </Tag>
      )
    },
    {
      title: 'Bài đang chờ',
      dataIndex: 'queuedCount',
      width: 92,
      render: (value: number) => <span className="tabular-nums">{value}</span>
    },
    {
      title: 'Dự kiến cạn hàng đợi',
      key: 'depletion',
      width: 126,
      render: (_, row) => (
        <span className="tabular-nums">
          {row.depletionIso ? formatVietnamDate(row.depletionIso) : 'Hết hàng đợi'}
        </span>
      )
    },
    {
      title: 'Lỗi nổi bật',
      key: 'error',
      render: (_, row) =>
        row.prominentError ? (
          <Typography.Text className="table-wrap-cell" type="danger">
            {row.prominentError}
          </Typography.Text>
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        )
    },
    {
      title: 'Thao tác',
      key: 'actions',
      width: 196,
      render: (_, row) => (
        <Space size="small" wrap>
          <Button size="small" onClick={() => onOpenChannelQueue(row.channel.id)}>
            Xem hàng đợi
          </Button>
          <Button size="small" onClick={() => onImportForChannel(row.channel.id)}>
            Nhập Excel
          </Button>
          {row.connection &&
            (row.connection.status === 'reconnect_required' ||
              row.connection.status === 'disconnected') && (
              <Button
                size="small"
                type="primary"
                disabled={busy}
                onClick={() => onReconnectConnection(row.connection!.id)}
              >
                Kết nối lại
              </Button>
            )}
        </Space>
      )
    }
  ]

  return (
    <div className="app-page">
      <div className="page-header">
        <div>
          <Typography.Title level={1}>Tổng quan vận hành</Typography.Title>
          <Typography.Text type="secondary">
            Theo dõi sức khỏe tài khoản, lịch đăng kế tiếp và tồn kho hàng đợi theo kênh.
          </Typography.Text>
        </div>
      </div>

      {reconnectConnections.length > 0 && (
        <Alert
          type="warning"
          showIcon
          title={`Có ${reconnectConnections.length} tài khoản cần kết nối lại`}
          description={reconnectConnections.map((c) => c.name).join(', ')}
          action={
            <Button size="small" onClick={onOpenSettings}>
              Mở Tài khoản & Cài đặt
            </Button>
          }
        />
      )}

      <section className="kpi-grid" aria-label="Chỉ số tổng quan">
        <Card className="app-card kpi-card">
          <div className="kpi-label">Tổng bài đang chờ</div>
          <div className="kpi-value tabular-nums">{totalWaiting}</div>
          <div className="kpi-subtext">Bao gồm chờ đăng, thử lại và bình luận</div>
        </Card>

        <Card className="app-card kpi-card">
          <div className="kpi-label">Kênh đang hoạt động</div>
          <div className="kpi-value tabular-nums">
            {activeChannelsCount} / {enabledChannels.length}
          </div>
          <div className="kpi-subtext tabular-nums">Tổng kênh đã kết nối: {channels.length}</div>
        </Card>

        <Card className="app-card kpi-card">
          <div className="kpi-label">Mục cần xử lý</div>
          <div className="kpi-value tabular-nums">{totalIssuesCount}</div>
          <div className="kpi-subtext tabular-nums">
            {queueIssuesCount} bài lỗi · {reconnectConnections.length} tài khoản
          </div>
        </Card>

        <Card className="app-card kpi-card">
          <div className="kpi-label">Lịch đăng kế tiếp gần nhất</div>
          <div className="kpi-value kpi-value--sm tabular-nums">
            {nextScheduledIso ? formatVietnamDateTime(nextScheduledIso) : 'Chưa có lịch'}
          </div>
          <div className="kpi-subtext">Giờ Việt Nam (UTC+07)</div>
        </Card>
      </section>

      <Card className="app-card" title="Sức khỏe từng kênh">
        {channels.length === 0 ? (
          <Empty
            description="Chưa có kênh Facebook, Instagram hoặc YouTube nào được kết nối."
            image={Empty.PRESENTED_IMAGE_SIMPLE}
          >
            <Button type="primary" onClick={onOpenSettings}>
              Kết nối tài khoản
            </Button>
          </Empty>
        ) : enabledChannels.length === 0 ? (
          <Empty
            description="Tất cả kênh hiện đang tắt quản lý. Bật lại kênh trong Tài khoản & Cài đặt để xếp lịch."
            image={Empty.PRESENTED_IMAGE_SIMPLE}
          >
            <Button type="primary" onClick={onOpenSettings}>
              Mở Tài khoản & Cài đặt
            </Button>
          </Empty>
        ) : (
          <Table<ChannelHealthRow>
            size="small"
            tableLayout="fixed"
            rowKey={(row) => row.channel.id}
            dataSource={healthRows}
            columns={columns}
            scroll={{ x: 960 }}
            pagination={false}
          />
        )}
      </Card>
    </div>
  )
}
