import { Alert, Button, Card, Checkbox, Empty, Select, Space, Table, Tag, Typography } from 'antd'
import type { TableColumnsType } from 'antd'
import { useState } from 'react'
import {
  validateContentForPlatforms,
  type PlatformValidationResult
} from '../../../shared/contentFormat'
import type {
  Channel,
  ChannelPlatform,
  ImportPreview,
  ImportRow,
  PlatformConnectionSummary,
  QueueState
} from '../../../shared/importTypes'
import {
  findDuplicateChannelRows,
  findSamePlatformMultiChannelRows,
  hasInstagramLinkWarning,
  hasYoutubeLinkWarning,
  type DuplicateChannelConflict
} from '../../../shared/importWarnings'
import { PlatformBadge } from '../components/PlatformBadge'
import { formatIpcError } from '../styles/theme'

const PLATFORM_LABELS: Record<ChannelPlatform, string> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  youtube: 'YouTube'
}

const PLATFORM_ORDER: Record<ChannelPlatform, number> = {
  facebook: 0,
  instagram: 1,
  youtube: 2
}

const DUPLICATE_STATE_LABELS: Record<QueueState, string> = {
  scheduled: 'Đang chờ',
  publishing: 'Đang đăng',
  retry_wait: 'Đang thử lại',
  comment_pending: 'Chờ bình luận',
  commenting: 'Đang bình luận',
  completed: 'Đã đăng',
  comment_failed: 'Lỗi bình luận',
  review: 'Cần xử lý',
  comment_review: 'Cần xử lý bình luận',
  cancelled: 'Đã hủy'
}

function isActiveDuplicate(row: ImportRow, channelId: string): boolean {
  const state = row.existingByChannel?.[channelId]
  return Boolean(state && state !== 'cancelled')
}

export interface ImportPageProps {
  connections: PlatformConnectionSummary[]
  channels: Channel[]
  initialChannelId?: string
  initialPreview?: ImportPreview | null
  busy?: boolean
  onPreview: (preferredChannelId?: string) => Promise<ImportPreview | null>
  onPreviewFile?: (file: File, preferredChannelId?: string) => Promise<ImportPreview | null>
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
  onPreviewFile,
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
  const [dragActive, setDragActive] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const rawDefaults = editedDefaults ?? computeInitialDefaults(enabledChannels, initialChannelId)
  const defaults = rawDefaults.filter((id) => enabledChannelMap.has(id))
  const linkedSibling = findLinkedSibling(enabledChannels, initialChannelId)
  const effectiveBusy = busy || submitting

  function updateDefaults(next: string[]): void {
    setEditedDefaults(next)
    setAcceptWarnings(false)
    setConfirmSamePlatform(false)
  }

  const formatChannelOption = (channel: Channel): { value: string; label: string } => ({
    value: channel.id,
    label: `${PLATFORM_LABELS[channel.platform]} · ${channel.name}`
  })

  const sortChannels = (items: Channel[]): Channel[] =>
    [...items].sort(
      (a, b) =>
        PLATFORM_ORDER[a.platform] - PLATFORM_ORDER[b.platform] || a.name.localeCompare(b.name)
    )

  const unassignedChannels = sortChannels(
    enabledChannels.filter(
      (channel) => !channel.connectionId || !connectionById.has(channel.connectionId)
    )
  )
  const groupedOptions = [
    ...connections
      .map((connection) => {
        const items = sortChannels(
          enabledChannels.filter((channel) => channel.connectionId === connection.id)
        )
        if (!items.length) return null
        return {
          label: connection.name,
          options: items.map(formatChannelOption)
        }
      })
      .filter((group): group is NonNullable<typeof group> => group !== null),
    ...(unassignedChannels.length > 0
      ? [
          {
            label: 'Kênh chưa gắn tài khoản',
            options: unassignedChannels.map(formatChannelOption)
          }
        ]
      : [])
  ]

  const rows = preview?.rows ?? []
  const rowByNumber = new Map(rows.map((row) => [row.rowNumber, row]))
  const selectedForRow = (rowNumber: number): string[] => {
    const override = overrides[rowNumber]
    if (override !== undefined) {
      return override.filter((id) => enabledChannelMap.has(id))
    }
    const row = rowByNumber.get(rowNumber)
    return defaults.filter(
      (id) => enabledChannelMap.has(id) && !(row && isActiveDuplicate(row, id))
    )
  }

