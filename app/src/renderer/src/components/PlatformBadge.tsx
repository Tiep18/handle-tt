import { FacebookFilled, InstagramOutlined, YoutubeFilled } from '@ant-design/icons'
import type { ChannelPlatform } from '../../../shared/importTypes'

export interface PlatformBadgeProps {
  platform: ChannelPlatform
  label?: string
  title?: string
}

const defaultLabels: Record<ChannelPlatform, string> = {
  facebook: 'Facebook',
  instagram: 'Instagram',
  youtube: 'YouTube'
}

export function PlatformBadge({ platform, label, title }: PlatformBadgeProps): React.JSX.Element {
  const text = label ?? defaultLabels[platform]
  return (
    <span className={`platform-badge platform-badge--${platform}`} title={title ?? text}>
      {platform === 'facebook' ? (
        <FacebookFilled aria-hidden="true" />
      ) : platform === 'instagram' ? (
        <InstagramOutlined aria-hidden="true" />
      ) : (
        <YoutubeFilled aria-hidden="true" />
      )}
      <span>{text}</span>
    </span>
  )
}
