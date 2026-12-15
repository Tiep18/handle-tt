import { Alert, Button, Card, Checkbox, Empty, Select, Space, Table, Tag, Typography } from 'antd'
import type { TableColumnsType } from 'antd'
import { useState } from 'react'
import type {
  Channel,
  ImportPreview,
  ImportRow,
  MetaConnectionSummary
} from '../../../shared/importTypes'
import {
  findSamePlatformMultiChannelRows,
  hasInstagramLinkWarning
} from '../../../shared/importWarnings'
import { PlatformBadge } from '../components/PlatformBadge'
import { formatIpcError } from '../styles/theme'

export interface ImportPageProps {
  connections: MetaConnectionSummary[]
  channels: Channel[]
  initialChannelId?: string
  initialPreview?: ImportPreview | null
  busy?: boolean
  onPreview: (preferredChannelId?: string) => Promise<ImportPreview | null>
  onSave: (input: {
    id: string
    acceptWarnings: boolean
    rows: { rowNumber: number; channelIds: string[] }[]
  }) => Promise<number>
  onOpenSettings: () => void
  onImported?: (count: number) => void
}

function computeInitialDefaults(enabledChannels: Channel[], initialChannelId?: string): string[] {
  if (initialChannelId && enabledChannels.some((channel) => channel.id === initialChannelId)) {
    return [initialChannelId]
  }
  if (enabledChannels.length === 1) {
    return [enabledChannels[0].id]
  }
  return []
}

function findLinkedSibling(
  enabledChannels: Channel[],
  initialChannelId?: string
): Channel | undefined {
  if (!initialChannelId) return undefined
  const base = enabledChannels.find((channel) => channel.id === initialChannelId)
  if (!base) return undefined
  if (base.platform === 'facebook') {
    const rawPageId = base.id.replace(/^facebook:/, '')
    return enabledChannels.find(
      (channel) => channel.platform === 'instagram' && channel.linkedPageId === rawPageId
    )
  }
  if (base.platform === 'instagram' && base.linkedPageId) {
    return enabledChannels.find(
      (channel) => channel.platform === 'facebook' && channel.id === `facebook:${base.linkedPageId}`
    )
  }
  return undefined
}