  const autoSkippedForRow = (row: ImportRow): DuplicateChannelConflict[] => {
    if (row.error || overrides[row.rowNumber] !== undefined || !row.existingByChannel) {
      return []
    }
    const skipped: DuplicateChannelConflict[] = []
    for (const channelId of new Set(defaults)) {
      const channel = enabledChannelMap.get(channelId)
      const state = row.existingByChannel[channelId]
      if (!channel || !state || state === 'cancelled') continue
      skipped.push({
        channelId,
        channelName: channel.name,
        state
      })
    }
    return skipped
  }

  const autoSkippedByRow = new Map(rows.map((row) => [row.rowNumber, autoSkippedForRow(row)]))
  const totalAutoSkipped = Array.from(autoSkippedByRow.values()).reduce(
    (sum, list) => sum + list.length,
    0
  )

  const getPlatformCheck = (row: ImportRow): PlatformValidationResult => {
    const selectedIds = selectedForRow(row.rowNumber)
    if (row.error || selectedIds.length === 0) {
      return { error: null, warning: null }
    }
    const platforms = selectedIds
      .map((id) => enabledChannelMap.get(id)?.platform)
      .filter((platform): platform is ChannelPlatform => Boolean(platform))
    return validateContentForPlatforms(
      {
        title: row.title ?? '',
        description: row.description ?? row.caption,
        tags: row.tags ?? [],
        legacyFormat: row.legacyFormat
      },
      platforms
    )
  }

  const rowChecks = new Map(rows.map((row) => [row.rowNumber, getPlatformCheck(row)]))
  const duplicateRows = findDuplicateChannelRows(rows, selectedForRow, enabledChannelMap)
  const duplicateByRow = new Map(duplicateRows.map((entry) => [entry.rowNumber, entry]))
  const included = rows.filter((row) => !row.error && selectedForRow(row.rowNumber).length > 0)
  const hasPlatformErrors = included.some((row) => Boolean(rowChecks.get(row.rowNumber)?.error))
  const hasBlockingWarnings =
    included.some((row) => Boolean(row.warning || rowChecks.get(row.rowNumber)?.warning)) ||
    duplicateRows.length > 0
  const showInstagramLinkWarning = hasInstagramLinkWarning(rows, selectedForRow, enabledChannelMap)
  const showYoutubeLinkWarning = hasYoutubeLinkWarning(
    rows.map((row) => ({ ...row, description: row.description ?? row.caption })),
    selectedForRow,
    enabledChannelMap
  )
  const samePlatformRows = findSamePlatformMultiChannelRows(rows, selectedForRow, enabledChannelMap)
  const effectiveAcceptWarnings =
    (hasBlockingWarnings || samePlatformRows.length > 0) &&
    (!hasBlockingWarnings || acceptWarnings) &&
    (!samePlatformRows.length || confirmSamePlatform)

  function preferredChannel(): string | undefined {
    return defaults.length === 1
      ? defaults[0]
      : initialChannelId && enabledChannelMap.has(initialChannelId)
        ? initialChannelId
        : undefined
  }

