import { PlusOutlined } from '@ant-design/icons'
import {
  Alert,
  Button,
  Card,
  Empty,
  Input,
  Modal,
  Popconfirm,
  Radio,
  Select,
  Space,
  Switch,
  Tag,
  Typography
} from 'antd'
import { useState } from 'react'
import type {
  AppSettings,
  AppSettingsPatch,
  Channel,
  PlatformConnectionStatus,
  PlatformConnectionSummary,
  SchedulerSettings
} from '../../../shared/importTypes'
import { PlatformBadge } from '../components/PlatformBadge'
import { formatIpcError, GRAPH_VERSION_PATTERN } from '../styles/theme'

export interface AccountsSettingsPageProps {
  connections: PlatformConnectionSummary[]
  channels: Channel[]
  appSettings: AppSettings
  scheduler: SchedulerSettings | null
  busy?: boolean
  onSaveAppSettings: (patch: AppSettingsPatch) => Promise<void>
  onConnectAccount: (config?: {
    appId: string
    configId: string
    graphVersion: string
  }) => Promise<void>
  onConnectYoutubeAccount?: (config?: { clientId: string; clientSecret: string }) => Promise<void>
  onReconnectConnection: (connectionId: string) => Promise<void>
  onDisconnectConnection: (connectionId: string) => Promise<void>
  onToggleChannelEnabled: (channelId: string, enabled: boolean) => Promise<void>
  onUpdateDesktopSettings: {
    setKeepInTray: (v: boolean) => Promise<void>
    setOpenAtLogin: (v: boolean) => Promise<void>
    setNotifications: (v: boolean) => Promise<void>
  }
}

const CONNECTION_STATUS_META: Record<PlatformConnectionStatus, { label: string; color: string }> = {
  active: { label: 'Đang hoạt động', color: 'success' },
  reconnect_required: { label: 'Cần kết nối lại', color: 'error' },
  disconnected: { label: 'Đã ngắt kết nối', color: 'default' }
}

