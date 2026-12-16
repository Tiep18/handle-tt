import {
  Alert,
  Button,
  Descriptions,
  Drawer,
  Input,
  Popconfirm,
  Space,
  Tag,
  Typography
} from 'antd'
import { useEffect, useRef, useState } from 'react'
import {
  composeMetaCaption,
  metaMaxCaptionLength,
  parseTags,
  validateContentForPlatform,
  youtubeMaxDescriptionLength,
  youtubeMaxTagsCharLength,
  youtubeMaxTitleLength,
  youtubeTagsCharLength
} from '../../../shared/contentFormat'
import { instagramUploadContainer } from '../../../shared/importTypes'
import type {
  AuditEvent,
  AuditLevel,
  Channel,
  ChannelPlatform,
  QueueItem,
  UpdateScheduledInput
} from '../../../shared/importTypes'
import {
  QUEUE_STATE_META,
  formatIpcError,
  formatVietnamDateTime,
  formatVietnamInputTime
} from '../styles/theme'
import { PlatformBadge } from './PlatformBadge'

export interface QueueItemDrawerProps {
  open: boolean
  item: QueueItem | null
  channel: Channel | null
  connectionName?: string | null
  auditEvents: AuditEvent[]
  schedulerEnabled?: boolean
  busy?: boolean
  onClose: () => void
  onUpdateScheduled: (id: number, input: UpdateScheduledInput) => Promise<void>
  onMoveScheduled: (id: number, scheduledAt: string) => Promise<void>
  onUnlockScheduled: (id: number) => Promise<void>
  onCancelScheduled: (id: number) => Promise<void>
  onRetryComment: (id: number) => Promise<void>
  onResumeInstagram: (id: number) => Promise<string | void>
  onRequeueReview: (id: number) => Promise<void>
  onLoadAuditEvents?: (queueItemId: number) => Promise<AuditEvent[]>
}

const AUDIT_LEVEL_META: Record<AuditLevel, { label: string; color: string }> = {
  info: { label: 'Thông tin', color: 'default' },
  warning: { label: 'Cảnh báo', color: 'warning' },
  error: { label: 'Lỗi', color: 'error' }
}

