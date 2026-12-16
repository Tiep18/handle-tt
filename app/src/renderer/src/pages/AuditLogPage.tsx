import { Button, Card, Select, Table, Tag, Typography } from 'antd'
import type { TableColumnsType } from 'antd'
import { useState } from 'react'
import type {
  AuditCategory,
  AuditEvent,
  AuditFilter,
  AuditLevel,
  Channel,
  PlatformConnectionSummary
} from '../../../shared/importTypes'
import { formatVietnamDateTime } from '../styles/theme'

export interface AuditLogPageProps {
  connections: PlatformConnectionSummary[]
  channels: Channel[]
  events: AuditEvent[]
  loading?: boolean
  onFilterChange: (filter: AuditFilter) => void
}

const LEVEL_META: Record<AuditLevel, { label: string; color: string }> = {
  info: { label: 'Thông tin', color: 'default' },
  warning: { label: 'Cảnh báo', color: 'warning' },
  error: { label: 'Lỗi', color: 'error' }
}

const CATEGORY_LABELS: Record<AuditCategory, string> = {
  auth: 'Xác thực',
  import: 'Nhập Excel',
  schedule: 'Lịch đăng',
  publish: 'Đăng bài',
  comment: 'Bình luận',
  system: 'Hệ thống'
}

export function AuditLogPage({
  connections,
  channels,
  events,
  loading = false,
  onFilterChange
}: AuditLogPageProps): React.JSX.Element {
  const [filter, setFilter] = useState<AuditFilter>({})

  const connectionById = new Map(connections.map((c) => [c.id, c]))
  const channelById = new Map(channels.map((c) => [c.id, c]))

  const availableChannels = filter.connectionId
    ? channels.filter((channel) => channel.connectionId === filter.connectionId)
    : channels

  function emitFilter(next: AuditFilter): void {
    const cleaned: AuditFilter = {}
    if (next.connectionId) cleaned.connectionId = next.connectionId
    if (next.channelId) cleaned.channelId = next.channelId
    if (next.level) cleaned.level = next.level
    if (next.category) cleaned.category = next.category
    setFilter(cleaned)
    onFilterChange(cleaned)
  }

  const hasActiveFilter = Boolean(
    filter.connectionId || filter.channelId || filter.level || filter.category
  )

  const columns: TableColumnsType<AuditEvent> = [
    {
      title: 'Thời gian',
      dataIndex: 'createdAt',
      width: 144,
      render: (value: string) => (
        <span className="tabular-nums" style={{ whiteSpace: 'nowrap' }}>
          {formatVietnamDateTime(value, true)}
        </span>
      )
    },
    {
      title: 'Mức độ',
      dataIndex: 'level',
      width: 96,
      render: (level: AuditLevel) => {
        const meta = LEVEL_META[level]
        return (
          <Tag className="table-wrap-tag" color={meta.color}>
            {meta.label}
          </Tag>
        )
      }
    },
    {
      title: 'Danh mục',
      dataIndex: 'category',
      width: 102,
      render: (category: AuditCategory) => CATEGORY_LABELS[category] ?? category
    },
    {
      title: 'Tài khoản / Kênh',
      key: 'scope',
      width: 185,
      render: (_, event) => {
        const channel = event.channelId ? channelById.get(event.channelId) : undefined
        const connection = event.connectionId ? connectionById.get(event.connectionId) : undefined
        const parts = [
          channel ? channel.name : event.channelId,
          connection ? connection.name : event.connectionId,
          event.queueItemId !== null ? `Bài #${event.queueItemId}` : null
        ].filter(Boolean)
        return parts.length ? (
          <span className="tabular-nums table-wrap-cell">{parts.join(' · ')}</span>
        ) : (
          <Typography.Text type="secondary">Toàn hệ thống</Typography.Text>
        )
      }
    },
    {
      title: 'Tóm tắt',
      dataIndex: 'summary',
      width: 230,
      render: (summary: string) => <span className="table-wrap-cell">{summary}</span>
    },
    {
      title: 'Chi tiết',
      dataIndex: 'detail',
      render: (detail: string | null) =>
        detail ? (
          <span className="table-wrap-cell">{detail}</span>
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        )
    }
  ]

  return (
    <div className="app-page">
      <div className="page-header">
        <div>
          <Typography.Title level={1}>Nhật ký vận hành</Typography.Title>
          <Typography.Text type="secondary">
            Theo dõi sự kiện xác thực, nhập Excel, lên lịch, tự thử lại và đăng video trên máy.
          </Typography.Text>
        </div>
      </div>

      <Card className="app-card">
        <div className="audit-filters">
          <div className="field-stack">
            <span className="field-label">Tài khoản</span>
            <Select
              aria-label="Tài khoản"
              value={filter.connectionId ?? ''}
              options={[
                { value: '', label: 'Tất cả tài khoản' },
                ...connections.map((c) => ({
                  value: c.id,
                  label:
                    c.provider === 'youtube'
                      ? `${c.name} (YouTube)`
                      : c.provider === 'meta'
                        ? `${c.name} (Meta)`
                        : c.name
                }))
              ]}
              onChange={(value) => {
                const nextConnectionId = value || undefined
                const currentChannel = filter.channelId
                  ? channelById.get(filter.channelId)
                  : undefined
                const keepChannel =
                  !nextConnectionId || currentChannel?.connectionId === nextConnectionId
                emitFilter({
                  ...filter,
                  connectionId: nextConnectionId,
                  channelId: keepChannel ? filter.channelId : undefined
                })
              }}
            />
          </div>

          <div className="field-stack">
            <span className="field-label">Kênh</span>
            <Select
              aria-label="Kênh"
              value={filter.channelId ?? ''}
              options={[
                { value: '', label: 'Tất cả kênh' },
                ...availableChannels.map((c) => ({ value: c.id, label: c.name }))
              ]}
              onChange={(value) => emitFilter({ ...filter, channelId: value ? value : undefined })}
            />
          </div>

          <div className="field-stack">
            <span className="field-label">Mức độ</span>
            <Select
              aria-label="Mức độ"
              value={filter.level ?? ''}
              options={[
                { value: '', label: 'Tất cả' },
                { value: 'warning_or_error', label: 'Cảnh báo & Lỗi' },
                { value: 'error', label: 'Lỗi' }
              ]}
              onChange={(value) =>
                emitFilter({
                  ...filter,
                  level: (value || undefined) as AuditFilter['level']
                })
              }
            />
          </div>

          <div className="field-stack">
            <span className="field-label">Danh mục</span>
            <Select
              aria-label="Danh mục"
              value={filter.category ?? ''}
              options={[
                { value: '', label: 'Tất cả danh mục' },
                { value: 'auth', label: CATEGORY_LABELS.auth },
                { value: 'import', label: CATEGORY_LABELS.import },
                { value: 'schedule', label: CATEGORY_LABELS.schedule },
                { value: 'publish', label: CATEGORY_LABELS.publish },
                { value: 'comment', label: CATEGORY_LABELS.comment },
                { value: 'system', label: CATEGORY_LABELS.system }
              ]}
              onChange={(value) =>
                emitFilter({
                  ...filter,
                  category: (value || undefined) as AuditCategory | undefined
                })
              }
            />
          </div>

          <Button disabled={!hasActiveFilter} onClick={() => emitFilter({})}>
            Xóa bộ lọc
          </Button>
        </div>

        <Table<AuditEvent>
          size="small"
          tableLayout="fixed"
          rowKey="id"
          loading={loading}
          dataSource={events}
          columns={columns}
          scroll={{ x: 920 }}
          pagination={{ pageSize: 20, showSizeChanger: false }}
          locale={{ emptyText: 'Chưa có sự kiện nhật ký phù hợp.' }}
          style={{ marginTop: 16 }}
        />
      </Card>
    </div>
  )
}
