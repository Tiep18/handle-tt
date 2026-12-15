import {
  AuditOutlined,
  CalendarOutlined,
  DashboardOutlined,
  FileExcelOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  SettingOutlined,
  WarningOutlined
} from '@ant-design/icons'
import { Badge, Button, Layout, Menu } from 'antd'
import { useState } from 'react'
import type { MenuProps } from 'antd'
import type { SchedulerSettings } from '../../../shared/importTypes'
import type { AppRoute } from '../styles/theme'

export interface AppShellProps {
  activePage: AppRoute
  onNavigate: (page: AppRoute) => void
  scheduler: SchedulerSettings | null
  issueCount: number
  busy?: boolean
  onToggleScheduler: (enabled: boolean) => void
  onQuickImport: () => void
  onOpenIssues?: () => void
  children: React.ReactNode
}

export function AppShell({
  activePage,
  onNavigate,
  scheduler,
  issueCount,
  busy = false,
  onToggleScheduler,
  onQuickImport,
  onOpenIssues,
  children
}: AppShellProps): React.JSX.Element {
  const [collapsed, setCollapsed] = useState(false)

  const canEnableScheduler = Boolean(
    scheduler && (scheduler.enabled || scheduler.connectedChannels)
  )
  const schedulerLabel = !scheduler
    ? 'Tự động đăng: Đang tải'
    : scheduler.enabled
      ? 'Tự động đăng: Đang chạy'
      : 'Tự động đăng: Tạm dừng'

  const menuItems: MenuProps['items'] = [
    {
      key: 'overview',
      icon: <DashboardOutlined />,
      label: 'Tổng quan'
    },
    {
      key: 'queue',
      icon: <CalendarOutlined />,
      label: (
        <span className="app-nav-item-label">
          <span>Hàng đợi & Lịch</span>
          {!collapsed && issueCount > 0 && (
            <Badge count={issueCount} size="small" className="tabular-nums" />
          )}
        </span>
      )
    },
    {
      key: 'import',
      icon: <FileExcelOutlined />,
      label: 'Nhập Excel'
    },
    {
      key: 'audit',
      icon: <AuditOutlined />,
      label: 'Nhật ký'
    },
    { type: 'divider' },
    {
      key: 'settings',
      icon: <SettingOutlined />,
      label: 'Tài khoản & Cài đặt'
    }
  ]

  return (
    <Layout className="app-shell">
      <Layout.Header className="app-topbar">
        <div className="app-topbar-left">
          <Button
            type="text"
            size="small"
            icon={
              collapsed ? (
                <MenuUnfoldOutlined aria-hidden="true" />
              ) : (
                <MenuFoldOutlined aria-hidden="true" />
              )
            }
            aria-label={collapsed ? 'Mở rộng thanh điều hướng' : 'Thu gọn thanh điều hướng'}
            onClick={() => setCollapsed((current) => !current)}
          />
          <span className="app-brand">
            <span className="app-brand-mark" aria-hidden="true">
              HT
            </span>
            <span>Handle TT</span>
          </span>
        </div>

        <div className="app-topbar-right">
          <div className="app-scheduler-status" role="status">
            <span
              className={`app-status-dot ${
                scheduler?.enabled ? 'app-status-dot--active' : 'app-status-dot--paused'
              }`}
              aria-hidden="true"
            />
            <span>{schedulerLabel}</span>
            <Button
              size="small"
              type="default"
              disabled={busy || !canEnableScheduler}
              onClick={() => scheduler && onToggleScheduler(!scheduler.enabled)}
            >
              {scheduler?.enabled ? 'Tạm dừng' : 'Bật tự động đăng'}
            </Button>
          </div>

          {issueCount > 0 && (
            <Button
              size="small"
              className="app-issue-pill tabular-nums"
              icon={<WarningOutlined aria-hidden="true" />}
              onClick={() => (onOpenIssues ? onOpenIssues() : onNavigate('queue'))}
            >
              {issueCount} cần xử lý
            </Button>
          )}

          <Button type="primary" size="small" disabled={busy} onClick={onQuickImport}>
            + Nhập Excel
          </Button>
        </div>
      </Layout.Header>

      <Layout className="app-shell-body">
        <Layout.Sider
          className="app-sider"
          width={216}
          collapsedWidth={64}
          collapsible
          collapsed={collapsed}
          trigger={null}
        >
          <nav aria-label="Điều hướng chính">
            <Menu
              mode="inline"
              selectedKeys={[activePage]}
              items={menuItems}
              onClick={({ key }) => onNavigate(key as AppRoute)}
            />
          </nav>
        </Layout.Sider>

        <Layout.Content className="app-main">{children}</Layout.Content>
      </Layout>
    </Layout>
  )
}
