import type { ThemeConfig } from 'antd'
import type { QueueItem } from '../../../shared/importTypes'

export type AppRoute = 'overview' | 'queue' | 'import' | 'audit' | 'settings'

export const handleTtTheme: ThemeConfig = {
  token: {
    colorPrimary: '#1f5c52',
    colorBgLayout: '#f5f7f6',
    colorBgContainer: '#ffffff',
    colorBorderSecondary: '#e3e8e6',
    colorBorder: '#d7dfdc',
    colorText: '#16211e',
    colorTextSecondary: '#556560',
    colorSuccess: '#266b51',
    colorWarning: '#9a6518',
    colorError: '#b43b3b',
    borderRadius: 8,
    fontFamily: '"Segoe UI Variable", "Segoe UI", sans-serif'
  },
  components: {
    Layout: {
      headerHeight: 48,
      headerPadding: '0 16px',
      headerBg: '#ffffff',
      siderBg: '#ffffff',
      bodyBg: '#f5f7f6'
    },
    Card: {
      paddingLG: 18
    },
    Table: {
      cellPaddingBlockSM: 8,
      cellPaddingInlineSM: 10
    }
  }
}

export const queueIssueStates: ReadonlySet<QueueItem['state']> = new Set([
  'review',
  'comment_failed',
  'comment_review'
])

export const queueWaitingStates: ReadonlySet<QueueItem['state']> = new Set([
  'scheduled',
  'retry_wait',
  'publishing',
  'comment_pending',
  'commenting'
])

export const QUEUE_STATE_META: Record<QueueItem['state'], { label: string; color: string }> = {
  scheduled: { label: 'Chờ đến giờ', color: 'default' },
  publishing: { label: 'Đang đăng Reel', color: 'processing' },
  retry_wait: { label: 'Chờ thử lại', color: 'warning' },
  comment_pending: { label: 'Chờ bình luận', color: 'processing' },
  commenting: { label: 'Đang bình luận', color: 'processing' },
  completed: { label: 'Hoàn tất', color: 'success' },
  comment_failed: { label: 'Lỗi bình luận', color: 'error' },
  review: { label: 'Cần kiểm tra Reel', color: 'warning' },
  comment_review: { label: 'Cần kiểm tra bình luận', color: 'warning' },
  cancelled: { label: 'Đã hủy', color: 'default' }
}

export const GRAPH_VERSION_PATTERN = /^v\d+\.\d+$/

const vietnamDateFormatter = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  timeZone: 'Asia/Ho_Chi_Minh'
})

const vietnamDateTimeFormatter = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Ho_Chi_Minh'
})

const vietnamDateTimeSecondsFormatter = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short',
  timeStyle: 'medium',
  timeZone: 'Asia/Ho_Chi_Minh'
})

export function formatVietnamDate(iso: string): string {
  const date = new Date(iso)
  return Number.isFinite(date.getTime()) ? vietnamDateFormatter.format(date) : '—'
}

export function formatVietnamDateTime(iso: string, includeSeconds = false): string {
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return '—'
  return includeSeconds
    ? vietnamDateTimeSecondsFormatter.format(date)
    : vietnamDateTimeFormatter.format(date)
}

export function formatVietnamInputTime(iso: string): string {
  const ms = Date.parse(iso)
  if (!Number.isFinite(ms)) return ''
  return new Date(ms + 7 * 3_600_000).toISOString().slice(0, 16)
}

export function formatIpcError(reason: unknown): string {
  return (reason instanceof Error ? reason.message : String(reason)).replace(
    /^Error invoking remote method .*?: Error:\s*/,
    ''
  )
}
