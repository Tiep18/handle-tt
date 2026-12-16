import {
  Alert,
  Button,
  Checkbox,
  Drawer,
  Input,
  Select,
  Space,
  Switch,
  Tag,
  Typography
} from 'antd'
import { useState } from 'react'
import type {
  Channel,
  ChannelSchedule,
  PausedRange,
  YouTubePrivacyStatus
} from '../../../shared/importTypes'
import { formatIpcError } from '../styles/theme'
import { PlatformBadge } from './PlatformBadge'

export interface ChannelScheduleDrawerProps {
  open: boolean
  channel: Channel | null
  schedule?: ChannelSchedule
  enabledChannels: Channel[]
  busy?: boolean
  onClose: () => void
  onSaveSchedule: (channelId: string, settings: ChannelSchedule) => Promise<void>
  onSaveYoutubeOptions?: (
    channelId: string,
    options: { privacyStatus: YouTubePrivacyStatus; madeForKids: boolean }
  ) => Promise<void>
  onApplyBulk: (input: {
    settings: ChannelSchedule
    channelIds: string[]
    includePaused?: boolean
  }) => Promise<void>
}

const WEEKDAY_LABELS = ['CN', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7']
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

const DEFAULT_CHANNEL_SCHEDULE: ChannelSchedule = {
  weekdays: [0, 1, 2, 3, 4, 5, 6],
  times: ['09:00', '12:00', '19:00'],
  paused: false,
  excludedDates: [],
  pausedRanges: []
}

function isValidCalendarDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false
  const year = Number(value.slice(0, 4))
  const month = Number(value.slice(5, 7))
  const day = Number(value.slice(8, 10))
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  )
}

function parseTimesInput(value: string): string[] | null {
  const entries = value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
  if (
    !entries.length ||
    entries.length > 24 ||
    entries.some((entry) => !TIME_PATTERN.test(entry))
  ) {
    return null
  }
  return [...new Set(entries)].sort()
}

