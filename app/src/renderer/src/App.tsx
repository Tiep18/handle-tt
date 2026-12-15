import { useEffect, useState } from 'react'
import {
  Alert,
  Button,
  Card,
  Checkbox,
  ConfigProvider,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tag,
  Typography
} from 'antd'
import type {
  Channel,
  ImportPreview,
  ImportRow,
  QueueItem,
  SchedulerSettings
} from '../../shared/importTypes'
import { ChannelScheduleEditor } from './components/ChannelScheduleEditor'
import { instagramUploadContainer } from '../../shared/importTypes'
import './assets/workspace.css'

const time = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Ho_Chi_Minh'
})

const states: Record<QueueItem['state'], [string, string]> = {
  scheduled: ['Chờ đến giờ', 'default'],
  publishing: ['Đang đăng Reel', 'processing'],
  retry_wait: ['Chờ thử lại', 'warning'],
  comment_pending: ['Chờ bình luận', 'processing'],
  commenting: ['Đang bình luận', 'processing'],
  completed: ['Hoàn tất', 'success'],
  comment_failed: ['Lỗi bình luận', 'error'],
  review: ['Cần kiểm tra Reel', 'warning'],
  comment_review: ['Cần kiểm tra bình luận', 'warning'],
  cancelled: ['Đã hủy', 'default']
}

function vietnamInputTime(iso: string): string {
  return new Date(new Date(iso).getTime() + 7 * 3_600_000).toISOString().slice(0, 16)
}