export function AccountsSettingsPage({
  connections,
  channels,
  appSettings,
  scheduler,
  busy = false,
  onSaveAppSettings,
  onConnectAccount,
  onConnectYoutubeAccount,
  onReconnectConnection,
  onDisconnectConnection,
  onToggleChannelEnabled,
  onUpdateDesktopSettings
}: AccountsSettingsPageProps): React.JSX.Element {
  const propSettingsKey = `${appSettings.defaultMetaAppId}\0${appSettings.defaultMetaConfigId}\0${appSettings.defaultMetaGraphVersion}`
  const [metaDraft, setMetaDraft] = useState<{
    key: string
    appId: string
    configId: string
    graphVersion: string
  } | null>(null)
  const activeDraft = metaDraft?.key === propSettingsKey ? metaDraft : null
  const defaultAppId = activeDraft?.appId ?? appSettings.defaultMetaAppId
  const defaultConfigId = activeDraft?.configId ?? appSettings.defaultMetaConfigId
  const defaultGraphVersion = activeDraft?.graphVersion ?? appSettings.defaultMetaGraphVersion

  const propYoutubeKey = appSettings.defaultYoutubeClientId ?? ''
  const [youtubeDraft, setYoutubeDraft] = useState<{
    key: string
    clientId: string
  } | null>(null)
  const activeYoutubeDraft = youtubeDraft?.key === propYoutubeKey ? youtubeDraft : null
  const defaultYoutubeClientId =
    activeYoutubeDraft?.clientId ?? appSettings.defaultYoutubeClientId ?? ''
  const [defaultYoutubeClientSecret, setDefaultYoutubeClientSecret] = useState('')

  function updateMetaDraft(
    patch: Partial<{ appId: string; configId: string; graphVersion: string }>
  ): void {
    setMetaDraft({
      key: propSettingsKey,
      appId: patch.appId ?? defaultAppId,
      configId: patch.configId ?? defaultConfigId,
      graphVersion: patch.graphVersion ?? defaultGraphVersion
    })
  }

  const [addModalOpen, setAddModalOpen] = useState(false)
  const [connectMode, setConnectMode] = useState<'default' | 'custom'>('default')
  const [customAppId, setCustomAppId] = useState('')
  const [customConfigId, setCustomConfigId] = useState('')
  const [customGraphVersion, setCustomGraphVersion] = useState(
    appSettings.defaultMetaGraphVersion || 'v26.0'
  )

  const [addYoutubeModalOpen, setAddYoutubeModalOpen] = useState(false)
  const [youtubeConnectMode, setYoutubeConnectMode] = useState<'default' | 'custom'>('default')
  const [customYoutubeClientId, setCustomYoutubeClientId] = useState('')
  const [customYoutubeClientSecret, setCustomYoutubeClientSecret] = useState('')

  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [modalError, setModalError] = useState('')
  const [notice, setNotice] = useState('')

  const effectiveBusy = busy || submitting

  async function runAction(
    action: () => Promise<void>,
    options?: { successMessage?: string; inModal?: boolean }
  ): Promise<boolean> {
    setSubmitting(true)
    setError('')
    setModalError('')
    setNotice('')
    try {
      await action()
      if (options?.successMessage) setNotice(options.successMessage)
      return true
    } catch (reason) {
      const message = formatIpcError(reason)
      if (options?.inModal) setModalError(message)
      else setError(message)
      return false
    } finally {
      setSubmitting(false)
    }
  }

  function openAddAccountModal(): void {
    setError('')
    setModalError('')
    setNotice('')
    setConnectMode('default')
    setCustomAppId('')
    setCustomConfigId('')
    setCustomGraphVersion(appSettings.defaultMetaGraphVersion || 'v26.0')
    setAddModalOpen(true)
  }

  function openAddYoutubeModal(): void {
    setError('')
    setModalError('')
    setNotice('')
    setYoutubeConnectMode('default')
    setCustomYoutubeClientId('')
    setCustomYoutubeClientSecret('')
    setAddYoutubeModalOpen(true)
  }

  function closeAddYoutubeModal(): void {
    setCustomYoutubeClientId('')
    setCustomYoutubeClientSecret('')
    setAddYoutubeModalOpen(false)
  }

  async function handleSaveDefaultMeta(): Promise<void> {
    const version = defaultGraphVersion.trim()
    if (version && !GRAPH_VERSION_PATTERN.test(version)) {
      setError('Graph API Version phải có dạng v26.0.')
      setNotice('')
      return
    }
    await runAction(
      () =>
        onSaveAppSettings({
          defaultMetaAppId: defaultAppId.trim(),
          defaultMetaConfigId: defaultConfigId.trim(),
          defaultMetaGraphVersion: version || 'v26.0'
        }),
      { successMessage: 'Đã lưu cấu hình Meta App mặc định.' }
    )
  }

  async function handleSaveDefaultYoutube(): Promise<void> {
    const patch: AppSettingsPatch = {
      defaultYoutubeClientId: defaultYoutubeClientId.trim()
    }
    const trimmedSecret = defaultYoutubeClientSecret.trim()
    if (trimmedSecret) {
      patch.defaultYoutubeClientSecret = trimmedSecret
    }
    const ok = await runAction(() => onSaveAppSettings(patch), {
      successMessage: 'Đã lưu cấu hình Google / YouTube OAuth mặc định.'
    })
    if (ok) {
      setDefaultYoutubeClientSecret('')
    }
  }

  async function handleClearYoutubeSecret(): Promise<void> {
    const ok = await runAction(() => onSaveAppSettings({ defaultYoutubeClientSecret: '' }), {
      successMessage: 'Đã xóa Client Secret khỏi kho mã hóa.'
    })
    if (ok) {
      setDefaultYoutubeClientSecret('')
    }
  }

  async function handleSubmitConnectAccount(): Promise<void> {
    if (connectMode === 'default') {
      const ok = await runAction(() => onConnectAccount(), { inModal: true })
      if (ok) setAddModalOpen(false)
      return
    }

    const appId = customAppId.trim()
    const configId = customConfigId.trim()
    const graphVersion = customGraphVersion.trim()
    if (!appId || !configId || !GRAPH_VERSION_PATTERN.test(graphVersion)) {
      setModalError('Kiểm tra Meta App ID, Config ID và Graph Version (ví dụ v26.0).')
      setNotice('')
      return
    }

    const ok = await runAction(() => onConnectAccount({ appId, configId, graphVersion }), {
      inModal: true
    })
    if (ok) setAddModalOpen(false)
  }

  async function handleSubmitConnectYoutubeAccount(): Promise<void> {
    if (!onConnectYoutubeAccount) {
      setModalError('Tính năng kết nối YouTube chưa khả dụng.')
      return
    }
    if (youtubeConnectMode === 'default') {
      const ok = await runAction(() => onConnectYoutubeAccount(), { inModal: true })
      if (ok) closeAddYoutubeModal()
      return
    }

    const clientId = customYoutubeClientId.trim()
    const clientSecret = customYoutubeClientSecret.trim()
    if (!clientId || !clientSecret) {
      setModalError('Kiểm tra Google Client ID và Client Secret.')
      setNotice('')
      return
    }

    const ok = await runAction(() => onConnectYoutubeAccount({ clientId, clientSecret }), {
      inModal: true
    })
    if (ok) closeAddYoutubeModal()
  }

  function renderChannelRow(channel: Channel, showStatusText: boolean): React.JSX.Element {
    return (
      <div key={channel.id} className="connection-channel-row">
        <div className="channel-cell">
          <PlatformBadge platform={channel.platform} />
          <span>{channel.name}</span>
        </div>
        <Space size="small">
          {showStatusText && (
            <Typography.Text type="secondary">
              {channel.enabled ? 'Đang bật quản lý' : 'Đang tắt quản lý'}
            </Typography.Text>
          )}
          <Switch
            checked={channel.enabled}
            disabled={effectiveBusy}
            aria-label={`Quản lý kênh ${channel.name}`}
            onChange={(checked) =>
              void runAction(() => onToggleChannelEnabled(channel.id, checked))
            }
          />
        </Space>
      </div>
    )
  }

  const channelsByConnection = new Map<string, Channel[]>()
  const unassignedChannels: Channel[] = []
  const knownConnectionIds = new Set(connections.map((c) => c.id))
  for (const channel of channels) {
    if (channel.connectionId && knownConnectionIds.has(channel.connectionId)) {
      const list = channelsByConnection.get(channel.connectionId)
      if (list) list.push(channel)
      else channelsByConnection.set(channel.connectionId, [channel])
    } else {
      unassignedChannels.push(channel)
    }
  }

  return (
    <div className="app-page">
      <div className="page-header">
        <div>
          <Typography.Title level={1}>Tài khoản & Cài đặt</Typography.Title>
          <Typography.Text type="secondary">
            Quản lý cấu hình Meta App, Google / YouTube OAuth, nhiều tài khoản
            Facebook/Instagram/YouTube và tùy chọn Windows.
          </Typography.Text>
        </div>
      </div>

      {error && <Alert type="error" showIcon title={error} />}
      {notice && <Alert type="success" showIcon title={notice} />}

      <Card className="app-card" title="Cấu hình Meta App mặc định">
        <div className="settings-form-grid">
          <div className="field-stack">
            <label className="field-label" htmlFor="default-meta-app-id">
              App ID mặc định
            </label>
            <Input
              id="default-meta-app-id"
              value={defaultAppId}
              disabled={effectiveBusy}
              placeholder="Ví dụ: 123456789012345"
              onChange={(event) => updateMetaDraft({ appId: event.target.value })}
            />
          </div>

          <div className="field-stack">
            <label className="field-label" htmlFor="default-meta-config-id">
              Config ID mặc định
            </label>
            <Input
              id="default-meta-config-id"
              value={defaultConfigId}
              disabled={effectiveBusy}
              placeholder="ID cấu hình Facebook Login for Business"
              onChange={(event) => updateMetaDraft({ configId: event.target.value })}
            />
          </div>

          <div className="field-stack">
            <label className="field-label" htmlFor="default-meta-graph-version">
              Graph Version mặc định
            </label>
            <Input
              id="default-meta-graph-version"
              value={defaultGraphVersion}
              disabled={effectiveBusy}
              placeholder="v26.0"
              onChange={(event) => updateMetaDraft({ graphVersion: event.target.value })}
            />
          </div>

          <Button
            type="primary"
            disabled={effectiveBusy}
            onClick={() => void handleSaveDefaultMeta()}
          >
            Lưu cấu hình
          </Button>
        </div>
      </Card>

      <Card className="app-card" title="Google / YouTube OAuth mặc định">
        <div className="settings-form-grid settings-form-grid--two">
          <div className="field-stack">
            <label className="field-label" htmlFor="default-youtube-client-id">
              Client ID mặc định
            </label>
            <Input
              id="default-youtube-client-id"
              value={defaultYoutubeClientId}
              disabled={effectiveBusy}
              placeholder="Ví dụ: 123456789-abc.apps.googleusercontent.com"
              onChange={(event) =>
                setYoutubeDraft({ key: propYoutubeKey, clientId: event.target.value })
              }
            />
          </div>

          <div className="field-stack">
            <label className="field-label" htmlFor="default-youtube-client-secret">
              Client Secret mặc định
            </label>
            <Input.Password
              id="default-youtube-client-secret"
              value={defaultYoutubeClientSecret}
              disabled={effectiveBusy}
              placeholder={
                appSettings.hasDefaultYoutubeClientSecret
                  ? 'Đã lưu (để trống nếu giữ nguyên)'
                  : 'Nhập Google Client Secret'
              }
              onChange={(event) => setDefaultYoutubeClientSecret(event.target.value)}
            />
          </div>

          <div className="settings-form-actions">
            <Button
              type="primary"
              disabled={effectiveBusy}
              onClick={() => void handleSaveDefaultYoutube()}
            >
              Lưu cấu hình Google
            </Button>
            {appSettings.hasDefaultYoutubeClientSecret && (
              <Button disabled={effectiveBusy} onClick={() => void handleClearYoutubeSecret()}>
                Xóa Client Secret
              </Button>
            )}
          </div>
        </div>

        <div className="settings-secret-status">
          {appSettings.hasDefaultYoutubeClientSecret ? (
            <Tag color="success">Đã lưu Client Secret được mã hóa</Tag>
          ) : (
            <Typography.Text type="secondary">
              Chưa lưu Google Client Secret mặc định.
            </Typography.Text>
          )}
        </div>
      </Card>

      <Card
        className="app-card"
        title="Tài khoản đã kết nối"
        extra={
          <Space size="small" wrap>
            <Button
              type="primary"
              icon={<PlusOutlined aria-hidden="true" />}
              disabled={effectiveBusy}
              onClick={openAddAccountModal}
            >
              Thêm tài khoản Meta
            </Button>
            <Button
              className="youtube-connect-btn"
              icon={<PlusOutlined aria-hidden="true" />}
              disabled={effectiveBusy}
              onClick={openAddYoutubeModal}
            >
              Thêm tài khoản YouTube
            </Button>
          </Space>
        }
      >
        {connections.length === 0 ? (
          <Empty
            description="Chưa có tài khoản nào được kết nối."
            image={Empty.PRESENTED_IMAGE_SIMPLE}
          >
            <Space size="small" wrap>
              <Button type="primary" disabled={effectiveBusy} onClick={openAddAccountModal}>
                Thêm tài khoản Meta
              </Button>
              <Button
                className="youtube-connect-btn"
                disabled={effectiveBusy}
                onClick={openAddYoutubeModal}
              >
                Thêm tài khoản YouTube
              </Button>
            </Space>
          </Empty>
        ) : (
          <div className="connection-list">
            {connections.map((connection) => {
              const isYoutube = connection.provider === 'youtube'
              const statusMeta = CONNECTION_STATUS_META[connection.status]
              const ownedChannels = channelsByConnection.get(connection.id) ?? []

              return (
                <section key={connection.id} className="connection-card">
                  <div className="connection-card-header">
                    <div>
                      <Space size="small" wrap>
                        <Tag color={isYoutube ? 'red' : 'blue'}>
                          {isYoutube ? 'YouTube' : 'Meta'}
                        </Tag>
                        <Typography.Text strong>{connection.name}</Typography.Text>
                        <Tag color={statusMeta.color}>{statusMeta.label}</Tag>
                      </Space>
                      <div className="connection-meta tabular-nums">
                        {isYoutube ? (
                          <>
                            <span>Client ID: {connection.appId || '—'}</span>
                            {connection.externalAccountId && (
                              <span>Channel ID: {connection.externalAccountId}</span>
                            )}
                          </>
                        ) : (
                          <>
                            <span>App ID: {connection.appId || '—'}</span>
                            <span>Config ID: {connection.configId || '—'}</span>
                            <span>Graph: {connection.graphVersion}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <Space size="small" wrap>
                      <Button
                        size="small"
                        disabled={effectiveBusy}
                        onClick={() => void runAction(() => onReconnectConnection(connection.id))}
                      >
                        Kết nối lại
                      </Button>
                      <Popconfirm
                        title={
                          isYoutube
                            ? 'Ngắt kết nối tài khoản YouTube này?'
                            : 'Ngắt kết nối tài khoản Meta này?'
                        }
                        description="Token đăng bài sẽ bị xóa khỏi máy, hàng đợi và nhật ký vẫn được giữ lại."
                        okText="Xác nhận"
                        cancelText="Quay lại"
                        okButtonProps={{ danger: true }}
                        onConfirm={() => runAction(() => onDisconnectConnection(connection.id))}
                      >
                        <Button size="small" danger disabled={effectiveBusy}>
                          Ngắt kết nối
                        </Button>
                      </Popconfirm>
                    </Space>
                  </div>

                  {connection.lastError && (
                    <Alert type="error" showIcon title={connection.lastError} />
                  )}

                  <div className="connection-scopes">
                    <Typography.Text type="secondary">Quyền đã cấp:</Typography.Text>
                    {connection.grantedScopes.length ? (
                      connection.grantedScopes.map((scope) => <Tag key={scope}>{scope}</Tag>)
                    ) : (
                      <Typography.Text type="secondary">Không có thông tin quyền</Typography.Text>
                    )}
                    {connection.declinedScopes.length > 0 && (
                      <>
                        <Typography.Text type="danger">Quyền bị từ chối:</Typography.Text>
                        {connection.declinedScopes.map((scope) => (
                          <Tag key={scope} color="error">
                            {scope}
                          </Tag>
                        ))}
                      </>
                    )}
                  </div>

                  <div className="connection-channels">
                    <Typography.Text type="secondary">
                      Kênh thuộc tài khoản ({ownedChannels.length})
                    </Typography.Text>
                    {ownedChannels.length === 0 ? (
                      <Typography.Text type="secondary">
                        {isYoutube
                          ? 'Chưa có kênh YouTube nào thuộc kết nối này.'
                          : 'Chưa có Page hoặc tài khoản Instagram nào thuộc kết nối này.'}
                      </Typography.Text>
                    ) : (
                      ownedChannels.map((channel) => renderChannelRow(channel, true))
                    )}
                  </div>
                </section>
              )
            })}

            {unassignedChannels.length > 0 && (
              <section className="connection-card">
                <Typography.Text strong>Kênh chưa gắn tài khoản</Typography.Text>
                <div className="connection-channels">
                  {unassignedChannels.map((channel) => renderChannelRow(channel, false))}
                </div>
              </section>
            )}
          </div>
        )}
      </Card>

      <Card className="app-card" title="Vận hành & Windows">
        <div className="settings-toggle-list">
          <div className="settings-toggle-row">
            <div>
              <Typography.Text strong>Số lượt upload đồng thời tối đa</Typography.Text>
              <div>
                <Typography.Text type="secondary">
                  Giới hạn số video tải lên cùng lúc khi nhiều kênh trùng khung giờ (1–5).
                </Typography.Text>
              </div>
            </div>
            <Select
              aria-label="Số lượt upload đồng thời tối đa"
              style={{ width: 170 }}
              value={appSettings.maxConcurrentUploads}
              disabled={effectiveBusy}
              options={[1, 2, 3, 4, 5].map((count) => ({
                value: count,
                label: count === 2 ? '2 lượt (Mặc định)' : `${count} lượt`
              }))}
              onChange={(value) =>
                void runAction(() => onSaveAppSettings({ maxConcurrentUploads: value }), {
                  successMessage: 'Đã cập nhật giới hạn upload đồng thời.'
                })
              }
            />
          </div>

          <div className="settings-toggle-row">
            <div>
              <Typography.Text strong>
                Giữ ứng dụng trong khay hệ thống khi đóng cửa sổ
              </Typography.Text>
              {scheduler && !scheduler.trayAvailable && (
                <div>
                  <Typography.Text type="secondary">Khay hệ thống không khả dụng.</Typography.Text>
                </div>
              )}
            </div>
            <Switch
              aria-label="Giữ ứng dụng trong khay hệ thống khi đóng cửa sổ"
              checked={Boolean(scheduler?.keepInTray)}
              disabled={effectiveBusy || !scheduler?.trayAvailable}
              onChange={(checked) =>
                void runAction(() => onUpdateDesktopSettings.setKeepInTray(checked))
              }
            />
          </div>

          <div className="settings-toggle-row">
            <div>
              <Typography.Text strong>Khởi động cùng Windows</Typography.Text>
              {scheduler && !scheduler.loginAvailable && (
                <div>
                  <Typography.Text type="secondary">Có trong bản cài Windows</Typography.Text>
                </div>
              )}
            </div>
            <Switch
              aria-label="Khởi động cùng Windows"
              checked={Boolean(scheduler?.openAtLogin)}
              disabled={effectiveBusy || !scheduler?.loginAvailable}
              onChange={(checked) =>
                void runAction(() => onUpdateDesktopSettings.setOpenAtLogin(checked))
              }
            />
          </div>

          <div className="settings-toggle-row">
            <div>
              <Typography.Text strong>Thông báo trên máy</Typography.Text>
              <div>
                <Typography.Text type="secondary">
                  Báo khi cần kết nối lại tài khoản hoặc có bài đăng gặp lỗi.
                </Typography.Text>
              </div>
            </div>
            <Switch
              aria-label="Thông báo trên máy"
              checked={Boolean(scheduler?.notifications)}
              disabled={effectiveBusy || !scheduler}
              onChange={(checked) =>
                void runAction(() => onUpdateDesktopSettings.setNotifications(checked))
              }
            />
          </div>
        </div>
      </Card>

      <Modal
        title="Thêm tài khoản Meta"
        open={addModalOpen}
        okText="Đăng nhập Meta"
        cancelText="Hủy"
        confirmLoading={effectiveBusy}
        onCancel={() => {
          if (!effectiveBusy) setAddModalOpen(false)
        }}
        onOk={() => void handleSubmitConnectAccount()}
      >
        <div className="modal-stack">
          {modalError && <Alert type="error" showIcon title={modalError} />}

          <Radio.Group
            value={connectMode}
            onChange={(event) => setConnectMode(event.target.value as 'default' | 'custom')}
          >
            <Space orientation="vertical">
              <Radio value="default">Dùng cấu hình mặc định</Radio>
              <Radio value="custom">Nhập App ID / Config ID riêng cho tài khoản này</Radio>
            </Space>
          </Radio.Group>

          {connectMode === 'default' ? (
            <Alert
              type={
                appSettings.defaultMetaAppId && appSettings.defaultMetaConfigId ? 'info' : 'warning'
              }
              showIcon
              title={
                appSettings.defaultMetaAppId && appSettings.defaultMetaConfigId
                  ? `Dùng App ID ${appSettings.defaultMetaAppId} · Graph ${appSettings.defaultMetaGraphVersion}`
                  : 'Chưa cấu hình Meta App mặc định'
              }
              description={
                appSettings.defaultMetaAppId && appSettings.defaultMetaConfigId
                  ? `Config ID: ${appSettings.defaultMetaConfigId}`
                  : 'Vui lòng lưu App ID và Config ID mặc định trước, hoặc chọn nhập cấu hình riêng.'
              }
            />
          ) : (
            <div className="modal-stack">
              <div className="field-stack">
                <label className="field-label" htmlFor="custom-meta-app-id">
                  App ID
                </label>
                <Input
                  id="custom-meta-app-id"
                  value={customAppId}
                  disabled={effectiveBusy}
                  placeholder="Nhập App ID cho tài khoản này"
                  onChange={(event) => setCustomAppId(event.target.value)}
                />
              </div>

              <div className="field-stack">
                <label className="field-label" htmlFor="custom-meta-config-id">
                  Config ID
                </label>
                <Input
                  id="custom-meta-config-id"
                  value={customConfigId}
                  disabled={effectiveBusy}
                  placeholder="Nhập Config ID"
                  onChange={(event) => setCustomConfigId(event.target.value)}
                />
              </div>

              <div className="field-stack">
                <label className="field-label" htmlFor="custom-meta-graph-version">
                  Graph Version
                </label>
                <Input
                  id="custom-meta-graph-version"
                  value={customGraphVersion}
                  disabled={effectiveBusy}
                  placeholder="v26.0"
                  onChange={(event) => setCustomGraphVersion(event.target.value)}
                />
              </div>
            </div>
          )}
        </div>
      </Modal>

      <Modal
        title="Thêm tài khoản YouTube"
        open={addYoutubeModalOpen}
        okText="Đăng nhập Google"
        cancelText="Hủy"
        confirmLoading={effectiveBusy}
        onCancel={() => {
          if (!effectiveBusy) closeAddYoutubeModal()
        }}
        onOk={() => void handleSubmitConnectYoutubeAccount()}
      >
        <div className="modal-stack">
          {modalError && <Alert type="error" showIcon title={modalError} />}

          <Typography.Text type="secondary">
            Google sẽ mở trình duyệt hệ thống để xác thực và cấp quyền tải lên YouTube Shorts.
          </Typography.Text>

          <Radio.Group
            value={youtubeConnectMode}
            onChange={(event) => setYoutubeConnectMode(event.target.value as 'default' | 'custom')}
          >
            <Space orientation="vertical">
              <Radio value="default">Dùng cấu hình Google mặc định</Radio>
              <Radio value="custom">Nhập Client ID / Client Secret riêng cho tài khoản này</Radio>
            </Space>
          </Radio.Group>

          {youtubeConnectMode === 'default' ? (
            <Alert
              type={
                appSettings.defaultYoutubeClientId && appSettings.hasDefaultYoutubeClientSecret
                  ? 'info'
                  : 'warning'
              }
              showIcon
              title={
                appSettings.defaultYoutubeClientId && appSettings.hasDefaultYoutubeClientSecret
                  ? `Dùng Client ID ${appSettings.defaultYoutubeClientId}`
                  : 'Chưa cấu hình Google / YouTube OAuth mặc định'
              }
              description={
                appSettings.defaultYoutubeClientId && appSettings.hasDefaultYoutubeClientSecret
                  ? 'Client Secret mặc định đã được mã hóa. Nhấn Đăng nhập Google để tiếp tục trên trình duyệt hệ thống.'
                  : 'Vui lòng lưu Client ID và Client Secret mặc định trước, hoặc chọn nhập cấu hình riêng.'
              }
            />
          ) : (
            <div className="modal-stack">
              <div className="field-stack">
                <label className="field-label" htmlFor="custom-youtube-client-id">
                  Client ID
                </label>
                <Input
                  id="custom-youtube-client-id"
                  value={customYoutubeClientId}
                  disabled={effectiveBusy}
                  placeholder="Nhập Google OAuth Client ID"
                  onChange={(event) => setCustomYoutubeClientId(event.target.value)}
                />
              </div>

              <div className="field-stack">
                <label className="field-label" htmlFor="custom-youtube-client-secret">
                  Client Secret
                </label>
                <Input.Password
                  id="custom-youtube-client-secret"
                  value={customYoutubeClientSecret}
                  disabled={effectiveBusy}
                  placeholder="Nhập Google OAuth Client Secret"
                  onChange={(event) => setCustomYoutubeClientSecret(event.target.value)}
                />
              </div>
            </div>
          )}
        </div>
      </Modal>
    </div>
  )
}