  async function runPreview(loader: () => Promise<ImportPreview | null>): Promise<void> {
    setSubmitting(true)
    setError('')
    setNotice('')
    try {
      const result = await loader()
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

  async function handleChooseFiles(): Promise<void> {
    await runPreview(() => onPreview(preferredChannel()))
  }

  async function handleDroppedFiles(fileList: FileList | File[]): Promise<void> {
    const files = Array.from(fileList)
    if (files.length === 0) return
    if (files.length !== 1) {
      setError('Chỉ hỗ trợ kéo-thả 1 file Excel (.xlsx) mỗi lần.')
      setNotice('')
      return
    }
    const [file] = files
    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      setError('Chỉ hỗ trợ file Excel (.xlsx).')
      setNotice('')
      return
    }
    if (!onPreviewFile) {
      setError('Tính năng kéo-thả file Excel chưa khả dụng.')
      setNotice('')
      return
    }
    await runPreview(() => onPreviewFile(file, preferredChannel()))
  }

  async function handleSaveImport(): Promise<void> {
    if (!preview || !included.length || hasPlatformErrors) return
    setSubmitting(true)
    setError('')
    setNotice('')
    try {
      const count = await onSave({
        id: preview.id,
        acceptWarnings: effectiveAcceptWarnings,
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
    {
      title: 'Dòng',
      dataIndex: 'rowNumber',
      width: 52,
      render: (value: number) => <span className="tabular-nums">{value}</span>
    },
    {
      title: 'Video',
      dataIndex: 'filename',
      width: 136,
      ellipsis: true,
      render: (value: string) => (
        <span className="table-ellipsis-cell" title={value}>
          {value}
        </span>
      )
    },
    {
      title: 'Tiêu đề',
      dataIndex: 'title',
      width: 150,
      ellipsis: true,
      render: (value: string | undefined) =>
        value?.trim() ? (
          <span className="table-ellipsis-cell" title={value.trim()}>
            {value.trim()}
          </span>
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        )
    },
    {
      title: 'Mô tả & Tag',
      key: 'descriptionAndTags',
      render: (_, row) => {
        const description = (row.description ?? row.caption).trim()
        const tags = row.tags ?? []
        if (!description && !tags.length) {
          return <Typography.Text type="secondary">—</Typography.Text>
        }
        return (
          <div className="import-content-summary">
            {description && (
              <p className="import-content-desc" title={description}>
                {description}
              </p>
            )}
            {tags.length > 0 && (
              <div className="import-tag-list">
                {tags.map((tag) => (
                  <Tag key={tag}>#{tag}</Tag>
                ))}
              </div>
            )}
          </div>
        )
      }
    },
    {
      title: 'Bình luận',
      dataIndex: 'comment',
      width: 120,
      ellipsis: true,
      render: (value: string | undefined) =>
        value?.trim() ? (
          <span className="table-ellipsis-cell" title={value.trim()}>
            {value.trim()}
          </span>
        ) : (
          <Typography.Text type="secondary">—</Typography.Text>
        )
    },
    {
      title: 'Kênh đăng',
      width: 210,
      render: (_, row) => {
        const skipped = autoSkippedByRow.get(row.rowNumber) ?? []
        return (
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
                setAcceptWarnings(false)
                setConfirmSamePlatform(false)
              }}
            />
            {skipped.length > 0 && (
              <Typography.Text type="secondary" className="import-duplicate-hint">
                Đã bỏ qua:{' '}
                {skipped
                  .map((item) => `${item.channelName} (${DUPLICATE_STATE_LABELS[item.state]})`)
                  .join(', ')}
              </Typography.Text>
            )}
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
                  setAcceptWarnings(false)
                  setConfirmSamePlatform(false)
                }}
              >
                Dùng kênh mặc định
              </Button>
            )}
          </Space>
        )
      }
    },
    {
      title: 'Kiểm tra',
      width: 140,
      render: (_, row) => {
        const platformCheck = rowChecks.get(row.rowNumber)
        const duplicateEntry = duplicateByRow.get(row.rowNumber)
        const duplicateWarning = duplicateEntry
          ? `Video đã từng có trên: ${duplicateEntry.conflicts
              .map(
                (conflict) => `${conflict.channelName} (${DUPLICATE_STATE_LABELS[conflict.state]})`
              )
              .join(', ')}.`
          : null
        const effectiveError = row.error ?? platformCheck?.error ?? null
        const effectiveWarnings = [row.warning, platformCheck?.warning, duplicateWarning].filter(
          (item): item is string => Boolean(item)
        )
        if (effectiveError) {
          return (
            <Typography.Text className="table-wrap-cell" type="danger">
              {effectiveError}
            </Typography.Text>
          )
        }
        if (effectiveWarnings.length > 0) {
          return (
            <Typography.Text className="table-wrap-cell" type="warning">
              {effectiveWarnings.join(' ')}
            </Typography.Text>
          )
        }
        return (
          <Tag className="table-wrap-tag" color="green">
            Hợp lệ
          </Tag>
        )
      }
    }
  ]

  const confirmDisabled =
    effectiveBusy ||
    !included.length ||
    hasPlatformErrors ||
    (hasBlockingWarnings && !acceptWarnings) ||
    (samePlatformRows.length > 0 && !confirmSamePlatform)

  return (
    <div className="app-page">
      <div className="page-header">
        <div>
          <Typography.Title level={1}>Nhập Excel & Xếp lịch</Typography.Title>
          <Typography.Text type="secondary">
            Chọn rõ kênh đích trước khi xếp lịch để tránh đăng nhầm nội dung giữa các Page,
            Instagram hoặc YouTube.
          </Typography.Text>
        </div>
      </div>

      {error && <Alert type="error" showIcon title={error} />}
      {notice && <Alert type="success" showIcon title={notice} />}

      {enabledChannels.length === 0 ? (
        <Card className="app-card">
          <Empty
            description="Chưa có kênh Facebook, Instagram hoặc YouTube nào đang bật quản lý."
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
                  placeholder="Tìm và chọn kênh Facebook, Instagram hoặc YouTube"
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

            <div
              className={`import-dropzone${dragActive ? ' import-dropzone--active' : ''}`}
              role="region"
              aria-label="Vùng kéo-thả file Excel (.xlsx)"
              onDragOver={(event) => {
                event.preventDefault()
                event.stopPropagation()
                if (!effectiveBusy) setDragActive(true)
              }}
              onDragLeave={(event) => {
                event.preventDefault()
                event.stopPropagation()
                if (event.currentTarget.contains(event.relatedTarget as Node | null)) return
                setDragActive(false)
              }}
              onDrop={(event) => {
                event.preventDefault()
                event.stopPropagation()
                setDragActive(false)
                if (!effectiveBusy) {
                  void handleDroppedFiles(event.dataTransfer.files)
                }
              }}
            >
              <Typography.Text strong>Kéo thả file Excel (.xlsx) vào đây</Typography.Text>
              <Typography.Text type="secondary">
                Nếu có thư mục <code>videos/</code> cùng cấp với file Excel, ứng dụng sẽ tự động đọc
                và mở bảng xem trước ngay.
              </Typography.Text>
            </div>

            <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
              Trang tính đầu tiên dùng chuẩn 5 cột: <code>video_filename</code>, <code>title</code>,{' '}
              <code>description</code>, <code>tag</code>, <code>comment</code> (vẫn hỗ trợ file 3
              cột cũ <code>video_filename</code>, <code>caption</code>, <code>comment</code>). Nhập
              tên file như <code>clip.mp4</code> nằm trực tiếp trong thư mục video đã chọn.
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

            {showYoutubeLinkWarning && (
              <Alert
                type="info"
                showIcon
                title="Lưu ý liên kết ngoài trên YouTube Shorts"
                description="Liên kết trong mô tả hoặc bình luận YouTube Shorts có thể không bấm trực tiếp được nếu kênh chưa bật tính năng nâng cao. Ứng dụng vẫn đăng nguyên văn nội dung đã chuẩn bị."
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
                      `Dòng ${entry.rowNumber} (${entry.count} kênh ${PLATFORM_LABELS[entry.platform]})`
                  )
                  .join(' · ')}
              />
            )}

            {duplicateRows.length > 0 && (
              <Alert
                type="warning"
                showIcon
                title="Cảnh báo đăng lại video đã có trên kênh"
                description={`Phát hiện ${duplicateRows.length} dòng chọn kênh đã từng có video này. Kiểm tra cột Kiểm tra và tích xác nhận bên dưới nếu bạn muốn đăng lại.`}
              />
            )}

            <Table<ImportRow>
              size="small"
              tableLayout="fixed"
              rowKey="rowNumber"
              dataSource={rows}
              columns={columns}
              scroll={{ x: 960 }}
              pagination={{ pageSize: 8, showSizeChanger: false }}
            />

            <div className="import-footer">
              <div className="import-footer-summary">
                <Typography.Text className="tabular-nums">
                  {included.length}/{rows.length} dòng sẽ được đưa vào lịch
                </Typography.Text>
                {totalAutoSkipped > 0 && (
                  <Typography.Text type="secondary" className="tabular-nums">
                    Đã tự bỏ qua {totalAutoSkipped} lượt kênh trùng video
                  </Typography.Text>
                )}
              </div>

              <div className="import-confirm-stack">
                {hasBlockingWarnings && (
                  <Checkbox
                    checked={acceptWarnings}
                    disabled={effectiveBusy}
                    onChange={(event) => setAcceptWarnings(event.target.checked)}
                  >
                    Chấp nhận cảnh báo video, nội dung &amp; đăng lại kênh trùng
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
