import type { Channel, ChannelPlatform, ImportRow } from './importTypes'

const urlPattern = /(?:https?:\/\/|www\.)\S+/i

/** Returns true when at least one non-error row sends a URL comment to an Instagram channel. */
export function hasInstagramLinkWarning(
  rows: Array<Pick<ImportRow, 'rowNumber' | 'comment' | 'error'>>,
  selectedChannelsForRow: (rowNumber: number) => string[],
  channelById: ReadonlyMap<string, Pick<Channel, 'id' | 'platform'>>
): boolean {
  return rows.some((row) => {
    if (row.error || !urlPattern.test(row.comment)) return false
    return selectedChannelsForRow(row.rowNumber).some(
      (channelId) => channelById.get(channelId)?.platform === 'instagram'
    )
  })
}

/** Returns true when at least one non-error row includes a URL in description or comment for a YouTube channel. */
export function hasYoutubeLinkWarning(
  rows: Array<Pick<ImportRow, 'rowNumber' | 'description' | 'comment' | 'error'>>,
  selectedChannelsForRow: (rowNumber: number) => string[],
  channelById: ReadonlyMap<string, Pick<Channel, 'id' | 'platform'>>
): boolean {
  return rows.some((row) => {
    if (row.error) return false
    if (!urlPattern.test(row.comment) && !urlPattern.test(row.description ?? '')) return false
    return selectedChannelsForRow(row.rowNumber).some(
      (channelId) => channelById.get(channelId)?.platform === 'youtube'
    )
  })
}

const platformOrder: ChannelPlatform[] = ['facebook', 'instagram', 'youtube']

/** Flags non-error rows that select 2 or more channels on the same platform. */
export function findSamePlatformMultiChannelRows(
  rows: Array<Pick<ImportRow, 'rowNumber' | 'error'>>,
  selectedChannelsForRow: (rowNumber: number) => string[],
  channelById: ReadonlyMap<string, Pick<Channel, 'id' | 'name' | 'platform'>>
): Array<{ rowNumber: number; platform: ChannelPlatform; count: number }> {
  const flagged: Array<{ rowNumber: number; platform: ChannelPlatform; count: number }> = []
  for (const row of rows) {
    if (row.error) continue
    const counts = new Map<ChannelPlatform, number>()
    for (const channelId of new Set(selectedChannelsForRow(row.rowNumber))) {
      const platform = channelById.get(channelId)?.platform
      if (platform) counts.set(platform, (counts.get(platform) ?? 0) + 1)
    }
    for (const platform of platformOrder) {
      const count = counts.get(platform) ?? 0
      if (count >= 2) {
        flagged.push({ rowNumber: row.rowNumber, platform, count })
      }
    }
  }
  return flagged
}