/** Slide-over drawer for editing per-channel schedule rules, holiday exclusions, pause ranges, and bulk apply. */
export function ChannelScheduleDrawer({
  open,
  channel,
  schedule = DEFAULT_CHANNEL_SCHEDULE,
  enabledChannels,
  busy = false,
  onClose,
  onSaveSchedule,
  onSaveYoutubeOptions,
  onApplyBulk
}: ChannelScheduleDrawerProps): React.JSX.Element {
  const defaultYoutubePrivacy: YouTubePrivacyStatus = channel?.youtubePrivacy ?? 'public'
  const defaultYoutubeMadeForKids = Boolean(channel?.youtubeMadeForKids)
  const scheduleKey = `${open ? '1' : '0'}\0${channel?.id ?? ''}\0${schedule.weekdays.join(',')}\0${schedule.times.join(',')}\0${schedule.paused}\0${(schedule.excludedDates ?? []).join(',')}\0${JSON.stringify(schedule.pausedRanges ?? [])}`
  const bulkScopeKey = `${open ? '1' : '0'}\0${channel?.id ?? ''}`
  const ytKey = `${open ? '1' : '0'}\0${channel?.id ?? ''}\0${defaultYoutubePrivacy}\0${defaultYoutubeMadeForKids}`

  const [draft, setDraft] = useState<{
    key: string
    weekdays: number[]
    timesText: string
    paused: boolean
    excludedDates: string[]
    pausedRanges: PausedRange[]
  } | null>(null)
  const [bulkDraft, setBulkDraft] = useState<{
    key: string
    channelIds: string[]
    includePaused: boolean
  } | null>(null)
  const [ytDraft, setYtDraft] = useState<{
    key: string
    privacyStatus: YouTubePrivacyStatus
    madeForKids: boolean
  } | null>(null)

  const [newExcludedDate, setNewExcludedDate] = useState('')
  const [newRangeStart, setNewRangeStart] = useState('')
  const [newRangeEnd, setNewRangeEnd] = useState('')
  const [feedback, setFeedback] = useState<{ key: string; error: string; notice: string } | null>(
    null
  )
  const [submitting, setSubmitting] = useState(false)

  const activeDraft = open && channel && draft?.key === scheduleKey ? draft : null
  const weekdays = activeDraft?.weekdays ?? schedule.weekdays
  const timesText = activeDraft?.timesText ?? schedule.times.join(', ')
  const paused = activeDraft?.paused ?? schedule.paused
  const excludedDates = activeDraft?.excludedDates ?? schedule.excludedDates ?? []
  const pausedRanges = activeDraft?.pausedRanges ?? schedule.pausedRanges ?? []

  const activeBulk = open && channel && bulkDraft?.key === bulkScopeKey ? bulkDraft : null
  const bulkChannelIds = activeBulk?.channelIds ?? []
  const includePaused = activeBulk?.includePaused ?? false
  const activeYtDraft = open && channel && ytDraft?.key === ytKey ? ytDraft : null
  const youtubePrivacy = activeYtDraft?.privacyStatus ?? defaultYoutubePrivacy
  const youtubeMadeForKids = activeYtDraft?.madeForKids ?? defaultYoutubeMadeForKids
  const activeFeedback = open && channel && feedback?.key === bulkScopeKey ? feedback : null
  const effectiveBusy = busy || submitting

  function handleClose(): void {
    if (effectiveBusy) return
    setDraft(null)
    setBulkDraft(null)
    setYtDraft(null)
    setFeedback(null)
    setNewExcludedDate('')
    setNewRangeStart('')
    setNewRangeEnd('')
    onClose()
  }

  function updateDraft(
    patch: Partial<{
      weekdays: number[]
      timesText: string
      paused: boolean
      excludedDates: string[]
      pausedRanges: PausedRange[]
    }>
  ): void {
    setDraft({
      key: scheduleKey,
      weekdays: patch.weekdays ?? weekdays,
      timesText: patch.timesText ?? timesText,
      paused: patch.paused ?? paused,
      excludedDates: patch.excludedDates ?? excludedDates,
      pausedRanges: patch.pausedRanges ?? pausedRanges
    })
  }

  function updateBulkDraft(patch: Partial<{ channelIds: string[]; includePaused: boolean }>): void {
    setBulkDraft({
      key: bulkScopeKey,
      channelIds: patch.channelIds ?? bulkChannelIds,
      includePaused: patch.includePaused ?? includePaused
    })
  }

  function updateYtDraft(
    patch: Partial<{ privacyStatus: YouTubePrivacyStatus; madeForKids: boolean }>
  ): void {
    setYtDraft({
      key: ytKey,
      privacyStatus: patch.privacyStatus ?? youtubePrivacy,
      madeForKids: patch.madeForKids ?? youtubeMadeForKids
    })
  }

  function buildValidatedSettings(): ChannelSchedule | null {
    if (!weekdays.length) {
      setFeedback({ key: bulkScopeKey, error: 'Chọn ít nhất một ngày chạy.', notice: '' })
      return null
    }
    const parsedTimes = parseTimesInput(timesText)
    if (!parsedTimes) {
      setFeedback({
        key: bulkScopeKey,
        error: 'Nhập từ 1 đến 24 khung giờ dạng HH:mm, cách nhau bằng dấu phẩy.',
        notice: ''
      })
      return null
    }
    return {
      weekdays: [...new Set(weekdays)].sort((a, b) => a - b),
      times: parsedTimes,
      paused,
      excludedDates: [...new Set(excludedDates)].sort(),
      pausedRanges: [...pausedRanges].sort(
        (a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate)
      )
    }
  }

  function handleAddExcludedDate(): void {
    const trimmed = newExcludedDate.trim()
    if (!isValidCalendarDate(trimmed)) {
      setFeedback({ key: bulkScopeKey, error: 'Ngày nghỉ phải hợp lệ (YYYY-MM-DD).', notice: '' })
      return
    }
    setFeedback(null)
    if (!excludedDates.includes(trimmed)) {
      updateDraft({ excludedDates: [...excludedDates, trimmed].sort() })
    }
    setNewExcludedDate('')
  }

  function handleAddPausedRange(): void {
    const startDate = newRangeStart.trim()
    const endDate = newRangeEnd.trim()
    if (!isValidCalendarDate(startDate) || !isValidCalendarDate(endDate)) {
      setFeedback({
        key: bulkScopeKey,
        error: 'Khoảng tạm dừng phải có ngày bắt đầu và kết thúc hợp lệ.',
        notice: ''
      })
      return
    }
    if (startDate > endDate) {
      setFeedback({
        key: bulkScopeKey,
        error: 'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.',
        notice: ''
      })
      return
    }
    setFeedback(null)
    const exists = pausedRanges.some(
      (range) => range.startDate === startDate && range.endDate === endDate
    )
    if (!exists) {
      updateDraft({ pausedRanges: [...pausedRanges, { startDate, endDate }] })
    }
    setNewRangeStart('')
    setNewRangeEnd('')
  }

  async function runSave(action: () => Promise<void>, successMessage: string): Promise<void> {
    setSubmitting(true)
    setFeedback({ key: bulkScopeKey, error: '', notice: '' })
    try {
      await action()
      setFeedback({ key: bulkScopeKey, error: '', notice: successMessage })
    } catch (reason) {
      setFeedback({ key: bulkScopeKey, error: formatIpcError(reason), notice: '' })
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSaveSingle(): Promise<void> {
    if (!channel) return
    const settings = buildValidatedSettings()
    if (!settings) return
    await runSave(() => onSaveSchedule(channel.id, settings), 'Đã lưu lịch kênh.')
  }

  async function handleSaveYoutubeOptions(): Promise<void> {
    if (!channel || channel.platform !== 'youtube' || !onSaveYoutubeOptions) return
    await runSave(
      () =>
        onSaveYoutubeOptions(channel.id, {
          privacyStatus: youtubePrivacy,
          madeForKids: youtubeMadeForKids
        }),
      'Đã lưu cài đặt đăng YouTube.'
    )
  }

  async function handleApplyBulk(): Promise<void> {
    if (!bulkChannelIds.length) return
    const settings = buildValidatedSettings()
    if (!settings) return
    await runSave(
      () => onApplyBulk({ settings, channelIds: bulkChannelIds, includePaused }),
      `Đã áp dụng lịch cho ${bulkChannelIds.length} kênh.`
    )
  }

  const otherEnabledChannels = enabledChannels.filter((item) => item.id !== channel?.id)

  return (
    <Drawer
      title={
        channel ? (
          <div className="channel-cell">
            <span>Lịch & Ngày nghỉ ·</span>
            <PlatformBadge platform={channel.platform} />
            <span>{channel.name}</span>
          </div>
        ) : (
          'Lịch & Ngày nghỉ'
        )
      }
      placement="right"
      size={540}
      open={open && channel !== null}
      destroyOnHidden
      mask={{ closable: !effectiveBusy }}
      onClose={handleClose}
    >
      {channel && (
        <div className="drawer-stack">
          {activeFeedback?.error && <Alert type="error" showIcon title={activeFeedback.error} />}
          {activeFeedback?.notice && (
            <Alert type="success" showIcon title={activeFeedback.notice} />
          )}

          <section className="drawer-section" aria-label="Cấu hình lịch kênh">
            <div className="field-stack">
              <Typography.Text strong>Ngày chạy trong tuần</Typography.Text>
              <Checkbox.Group
                aria-label="Ngày chạy"
                options={[1, 2, 3, 4, 5, 6, 0].map((value) => ({
                  value,
                  label: WEEKDAY_LABELS[value]
                }))}
                value={weekdays}
                disabled={effectiveBusy}
                onChange={(values) => updateDraft({ weekdays: values as number[] })}
              />
            </div>

            <div className="field-stack">
              <label className="field-label" htmlFor="schedule-drawer-times">
                Khung giờ đăng (giờ Việt Nam UTC+07, cách nhau bằng dấu phẩy)
              </label>
              <Input
                id="schedule-drawer-times"
                aria-label="Khung giờ đăng"
                value={timesText}
                disabled={effectiveBusy}
                placeholder="09:00, 12:00, 19:00"
                onChange={(event) => updateDraft({ timesText: event.target.value })}
              />
            </div>

            <Checkbox
              checked={paused}
              disabled={effectiveBusy}
              onChange={(event) => updateDraft({ paused: event.target.checked })}
            >
              Tạm dừng kênh
            </Checkbox>

            <Typography.Text type="secondary">
              Các bài đã dời giờ thủ công (Đặt tay) vẫn giữ nguyên giờ khi đổi lịch kênh.
            </Typography.Text>
          </section>

          <section className="drawer-section" aria-label="Ngày nghỉ lễ">
            <Typography.Text strong>Ngày nghỉ (bỏ qua không đăng)</Typography.Text>
            <div className="drawer-inline-row">
              <Input
                type="date"
                aria-label="Ngày nghỉ mới"
                value={newExcludedDate}
                disabled={effectiveBusy}
                onChange={(event) => setNewExcludedDate(event.target.value)}
              />
              <Button disabled={effectiveBusy || !newExcludedDate} onClick={handleAddExcludedDate}>
                Thêm ngày nghỉ
              </Button>
            </div>
            {excludedDates.length > 0 ? (
              <div className="schedule-chip-list">
                {excludedDates.map((date) => (
                  <Tag
                    key={date}
                    closable={!effectiveBusy}
                    className="tabular-nums"
                    onClose={() =>
                      updateDraft({ excludedDates: excludedDates.filter((item) => item !== date) })
                    }
                  >
                    {date}
                  </Tag>
                ))}
              </div>
            ) : (
              <Typography.Text type="secondary">Chưa cấu hình ngày nghỉ.</Typography.Text>
            )}
          </section>

          <section className="drawer-section" aria-label="Khoảng ngày tạm dừng">
            <Typography.Text strong>Khoảng ngày tạm dừng</Typography.Text>
            <div className="schedule-range-inputs">
              <div className="field-stack">
                <label className="field-label" htmlFor="schedule-range-start">
                  Từ ngày
                </label>
                <Input
                  id="schedule-range-start"
                  type="date"
                  value={newRangeStart}
                  disabled={effectiveBusy}
                  onChange={(event) => setNewRangeStart(event.target.value)}
                />
              </div>
              <div className="field-stack">
                <label className="field-label" htmlFor="schedule-range-end">
                  Đến ngày
                </label>
                <Input
                  id="schedule-range-end"
                  type="date"
                  value={newRangeEnd}
                  disabled={effectiveBusy}
                  onChange={(event) => setNewRangeEnd(event.target.value)}
                />
              </div>
              <Button
                disabled={effectiveBusy || !newRangeStart || !newRangeEnd}
                onClick={handleAddPausedRange}
              >
                Thêm khoảng
              </Button>
            </div>
            {pausedRanges.length > 0 ? (
              <div className="schedule-range-list">
                {pausedRanges.map((range) => {
                  const rangeKey = `${range.startDate}:${range.endDate}`
                  return (
                    <div key={rangeKey} className="schedule-range-row">
                      <span className="tabular-nums">
                        {range.startDate} → {range.endDate}
                      </span>
                      <Button
                        size="small"
                        type="text"
                        danger
                        disabled={effectiveBusy}
                        aria-label={`Xóa khoảng ${range.startDate} đến ${range.endDate}`}
                        onClick={() =>
                          updateDraft({
                            pausedRanges: pausedRanges.filter(
                              (item) =>
                                item.startDate !== range.startDate || item.endDate !== range.endDate
                            )
                          })
                        }
                      >
                        Xóa
                      </Button>
                    </div>
                  )
                })}
              </div>
            ) : (
              <Typography.Text type="secondary">Chưa có khoảng tạm dừng nào.</Typography.Text>
            )}
          </section>

          <Space wrap>
            <Button
              type="primary"
              disabled={effectiveBusy || !weekdays.length}
              onClick={() => void handleSaveSingle()}
            >
              Lưu lịch kênh
            </Button>
          </Space>

          {channel.platform === 'youtube' && (
            <section className="drawer-section" aria-label="Cài đặt đăng YouTube">
              <Typography.Text strong>Cài đặt đăng YouTube</Typography.Text>

              <div className="field-stack">
                <label className="field-label" htmlFor="youtube-privacy-select">
                  Quyền riêng tư mặc định
                </label>
                <Select<YouTubePrivacyStatus>
                  id="youtube-privacy-select"
                  aria-label="Quyền riêng tư mặc định"
                  value={youtubePrivacy}
                  disabled={effectiveBusy}
                  options={[
                    { value: 'public', label: 'Công khai' },
                    { value: 'unlisted', label: 'Không công khai' },
                    { value: 'private', label: 'Riêng tư' }
                  ]}
                  onChange={(value) => updateYtDraft({ privacyStatus: value })}
                />
              </div>

              <div className="settings-toggle-row">
                <Typography.Text strong>Nội dung dành cho trẻ em</Typography.Text>
                <Switch
                  aria-label="Nội dung dành cho trẻ em"
                  checked={youtubeMadeForKids}
                  disabled={effectiveBusy}
                  onChange={(checked) => updateYtDraft({ madeForKids: checked })}
                />
              </div>

              <div>
                <Button
                  type="primary"
                  disabled={effectiveBusy || !onSaveYoutubeOptions}
                  onClick={() => void handleSaveYoutubeOptions()}
                >
                  Lưu cài đặt YouTube
                </Button>
              </div>
            </section>
          )}

          <section className="drawer-section" aria-label="Áp dụng lịch hàng loạt">
            <Typography.Text strong>Áp dụng lịch này cho nhiều kênh khác...</Typography.Text>
            <Select
              mode="multiple"
              allowClear
              aria-label="Chọn kênh áp dụng hàng loạt"
              placeholder="Chọn các kênh khác muốn áp dụng lịch này"
              disabled={effectiveBusy || otherEnabledChannels.length === 0}
              value={bulkChannelIds}
              options={otherEnabledChannels.map((item) => ({
                value: item.id,
                label: `${
                  item.platform === 'facebook'
                    ? 'Facebook'
                    : item.platform === 'instagram'
                      ? 'Instagram'
                      : 'YouTube'
                } · ${item.name}`
              }))}
              onChange={(values) => updateBulkDraft({ channelIds: values })}
            />
            <Checkbox
              checked={includePaused}
              disabled={effectiveBusy}
              onChange={(event) => updateBulkDraft({ includePaused: event.target.checked })}
            >
              Áp dụng cả trạng thái tạm dừng kênh
            </Checkbox>
            <div>
              <Button
                disabled={effectiveBusy || !weekdays.length || bulkChannelIds.length === 0}
                onClick={() => void handleApplyBulk()}
              >
                Áp dụng hàng loạt
              </Button>
            </div>
          </section>
        </div>
      )}
    </Drawer>
  )
}
