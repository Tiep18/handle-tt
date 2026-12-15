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

export function formatIpcError(reason: unknown): string {
  return (reason instanceof Error ? reason.message : String(reason)).replace(
    /^Error invoking remote method .*?: Error:\s*/,
    ''
  )
}