/** Slide-over detail drawer for inspecting, editing, and recovering a single queue item. */
export function QueueItemDrawer({
  open,
  item,
  channel,
  connectionName,
  auditEvents,
  schedulerEnabled = true,
  busy = false,
  onClose,
  onUpdateScheduled,
  onMoveScheduled,
  onUnlockScheduled,
  onCancelScheduled,
  onRetryComment,
  onResumeInstagram,
  onRequeueReview,
  onLoadAuditEvents
}: QueueItemDrawerProps): React.JSX.Element {
  const initialTitle = item?.title ?? ''
  const initialDescription = item
    ? !(item.title ?? '').trim() && !(item.description ?? '').trim()
      ? item.caption
      : (item.description ?? '')
    : ''
  const initialTagsText = item ? (item.tags ?? []).join(', ') : ''
  const initialComment = item?.comment ?? ''

  const itemKey =
    open && item
      ? `1\0${item.id}\0${item.title ?? ''}\0${item.description ?? ''}\0${(item.tags ?? []).join(',')}\0${item.caption}\0${item.comment}\0${item.scheduledAt}\0${item.state}\0${item.locked}`
      : '0'
  const [draft, setDraft] = useState<{
    key: string
    title: string
    description: string
    tagsText: string
    comment: string
    moveTime: string
  } | null>(null)
  const [feedback, setFeedback] = useState<{
    itemId: number
    error: string
    notice: string
  } | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [loadedAudit, setLoadedAudit] = useState<{ itemId: number; events: AuditEvent[] } | null>(
    null
  )
  const loadAuditRef = useRef(onLoadAuditEvents)
  useEffect(() => {
    loadAuditRef.current = onLoadAuditEvents
  }, [onLoadAuditEvents])

  const itemId = item?.id ?? null
  useEffect(() => {
    const loader = loadAuditRef.current
    if (!open || itemId === null || !loader) return
    let active = true
    void loader(itemId)
      .then((events) => {
        if (active) setLoadedAudit({ itemId, events })
      })
      .catch(() => {
        if (active) setLoadedAudit(null)
      })
    return () => {
      active = false
    }
  }, [open, itemId, itemKey])

  const activeDraft = open && item && draft?.key === itemKey ? draft : null
  const title = activeDraft?.title ?? initialTitle
  const description = activeDraft?.description ?? initialDescription
  const tagsText = activeDraft?.tagsText ?? initialTagsText
  const comment = activeDraft?.comment ?? initialComment
  const moveTime = activeDraft?.moveTime ?? (item ? formatVietnamInputTime(item.scheduledAt) : '')
  const activeFeedback = open && item && feedback?.itemId === item.id ? feedback : null
  const effectiveBusy = busy || submitting

  const platform: ChannelPlatform =
    channel?.platform ??
    (item?.channelId.startsWith('youtube:')
      ? 'youtube'
      : item?.channelId.startsWith('instagram:')
        ? 'instagram'
        : 'facebook')
  const isYoutube = platform === 'youtube'
  const parsedTags = parseTags(tagsText)
  const composedMeta = isYoutube ? '' : composeMetaCaption({ title, description, tags: parsedTags })
  const youtubeTagLength = youtubeTagsCharLength(parsedTags)

  function handleClose(): void {
    if (effectiveBusy) return
    setDraft(null)
    setFeedback(null)
    onClose()
  }

  function updateDraft(
    patch: Partial<{
      title: string
      description: string
      tagsText: string
      comment: string
      moveTime: string
    }>
  ): void {
    if (!item) return
    setDraft({
      key: itemKey,
      title: patch.title ?? title,
      description: patch.description ?? description,
      tagsText: patch.tagsText ?? tagsText,
      comment: patch.comment ?? comment,
      moveTime: patch.moveTime ?? moveTime
    })
  }

  async function runAction(action: () => Promise<void>, successMessage?: string): Promise<void> {
    if (!item) return
    const targetId = item.id
    setSubmitting(true)
    setFeedback({ itemId: targetId, error: '', notice: '' })
    try {
      await action()
      if (successMessage) {
        setFeedback({ itemId: targetId, error: '', notice: successMessage })
      }
    } catch (reason) {
      setFeedback({ itemId: targetId, error: formatIpcError(reason), notice: '' })
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSaveContent(): Promise<void> {
    if (!item) return
    const trimmedTitle = title.trim()
    const trimmedDescription = description.trim()
    const nextTags = parseTags(tagsText)
    const trimmedComment = comment.trim()
    const validation = validateContentForPlatform(
      {
        title: trimmedTitle,
        description: trimmedDescription,
        tags: nextTags,
        legacyFormat: false
      },
      platform
    )
    if (validation.error) {
      setFeedback({
        itemId: item.id,
        error: validation.error,
        notice: ''
      })
      return
    }
    await runAction(
      () =>
        onUpdateScheduled(item.id, {
          title: trimmedTitle,
          description: trimmedDescription,
          tags: nextTags,
          comment: trimmedComment
        }),
      'Đã lưu nội dung bài đăng.'
    )
  }

  async function handleMoveTime(): Promise<void> {
    if (!item) return
    const instant = new Date(`${moveTime}+07:00`)
    if (!moveTime || !Number.isFinite(instant.getTime())) {
      setFeedback({
        itemId: item.id,
        error: 'Giờ đăng không hợp lệ.',
        notice: ''
      })
      return
    }
    await runAction(
      () => onMoveScheduled(item.id, instant.toISOString()),
      'Đã cập nhật giờ đăng thủ công.'
    )
  }

  const itemAuditEvents = item
    ? loadedAudit?.itemId === item.id
      ? loadedAudit.events
      : auditEvents.filter((event) => event.queueItemId === item.id)
    : []

  const filename = item ? (item.videoPath.split(/[\\/]/).at(-1) ?? item.videoPath) : ''
  const stateMeta = item ? QUEUE_STATE_META[item.state] : null

  return (
    <Drawer
      title={item ? `Chi tiết bài #${item.id}` : 'Chi tiết bài đăng'}
      placement="right"
      size={540}
      open={open && item !== null}
      destroyOnHidden
      mask={{ closable: !effectiveBusy }}
      onClose={handleClose}
    >
      {item && (
        <div className="drawer-stack">
          {activeFeedback?.error && <Alert type="error" showIcon title={activeFeedback.error} />}
          {activeFeedback?.notice && (
            <Alert type="success" showIcon title={activeFeedback.notice} />
          )}

          <Descriptions
            size="small"
            column={1}
            bordered
            items={[
              {
                key: 'channel',
                label: 'Kênh',
                children: (
                  <div className="channel-cell">
                    {channel ? (
                      <>
                        <PlatformBadge platform={channel.platform} />
                        <Typography.Text strong>{channel.name}</Typography.Text>
                      </>
                    ) : (
                      <Typography.Text>{item.channelId}</Typography.Text>
                    )}
                    {connectionName && (
                      <Typography.Text type="secondary">({connectionName})</Typography.Text>
                    )}
                  </div>
                )
              },
              {
                key: 'video',
                label: 'Video',
                children: (
                  <Space orientation="vertical" size={2}>
                    <Typography.Text strong>{filename}</Typography.Text>
                    <Typography.Text type="secondary" copyable={{ text: item.videoPath }}>
                      {item.videoPath}
                    </Typography.Text>
                  </Space>
                )
              },
              {
                key: 'state',
                label: 'Trạng thái',
                children: (
                  <Space size="small" wrap>
                    {stateMeta && <Tag color={stateMeta.color}>{stateMeta.label}</Tag>}
                    {item.state === 'retry_wait' && item.nextRetryAt && (
                      <Typography.Text type="secondary" className="tabular-nums">
                        Thử lại {item.retryCount}/3 · {formatVietnamDateTime(item.nextRetryAt)}
                      </Typography.Text>
                    )}
                  </Space>
                )
              },
              {
                key: 'scheduledAt',
                label: 'Giờ đăng dự kiến',
                children: (
                  <Space size="small" wrap>
                    <span className="tabular-nums">{formatVietnamDateTime(item.scheduledAt)}</span>
                    {item.locked ? <Tag color="blue">Đặt tay</Tag> : <Tag>Lịch tự động</Tag>}
                  </Space>
                )
              },
              {
                key: 'remotePostId',
                label: isYoutube ? 'ID video YouTube' : 'ID bài đăng Meta',
                children: item.remotePostId ? (
                  <Typography.Text copyable={{ text: item.remotePostId }} className="tabular-nums">
                    {item.remotePostId}
                  </Typography.Text>
                ) : (
                  <Typography.Text type="secondary">—</Typography.Text>
                )
              },
              {
                key: 'remoteCommentId',
                label: isYoutube ? 'ID bình luận YouTube' : 'ID bình luận Meta',
                children: item.remoteCommentId ? (
                  <Typography.Text
                    copyable={{ text: item.remoteCommentId }}
                    className="tabular-nums"
                  >
                    {item.remoteCommentId}
                  </Typography.Text>
                ) : (
                  <Typography.Text type="secondary">—</Typography.Text>
                )
              }
            ]}
          />

          {item.error && (
            <Alert
              type={item.state === 'retry_wait' ? 'warning' : 'error'}
              showIcon
              title="Thông báo lỗi gần nhất"
              description={item.error}
            />
          )}

          {item.state === 'scheduled' ? (
            <>
              <section className="drawer-section" aria-label="Chỉnh sửa nội dung bài chờ">
                <Typography.Text strong>Nội dung bài đăng</Typography.Text>
                <div className="field-stack">
                  <div className="drawer-audit-item-head">
                    <label className="field-label" htmlFor="drawer-item-title">
                      Tiêu đề
                    </label>
                    {isYoutube && (
                      <Typography.Text
                        type={title.trim().length > youtubeMaxTitleLength ? 'danger' : 'secondary'}
                        className="tabular-nums"
                      >
                        {title.trim().length} / 100
                      </Typography.Text>
                    )}
                  </div>
                  <Input
                    id="drawer-item-title"
                    value={title}
                    disabled={effectiveBusy}
                    placeholder={
                      isYoutube
                        ? 'Tiêu đề YouTube Shorts (1–100 ký tự)'
                        : 'Tiêu đề bài viết (tuỳ chọn)'
                    }
                    onChange={(event) => updateDraft({ title: event.target.value })}
                  />
                </div>
                <div className="field-stack">
                  <div className="drawer-audit-item-head">
                    <label className="field-label" htmlFor="drawer-item-description">
                      Mô tả
                    </label>
                    {isYoutube && (
                      <Typography.Text
                        type={
                          description.trim().length > youtubeMaxDescriptionLength
                            ? 'danger'
                            : 'secondary'
                        }
                        className="tabular-nums"
                      >
                        {description.trim().length} / 5.000
                      </Typography.Text>
                    )}
                  </div>
                  <Input.TextArea
                    id="drawer-item-description"
                    rows={4}
                    value={description}
                    disabled={effectiveBusy}
                    onChange={(event) => updateDraft({ description: event.target.value })}
                  />
                </div>
                <div className="field-stack">
                  <div className="drawer-audit-item-head">
                    <label className="field-label" htmlFor="drawer-item-tags">
                      Tag
                    </label>
                    {isYoutube && (
                      <Typography.Text
                        type={youtubeTagLength > youtubeMaxTagsCharLength ? 'danger' : 'secondary'}
                        className="tabular-nums"
                      >
                        {youtubeTagLength} / 500
                      </Typography.Text>
                    )}
                  </div>
                  <Input
                    id="drawer-item-tags"
                    value={tagsText}
                    disabled={effectiveBusy}
                    placeholder="shorts, review, congnghe"
                    onChange={(event) => updateDraft({ tagsText: event.target.value })}
                  />
                </div>
                <div className="field-stack">
                  <label className="field-label" htmlFor="drawer-item-comment">
                    Bình luận đầu tiên
                  </label>
                  <Input.TextArea
                    id="drawer-item-comment"
                    rows={2}
                    value={comment}
                    disabled={effectiveBusy}
                    onChange={(event) => updateDraft({ comment: event.target.value })}
                  />
                </div>
                {!isYoutube && (
                  <div className="drawer-audit-item" aria-label="Xem trước caption Meta">
                    <div className="drawer-audit-item-head">
                      <Typography.Text type="secondary">Xem trước caption Meta</Typography.Text>
                      <Typography.Text
                        type={composedMeta.length > metaMaxCaptionLength ? 'danger' : 'secondary'}
                        className="tabular-nums"
                      >
                        {composedMeta.length} / 2.200
                      </Typography.Text>
                    </div>
                    <Typography.Text style={{ whiteSpace: 'pre-wrap' }}>
                      {composedMeta || 'Chưa có nội dung xem trước.'}
                    </Typography.Text>
                  </div>
                )}
                <div>
                  <Button
                    type="primary"
                    disabled={effectiveBusy}
                    onClick={() => void handleSaveContent()}
                  >
                    Lưu nội dung
                  </Button>
                </div>
              </section>

              <section className="drawer-section" aria-label="Điều chỉnh lịch đăng">
                <Typography.Text strong>Điều chỉnh lịch & Hủy bài</Typography.Text>
                <div className="field-stack">
                  <label className="field-label" htmlFor="drawer-move-time">
                    Dời giờ đăng (giờ Việt Nam UTC+07)
                  </label>
                  <div className="drawer-inline-row">
                    <Input
                      id="drawer-move-time"
                      type="datetime-local"
                      value={moveTime}
                      disabled={effectiveBusy}
                      onChange={(event) => updateDraft({ moveTime: event.target.value })}
                    />
                    <Button
                      disabled={effectiveBusy || !moveTime}
                      onClick={() => void handleMoveTime()}
                    >
                      Lưu giờ mới
                    </Button>
                  </div>
                </div>

                <Space wrap>
                  {item.locked && (
                    <Button
                      disabled={effectiveBusy}
                      onClick={() =>
                        void runAction(
                          () => onUnlockScheduled(item.id),
                          'Đã mở khóa về lịch tự động.'
                        )
                      }
                    >
                      Mở khóa về lịch tự động
                    </Button>
                  )}
                  <Popconfirm
                    title="Hủy mục đăng này?"
                    description="Lịch của kênh khác vẫn giữ nguyên."
                    okText="Hủy bài"
                    cancelText="Quay lại"
                    okButtonProps={{ danger: true }}
                    onConfirm={() => runAction(() => onCancelScheduled(item.id))}
                  >
                    <Button danger disabled={effectiveBusy}>
                      Hủy bài
                    </Button>
                  </Popconfirm>
                </Space>
              </section>
            </>
          ) : (
            <section className="drawer-section" aria-label="Nội dung đã lưu">
              <Typography.Text strong>Nội dung & Bình luận</Typography.Text>
              {item.title || item.description ? (
                <>
                  {item.title && (
                    <Typography.Text strong style={{ display: 'block' }}>
                      {item.title}
                    </Typography.Text>
                  )}
                  {item.description && (
                    <Typography.Paragraph style={{ marginBottom: 4, whiteSpace: 'pre-wrap' }}>
                      {item.description}
                    </Typography.Paragraph>
                  )}
                  {item.tags && item.tags.length > 0 && (
                    <Typography.Text type="secondary">Tag: {item.tags.join(', ')}</Typography.Text>
                  )}
                </>
              ) : (
                <Typography.Paragraph style={{ marginBottom: 4 }}>
                  {item.caption}
                </Typography.Paragraph>
              )}
              <Typography.Text type="secondary">
                Bình luận đầu tiên: {item.comment || 'Không có bình luận'}
              </Typography.Text>
            </section>
          )}

          {item.state === 'comment_failed' && (
            <section className="drawer-section" aria-label="Khôi phục bình luận">
              <Typography.Text strong>Khôi phục bình luận</Typography.Text>
              {!schedulerEnabled && (
                <Typography.Text type="secondary">
                  Tự động đăng đang tạm dừng — bình luận sẽ được gửi ngay khi bật lại.
                </Typography.Text>
              )}
              <div>
                <Button
                  type="primary"
                  disabled={effectiveBusy}
                  onClick={() =>
                    void runAction(
                      () => onRetryComment(item.id),
                      'Đã đưa bình luận vào hàng đợi thử lại.'
                    )
                  }
                >
                  Thử lại bình luận
                </Button>
              </div>
            </section>
          )}

          {item.state === 'review' && (
            <section className="drawer-section" aria-label="Xử lý bài cần kiểm tra">
              <Typography.Text strong>Khôi phục bài cần kiểm tra</Typography.Text>
              {item.remotePostId ? (
                <Alert
                  type="info"
                  showIcon
                  title={isYoutube ? 'Bài đã có ID trên YouTube' : 'Bài đã có ID trên Meta'}
                  description={
                    isYoutube
                      ? `Video đã được tải lên YouTube (${item.remotePostId}). Vui lòng kiểm tra trực tiếp trên YouTube Studio trước khi thao tác thêm; không thể tự xếp lại lịch để tránh đăng trùng.`
                      : `Reel đã được tạo trên Meta (${item.remotePostId}). Vui lòng kiểm tra trực tiếp trên Facebook/Instagram trước khi thao tác thêm; không thể tự xếp lại lịch để tránh đăng trùng.`
                  }
                />
              ) : (
                <>
                  {item.channelId.startsWith('instagram:') &&
                    instagramUploadContainer(item.error) && (
                      <div>
                        <Button
                          disabled={effectiveBusy}
                          onClick={() =>
                            void runAction(async () => {
                              const result = await onResumeInstagram(item.id)
                              if (typeof result === 'string' && result) {
                                setFeedback({ itemId: item.id, error: '', notice: result })
                              }
                            })
                          }
                        >
                          Kiểm tra phiên Instagram
                        </Button>
                      </div>
                    )}

                  <Alert
                    type="warning"
                    showIcon
                    title="Kiểm tra trước khi xếp lại lịch"
                    description={
                      isYoutube
                        ? 'Vui lòng kiểm tra trên YouTube Studio để chắc chắn video chưa xuất hiện trùng lặp trước khi xếp lại lịch.'
                        : 'Vui lòng kiểm tra trên Facebook/Instagram để chắc chắn Reel chưa xuất hiện trùng lặp trước khi xếp lại lịch.'
                    }
                  />
                  <div>
                    <Button
                      type="primary"
                      disabled={effectiveBusy}
                      onClick={() =>
                        void runAction(
                          () => onRequeueReview(item.id),
                          'Đã đưa bài trở lại lịch tự động.'
                        )
                      }
                    >
                      Xếp lại lịch
                    </Button>
                  </div>
                </>
              )}
            </section>
          )}

          <section className="drawer-section" aria-label="Nhật ký bài đăng">
            <Typography.Text strong>Nhật ký gần đây của bài này</Typography.Text>
            {itemAuditEvents.length === 0 ? (
              <Typography.Text type="secondary">Chưa có sự kiện riêng cho bài này.</Typography.Text>
            ) : (
              <div className="drawer-audit-list">
                {itemAuditEvents.slice(0, 20).map((event) => {
                  const meta = AUDIT_LEVEL_META[event.level]
                  return (
                    <div key={event.id} className="drawer-audit-item">
                      <div className="drawer-audit-item-head">
                        <Tag color={meta.color}>{meta.label}</Tag>
                        <Typography.Text type="secondary" className="tabular-nums">
                          {formatVietnamDateTime(event.createdAt, true)}
                        </Typography.Text>
                      </div>
                      <Typography.Text>{event.summary}</Typography.Text>
                      {event.detail && (
                        <Typography.Text type="secondary">{event.detail}</Typography.Text>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </Drawer>
  )
}