/** Full-width Safe Import Studio enforcing explicit channel selection and duplicate-platform safeguards. */
export function ImportPage({
  connections,
  channels,
  initialChannelId,
  initialPreview = null,
  busy = false,
  onPreview,
  onSave,
  onOpenSettings,
  onImported
}: ImportPageProps): React.JSX.Element {
  const enabledChannels = channels.filter((channel) => channel.enabled)
  const enabledChannelMap = new Map(enabledChannels.map((channel) => [channel.id, channel]))
  const connectionById = new Map(connections.map((connection) => [connection.id, connection]))

  const [editedDefaults, setEditedDefaults] = useState<string[] | null>(null)
  const [preview, setPreview] = useState<ImportPreview | null>(initialPreview)
  const [overrides, setOverrides] = useState<Record<number, string[]>>({})
  const [acceptWarnings, setAcceptWarnings] = useState(false)
  const [confirmSamePlatform, setConfirmSamePlatform] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const rawDefaults = editedDefaults ?? computeInitialDefaults(enabledChannels, initialChannelId)
  const defaults = rawDefaults.filter((id) => enabledChannelMap.has(id))
  const linkedSibling = findLinkedSibling(enabledChannels, initialChannelId)
  const effectiveBusy = busy || submitting

  function updateDefaults(next: string[]): void {
    setEditedDefaults(next)
    setConfirmSamePlatform(false)
  }

  const unassignedChannels = enabledChannels.filter(
    (channel) => !channel.connectionId || !connectionById.has(channel.connectionId)
  )
  const groupedOptions = [
    ...connections
      .map((connection) => {
        const items = enabledChannels.filter((channel) => channel.connectionId === connection.id)
        if (!items.length) return null
        return {
          label: connection.name,
          options: items.map((channel) => ({
            value: channel.id,
            label: `${channel.platform === 'facebook' ? 'Facebook' : 'Instagram'} · ${channel.name}`
          }))
        }
      })
      .filter((group): group is NonNullable<typeof group> => group !== null),
    ...(unassignedChannels.length > 0
      ? [
          {
            label: 'Kênh chưa gắn tài khoản',
            options: unassignedChannels.map((channel) => ({
              value: channel.id,
              label: `${channel.platform === 'facebook' ? 'Facebook' : 'Instagram'} · ${channel.name}`
            }))
          }
        ]
      : [])
  ]

  const rows = preview?.rows ?? []
  const selectedForRow = (rowNumber: number): string[] =>
    (overrides[rowNumber] ?? defaults).filter((id) => enabledChannelMap.has(id))
  const included = rows.filter((row) => !row.error && selectedForRow(row.rowNumber).length > 0)
  const hasVideoWarnings = included.some((row) => Boolean(row.warning))
  const showInstagramLinkWarning = hasInstagramLinkWarning(rows, selectedForRow, enabledChannelMap)
  const samePlatformRows = findSamePlatformMultiChannelRows(rows, selectedForRow, enabledChannelMap)

  async function handleChooseFiles(): Promise<void> {
    setSubmitting(true)
    setError('')
    setNotice('')
    try {
      const preferred =
        defaults.length === 1
          ? defaults[0]
          : initialChannelId && enabledChannelMap.has(initialChannelId)
            ? initialChannelId
            : undefined
      const result = await onPreview(preferred)
      if (!result) return
      setPreview(result)
      setOverrides({})
      setAcceptWarnings(false)
      setConfirmSamePlatform(false)
    } catch (reason) {
      setError(formatIpcError(reason))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSaveImport(): Promise<void> {
    if (!preview || !included.length) return
    setSubmitting(true)
    setError('')
    setNotice('')
    try {
      const count = await onSave({
        id: preview.id,
        acceptWarnings,
        rows: included.map((row) => ({
          rowNumber: row.rowNumber,
          channelIds: selectedForRow(row.rowNumber)
        }))
      })
      setPreview(null)
      setOverrides({})
      setAcceptWarnings(false)
      setConfirmSamePlatform(false)
      setNotice(`Đã lưu ${count} mục vào hàng đợi.`)
      onImported?.(count)
    } catch (reason) {
      setError(formatIpcError(reason))
    } finally {
      setSubmitting(false)
    }
  }

  const columns: TableColumnsType<ImportRow> = [
    { title: 'Dòng', dataIndex: 'rowNumber', width: 64 },
    { title: 'Video', dataIndex: 'filename', ellipsis: true },
    { title: 'Caption', dataIndex: 'caption', ellipsis: true },
    { title: 'Bình luận', dataIndex: 'comment', ellipsis: true },
    {
      title: 'Kênh đăng',
      width: 300,
      render: (_, row) => (
        <Space orientation="vertical" size={4} className="row-channels">
          <Select
            aria-label={`Kênh dòng ${row.rowNumber}`}
            mode="multiple"
            showSearch={{ optionFilterProp: 'label' }}
            options={groupedOptions}
            value={selectedForRow(row.rowNumber)}
            disabled={effectiveBusy || Boolean(row.error)}
            placeholder="Bỏ qua dòng này"
            onChange={(value) => {
              setOverrides((old) => ({ ...old, [row.rowNumber]: value }))
              setConfirmSamePlatform(false)
            }}
          />
          {overrides[row.rowNumber] && (
            <Button
              size="small"
              type="link"
              disabled={effectiveBusy}
              onClick={() => {
                setOverrides((old) =>
                  Object.fromEntries(
                    Object.entries(old).filter(([key]) => Number(key) !== row.rowNumber)
                  )
                )
                setConfirmSamePlatform(false)
              }}
            >
              Dùng kênh mặc định
            </Button>
          )}
        </Space>
      )
    },
    {
      title: 'Kiểm tra',
      width: 220,
      render: (_, row) =>
        row.error ? (
          <Typography.Text type="danger">{row.error}</Typography.Text>
        ) : row.warning ? (
          <Typography.Text type="warning">{row.warning}</Typography.Text>
        ) : (
          <Tag color="green">Hợp lệ</Tag>
        )
    }
  ]

  const confirmDisabled =
    effectiveBusy ||
    !included.length ||
    (hasVideoWarnings && !acceptWarnings) ||
    (samePlatformRows.length > 0 && !confirmSamePlatform)

  return (
    <div className="app-page">
      <div className="page-header">
        <div>
          <Typography.Title level={1}>Nhập Excel & Xếp lịch</Typography.Title>
          <Typography.Text type="secondary">
            Chọn rõ kênh đích trước khi xếp lịch để tránh đăng nhầm nội dung giữa các Page hoặc
            Instagram.
          </Typography.Text>
        </div>
      </div>

      {error && <Alert type="error" showIcon title={error} />}
      {notice && <Alert type="success" showIcon title={notice} />}

      {enabledChannels.length === 0 ? (
        <Card className="app-card">
          <Empty
            description="Chưa có kênh Facebook hoặc Instagram nào đang bật quản lý."
            image={Empty.PRESENTED_IMAGE_SIMPLE}
          >
            <Button type="primary" onClick={onOpenSettings}>
              Mở Tài khoản & Cài đặt
            </Button>
          </Empty>
        </Card>
      ) : (
        <Card className="app-card" title="Bước 1 · Chọn kênh đích & file nguồn">
          <div className="import-studio-controls">
            <div className="import-picker-row">
              <div className="field-stack import-picker-select">
                <label className="field-label" htmlFor="import-default-channels">
                  Kênh mặc định cho cả file
                </label>
                <Select
                  id="import-default-channels"
                  aria-label="Kênh mặc định cho cả file"
                  mode="multiple"
                  allowClear
                  showSearch={{ optionFilterProp: 'label' }}
                  options={groupedOptions}
                  value={defaults}
                  disabled={effectiveBusy}
                  placeholder="Tìm và chọn kênh Facebook hoặc Instagram"
                  onChange={updateDefaults}
                />
                <Typography.Text type="secondary">
                  Chọn kênh đích mặc định (không tự chọn tất cả để tránh đẩy nhầm nội dung giữa các
                  Page).
                </Typography.Text>
              </div>

              <Button
                type="primary"
                disabled={effectiveBusy}
                onClick={() => void handleChooseFiles()}
              >
                Chọn file Excel và thư mục video
              </Button>
            </div>

            {linkedSibling && (
              <div className="import-linked-row">
                <Button
                  size="small"
                  disabled={effectiveBusy}
                  onClick={() => {
                    const exists = defaults.includes(linkedSibling.id)
                    updateDefaults(
                      exists
                        ? defaults.filter((id) => id !== linkedSibling.id)
                        : [...defaults, linkedSibling.id]
                    )
                  }}
                >
                  {defaults.includes(linkedSibling.id) ? 'Bỏ kênh liên kết' : 'Thêm kênh liên kết'}
                </Button>
                <PlatformBadge platform={linkedSibling.platform} label={linkedSibling.name} />
              </div>
            )}

            <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
              Trang tính đầu tiên dùng 3 cột: <code>video_filename</code>, <code>caption</code> và{' '}
              <code>comment</code>. Nhập tên file như <code>clip.mp4</code> nằm trực tiếp trong thư
              mục video đã chọn.
            </Typography.Paragraph>
          </div>
        </Card>
      )}

      {preview && (
        <Card className="app-card" title="Bước 2 · Xem trước & xác nhận xếp lịch">
          <div className="import-preview-stack">
            {showInstagramLinkWarning && (
              <Alert
                type="warning"
                showIcon
                title="Lưu ý bình luận có link trên Instagram"
                description="Link trong bình luận Instagram không bấm trực tiếp được như trên Facebook. Ứng dụng vẫn đăng nguyên văn nội dung bình luận đã chuẩn bị."
              />
            )}

            {samePlatformRows.length > 0 && (
              <Alert
                type="warning"
                showIcon
                title="Cảnh báo đăng cùng nội dung lên nhiều kênh cùng nền tảng"
                description={samePlatformRows
                  .map(
                    (entry) =>
                      `Dòng ${entry.rowNumber} (${entry.count} kênh ${entry.platform === 'facebook' ? 'Facebook' : 'Instagram'})`
                  )
                  .join(' · ')}
              />
            )}

            <Table<ImportRow>
              size="small"
              rowKey="rowNumber"
              dataSource={rows}
              columns={columns}
              pagination={{ pageSize: 8, showSizeChanger: false }}
            />

            <div className="import-footer">
              <Typography.Text className="tabular-nums">
                {included.length}/{rows.length} dòng sẽ được đưa vào lịch
              </Typography.Text>

              <div className="import-confirm-stack">
                {hasVideoWarnings && (
                  <Checkbox
                    checked={acceptWarnings}
                    disabled={effectiveBusy}
                    onChange={(event) => setAcceptWarnings(event.target.checked)}
                  >
                    Chấp nhận cảnh báo video
                  </Checkbox>
                )}

                {samePlatformRows.length > 0 && (
                  <Checkbox
                    checked={confirmSamePlatform}
                    disabled={effectiveBusy}
                    onChange={(event) => setConfirmSamePlatform(event.target.checked)}
                  >
                    Tôi xác nhận đăng cùng nội dung lên nhiều kênh cùng nền tảng
                  </Checkbox>
                )}

                <Button
                  type="primary"
                  disabled={confirmDisabled}
                  onClick={() => void handleSaveImport()}
                >
                  Xác nhận xếp lịch
                </Button>
              </div>
            </div>
          </div>
        </Card>
      )}
    </div>
  )
}
