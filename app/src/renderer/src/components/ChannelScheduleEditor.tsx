import { useEffect, useState } from 'react'
import { Alert, Button, Checkbox, Input, Space, Typography } from 'antd'
import type { ChannelSchedule } from '../../../shared/importTypes'

const days = ['CN', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7']

export function ChannelScheduleEditor({
  id,
  onSaved
}: {
  id: string
  onSaved: () => Promise<void>
}): React.JSX.Element {
  const [settings, setSettings] = useState<ChannelSchedule | null>(null)
  const [times, setTimes] = useState('')
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    void window.api
      .channelSchedule(id)
      .then((profile) => {
        if (active) {
          setSettings(profile)
          setTimes(profile.times.join(', '))
        }
      })
      .catch((reason: unknown) => {
        if (active) setError(String(reason))
      })
    return () => {
      active = false
    }
  }, [id])

  async function save(profile: ChannelSchedule): Promise<void> {
    setSaving(true)
    setError('')
    setNote('')
    try {
      const saved = await window.api.setChannelSchedule(id, profile)
      setSettings(saved)
      setTimes(saved.times.join(', '))
      setNote('Đã lưu lịch kênh.')
      await onSaved()
    } catch (reason) {
      setError(String(reason).replace(/^Error: Error invoking remote method .*?: Error: /, ''))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className="channel-schedule" aria-label="Cài đặt lịch kênh">
      {error && <Alert type="error" title={error} showIcon />}
      {settings && (
        <>
          <Space wrap>
            <Typography.Text strong>Ngày chạy</Typography.Text>
            <Checkbox.Group
              aria-label="Ngày chạy"
              options={[1, 2, 3, 4, 5, 6, 0].map((value) => ({ value, label: days[value] }))}
              value={settings.weekdays}
              disabled={saving}
              onChange={(weekdays) => setSettings({ ...settings, weekdays })}
            />
          </Space>
          <Space wrap>
            <Input
              aria-label="Khung giờ đăng"
              value={times}
              disabled={saving}
              onChange={(event) => setTimes(event.target.value)}
              placeholder="09:00, 12:00, 19:00"
            />
            <Checkbox
              checked={settings.paused}
              disabled={saving}
              onChange={(event) => setSettings({ ...settings, paused: event.target.checked })}
            >
              Tạm dừng kênh
            </Checkbox>
            <Button
              type="primary"
              loading={saving}
              disabled={!settings.weekdays.length}
              onClick={() => {
                const entries = times
                  .split(',')
                  .map((time) => time.trim())
                  .filter(Boolean)
                if (
                  !entries.length ||
                  entries.length > 24 ||
                  entries.some((time) => !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))
                ) {
                  setError('Nhập từ 1 đến 24 giờ theo dạng HH:mm, cách nhau bằng dấu phẩy.')
                  setNote('')
                  return
                }
                void save({ ...settings, times: entries })
              }}
            >
              Lưu lịch kênh
            </Button>
            {note && (
              <Typography.Text type="success" role="status">
                {note}
              </Typography.Text>
            )}
          </Space>
          <Typography.Text type="secondary">
            Giờ Việt Nam · Giờ dời tay được giữ khi đổi lịch kênh.
          </Typography.Text>
        </>
      )}
    </section>
  )
}