function App(): React.JSX.Element {
  const [channels, setChannels] = useState<Channel[]>([])
  const [queue, setQueue] = useState<QueueItem[]>([])
  const [scheduler, setScheduler] = useState<SchedulerSettings | null>(null)
  const [defaults, setDefaults] = useState<string[]>([])
  const [preview, setPreview] = useState<ImportPreview | null>(null)
  const [overrides, setOverrides] = useState<Record<number, string[]>>({})
  const [busy, setBusy] = useState(true)
  const [acceptWarnings, setAcceptWarnings] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [queueChannel, setQueueChannel] = useState<string | undefined>()
  const [moving, setMoving] = useState<QueueItem | null>(null)
  const [moveTime, setMoveTime] = useState('')

  function showError(reason: unknown): void {
    setError(
      (reason instanceof Error ? reason.message : String(reason)).replace(
        /^Error invoking remote method .*?: Error: /,
        ''
      )
    )
  }

  useEffect(() => {
    let active = true
    void Promise.all([window.api.channels(), window.api.queue(), window.api.scheduler()])
      .then(([known, items, settings]) => {
        if (!active) return
        setChannels(known)
        setDefaults(known.map(({ id }) => id))
        setQueue(items)
        setScheduler(settings)
      })
      .catch((reason) => {
        if (active) showError(reason)
      })
      .finally(() => {
        if (active) setBusy(false)
      })
    const timer = setInterval(() => {
      void Promise.all([window.api.queue(), window.api.scheduler()])
        .then(([items, settings]) => {
          if (active) {
            setQueue(items)
            setScheduler(settings)
          }
        })
        .catch((reason) => {
          if (active) showError(reason)
        })
    }, 5000)
    return () => {
      active = false
      clearInterval(timer)
    }
  }, [])

  async function perform(action: () => Promise<void>): Promise<void> {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
    } catch (reason) {
      showError(reason)
    } finally {
      setBusy(false)
    }
  }

  const options = channels.map(({ id, name, platform }) => ({
    value: id,
    label: platform === 'facebook' ? `Facebook · ${name}` : name
  }))
  const selected = (row: ImportRow): string[] => overrides[row.rowNumber] ?? defaults
  const rows = preview?.rows ?? []
  const included = rows.filter((row) => !row.error && selected(row).length > 0)
  const hasWarnings = included.some((row) => row.warning)

  return (
    <ConfigProvider
      theme={{
        token: { colorPrimary: '#245c52', borderRadius: 8, fontFamily: '"Segoe UI", sans-serif' }
      }}
    >
      <main className="workspace">
        <header className="workspace-header">
          <div>
            <Typography.Title level={1}>Lịch đăng Reel</Typography.Title>
            <Typography.Text type="secondary">
              Nhập video, phân kênh và chuẩn bị lịch đăng.
            </Typography.Text>
          </div>
          <Button
            disabled={busy}
            onClick={() =>
              void perform(async () => {
                const known = await window.api.connect()
                setChannels(known)
                setScheduler(await window.api.scheduler())
                setDefaults((current) => (current.length ? current : known.map(({ id }) => id)))
              })
            }
          >
            {channels.length ? 'Cập nhật kênh Meta' : 'Kết nối Meta'}
          </Button>
        </header>

        {error && <Alert type="error" showIcon title={error} />}
        {notice && <Alert type="success" showIcon title={notice} />}
        <Card title="Nhập từ Excel">
          <div className="import-toolbar">
            <label>
              <span>Kênh mặc định cho cả file</span>
              <Select
                aria-label="Kênh mặc định cho cả file"
                mode="multiple"
                options={options}
                value={defaults}
                onChange={setDefaults}
                disabled={busy || !options.length}
                placeholder="Chọn Facebook hoặc Instagram"
              />
            </label>
            <Button
              type="primary"
              disabled={busy || !defaults.length}
              onClick={() =>
                void perform(async () => {
                  const result = await window.api.preview()
                  if (!result) return
                  setPreview(result)
                  setOverrides({})
                  setAcceptWarnings(false)
                })
              }
            >
              Chọn file Excel và thư mục video
            </Button>
          </div>
          <Typography.Paragraph type="secondary" className="excel-help">
            Dùng ba cột <code>video_filename</code>, <code>caption</code> và <code>comment</code> ở
            trang tính đầu tiên. Nhập tên file như <code>clip.mp4</code> vào cột video.
          </Typography.Paragraph>

          {preview && (
            <>
              <Table<ImportRow>
                size="small"
                rowKey="rowNumber"
                dataSource={rows}
                pagination={{ pageSize: 8 }}
                columns={[
                  { title: 'Dòng', dataIndex: 'rowNumber', width: 64 },
                  { title: 'Video', dataIndex: 'filename', ellipsis: true },
                  { title: 'Caption', dataIndex: 'caption', ellipsis: true },
                  { title: 'Bình luận', dataIndex: 'comment', ellipsis: true },
                  {
                    title: 'Kênh đăng',
                    width: 280,
                    render: (_, row) => (
                      <Space orientation="vertical" className="row-channels">
                        <Select
                          aria-label={`Kênh dòng ${row.rowNumber}`}
                          mode="multiple"
                          options={options}
                          value={selected(row)}
                          disabled={busy || !!row.error}
                          onChange={(value) =>
                            setOverrides((old) => ({ ...old, [row.rowNumber]: value }))
                          }
                          placeholder="Bỏ qua dòng này"
                        />
                        {overrides[row.rowNumber] && (
                          <Button
                            size="small"
                            type="link"
                            disabled={busy}
                            onClick={() =>
                              setOverrides((old) =>
                                Object.fromEntries(
                                  Object.entries(old).filter(
                                    ([key]) => Number(key) !== row.rowNumber
                                  )
                                )
                              )
                            }
                          >
                            Dùng kênh mặc định
                          </Button>
                        )}
                      </Space>
                    )
                  },
                  {
                    title: 'Kiểm tra',
                    width: 230,
                    render: (_, row) =>
                      row.error ? (
                        <Typography.Text type="danger">{row.error}</Typography.Text>
                      ) : row.warning ? (
                        <Typography.Text type="warning">{row.warning}</Typography.Text>
                      ) : (
                        <Tag color="green">Hợp lệ</Tag>
                      )
                  }
                ]}
              />
              <div className="import-footer">
                <Typography.Text>
                  {included.length}/{rows.length} dòng sẽ được đưa vào lịch
                </Typography.Text>
                {hasWarnings && (
                  <Checkbox
                    checked={acceptWarnings}
                    disabled={busy}
                    onChange={(event) => setAcceptWarnings(event.target.checked)}
                  >
                    Chấp nhận cảnh báo video
                  </Checkbox>
                )}
                <Button
                  type="primary"
                  disabled={busy || !included.length || (hasWarnings && !acceptWarnings)}
                  onClick={() =>
                    void perform(async () => {
                      const count = await window.api.save({
                        id: preview.id,
                        acceptWarnings,
                        rows: included.map((row) => ({
                          rowNumber: row.rowNumber,
                          channelIds: selected(row)
                        }))
                      })
                      setPreview(null)
                      setNotice(`Đã lưu ${count} mục vào hàng đợi.`)
                      setQueue(await window.api.queue())
                    })
                  }
                >
                  Xác nhận xếp lịch
                </Button>
              </div>
            </>
          )}
        </Card>

        <Card
          title="Hàng đợi đã lưu"
          extra={
            <Select
              aria-label="Lọc hàng đợi theo kênh"
              allowClear
              options={options}
              value={queueChannel}
              onChange={setQueueChannel}
              placeholder="Tất cả kênh"
              className="queue-channel-filter"
            />
          }
        >
          <Alert
            type="info"
            title={
              scheduler?.enabled
                ? scheduler.keepInTray
                  ? 'Tự động đăng khi ứng dụng chạy, kể cả trong khay hệ thống.'
                  : 'Tự động đăng khi ứng dụng đang mở.'
                : 'Tự động đăng đang tắt.'
            }
            description={
              !scheduler?.connectedChannels
                ? 'Kết nối lại Meta để lưu quyền đăng cho các kênh.'
                : 'Bài lỡ giờ sẽ được dời sang khung trống kế tiếp của kênh.'
            }
            showIcon
            action={
              <Button
                disabled={
                  busy || !scheduler || (!scheduler.enabled && !scheduler.connectedChannels)
                }
                onClick={() =>
                  void perform(async () => {
                    setScheduler(await window.api.setScheduler(!scheduler?.enabled))
                  })
                }
              >
                {scheduler?.enabled ? 'Tạm dừng tự động đăng' : 'Bật tự động đăng'}
              </Button>
            }
          />
          {scheduler?.trayAvailable && (
            <Checkbox
              checked={scheduler.keepInTray}
              disabled={busy}
              style={{ marginTop: 12 }}
              onChange={(event) => {
                const checked = event.target.checked
                void perform(async () => {
                  setScheduler(await window.api.setKeepInTray(checked))
                })
              }}
            >
              Giữ ứng dụng trong khay hệ thống khi đóng cửa sổ
            </Checkbox>
          )}
          {scheduler && (
            <Space wrap style={{ display: 'flex', marginTop: 12 }}>
              <Checkbox
                checked={scheduler.openAtLogin}
                disabled={busy || !scheduler.loginAvailable}
                onChange={(event) => {
                  const checked = event.target.checked
                  void perform(async () => setScheduler(await window.api.setOpenAtLogin(checked)))
                }}
              >
                Khởi động cùng Windows
              </Checkbox>
              {!scheduler.loginAvailable && (
                <Typography.Text type="secondary">Có trong bản cài Windows</Typography.Text>
              )}
              <Checkbox
                checked={scheduler.notifications}
                disabled={busy}
                onChange={(event) => {
                  const checked = event.target.checked
                  void perform(async () => setScheduler(await window.api.setNotifications(checked)))
                }}
              >
                Thông báo trên máy
              </Checkbox>
            </Space>
          )}
          {queueChannel && (
            <ChannelScheduleEditor
              key={queueChannel}
              id={queueChannel}
              onSaved={async () => setQueue(await window.api.queue())}
            />
          )}
          <Table<QueueItem>
            size="small"
            rowKey="id"
            dataSource={
              queueChannel ? queue.filter((item) => item.channelId === queueChannel) : queue
            }
            pagination={{ pageSize: 8 }}
            locale={{ emptyText: 'Chưa có video trong hàng đợi' }}
            columns={[
              {
                title: 'Giờ đăng dự kiến',
                dataIndex: 'scheduledAt',
                render: (value: string, item) => (
                  <Space orientation="vertical" size={2}>
                    {time.format(new Date(value))}
                    {item.locked && <Tag>Đặt giờ thủ công</Tag>}
                  </Space>
                )
              },
              {
                title: 'Kênh',
                dataIndex: 'channelId',
                render: (value: string) =>
                  options.find(({ value: id }) => id === value)?.label ?? value
              },
              {
                title: 'Video',
                dataIndex: 'videoPath',
                render: (value: string) => value.split(/[\\/]/).at(-1)
              },
              { title: 'Caption', dataIndex: 'caption', ellipsis: true },
              {
                title: 'Trạng thái',
                width: 260,
                render: (_, item) => {
                  const [label, color] = states[item.state]
                  return (
                    <Space orientation="vertical" size={2}>
                      <Tag color={color}>{label}</Tag>
                      {item.error && (
                        <Typography.Text type="secondary">{item.error}</Typography.Text>
                      )}
                      {item.remotePostId && (
                        <Typography.Text type="secondary" copyable={{ text: item.remotePostId }}>
                          Reel {item.remotePostId}
                        </Typography.Text>
                      )}
                      {item.state === 'comment_failed' && (
                        <Button
                          size="small"
                          disabled={busy || !scheduler?.enabled}
                          onClick={() =>
                            void perform(async () => {
                              await window.api.retryComment(item.id)
                              setQueue(await window.api.queue())
                            })
                          }
                        >
                          Thử lại bình luận
                        </Button>
                      )}
                      {item.state === 'review' &&
                        item.channelId.startsWith('instagram:') &&
                        instagramUploadContainer(item.error) && (
                          <Button
                            size="small"
                            disabled={busy}
                            onClick={() =>
                              void perform(async () => {
                                setNotice(await window.api.resumeInstagram(item.id))
                                setQueue(await window.api.queue())
                              })
                            }
                          >
                            Kiểm tra phiên Instagram
                          </Button>
                        )}
                      {item.state === 'scheduled' && (
                        <Space wrap>
                          <Button
                            size="small"
                            disabled={busy}
                            onClick={() => {
                              setMoveTime(vietnamInputTime(item.scheduledAt))
                              setMoving(item)
                            }}
                          >
                            Dời giờ
                          </Button>
                          <Popconfirm
                            title="Hủy mục đăng này?"
                            description="Lịch của kênh khác vẫn giữ nguyên."
                            okText="Hủy bài"
                            cancelText="Quay lại"
                            okButtonProps={{ danger: true }}
                            onConfirm={() =>
                              perform(async () => {
                                await window.api.cancelScheduled(item.id)
                                setQueue(await window.api.queue())
                              })
                            }
                          >
                            <Button size="small" danger disabled={busy}>
                              Hủy bài
                            </Button>
                          </Popconfirm>
                        </Space>
                      )}
                    </Space>
                  )
                }
              }
            ]}
          />
        </Card>
        <Modal
          title="Dời giờ đăng"
          open={!!moving}
          okText="Lưu giờ mới"
          cancelText="Quay lại"
          confirmLoading={busy}
          okButtonProps={{ disabled: !moveTime }}
          onCancel={() => {
            if (!busy) setMoving(null)
          }}
          onOk={() => {
            if (!moving) return
            void perform(async () => {
              const instant = new Date(`${moveTime}+07:00`)
              if (!Number.isFinite(instant.getTime())) throw new Error('Giờ đăng không hợp lệ.')
              await window.api.moveScheduled(moving.id, instant.toISOString())
              setMoving(null)
              setQueue(await window.api.queue())
            })
          }}
        >
          {error && <Alert type="error" title={error} showIcon />}
          <label className="move-time-field">
            Ngày và giờ mới (giờ Việt Nam)
            <Input
              type="datetime-local"
              value={moveTime}
              onChange={(event) => setMoveTime(event.target.value)}
            />
          </label>
        </Modal>
      </main>
    </ConfigProvider>
  )
}

export default App
