import { Notification } from 'electron'
import type { SchedulerEvent } from './scheduler/scheduler'

export function createDesktopNotifier(
  enabled: () => boolean,
  showWindow: () => void
): (event: SchedulerEvent) => void {
  const pending = new Set<Notification>()
  return (event) => {
    if (!enabled() || !Notification.isSupported()) return
    const body = {
      rescheduled: () =>
        event.kind === 'rescheduled' ? `Đã chuyển ${event.count} bài lỡ giờ sang lịch mới.` : '',
      reconnect: () => {
        if (event.kind !== 'reconnect') return ''
        const provider = event.channelId.startsWith('youtube:') ? 'YouTube' : 'Meta'
        return event.connectionName
          ? `Tài khoản "${event.connectionName}" cần kết nối lại ${provider}. Mở app để kiểm tra.`
          : `Một kênh cần cập nhật kết nối ${provider}. Mở app để kiểm tra.`
      },
      publication_failed: () => 'Một bài đăng cần kiểm tra. Mở hàng đợi để xem chi tiết.',
      comment_failed: () => 'Bình luận chưa gửi được. Mở hàng đợi để thử lại.',
      missing_video: () => 'Video của một bài không còn ở đường dẫn đã lưu.',
      paused: () => 'Tự động đăng đã tạm dừng.'
    }[event.kind]()

    try {
      const toast = new Notification({ title: 'Lịch đăng video', body, silent: true })
      pending.add(toast)
      const release = (): void => {
        pending.delete(toast)
      }
      const timer = setTimeout(release, 300_000)
      timer.unref()
      const cleanup = (): void => {
        clearTimeout(timer)
        release()
      }
      toast.once('click', () => {
        cleanup()
        showWindow()
      })
      toast.once('close', cleanup)
      toast.once('failed', cleanup)
      toast.show()
    } catch {
      console.error('Desktop notification could not be displayed')
    }
  }
}
