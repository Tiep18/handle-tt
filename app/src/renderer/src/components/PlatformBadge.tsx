import { FacebookFilled, InstagramOutlined } from '@ant-design/icons'

export interface PlatformBadgeProps {
  platform: 'facebook' | 'instagram'
  label?: string
}

export function PlatformBadge({ platform, label }: PlatformBadgeProps): React.JSX.Element {
  const text = label ?? (platform === 'facebook' ? 'Facebook' : 'Instagram')
  return (
    <span className={`platform-badge platform-badge--${platform}`}>
      {platform === 'facebook' ? (
        <FacebookFilled aria-hidden="true" />
      ) : (
        <InstagramOutlined aria-hidden="true" />
      )}
      <span>{text}</span>
    </span>
  )
}
