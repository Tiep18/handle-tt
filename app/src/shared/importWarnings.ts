import type { Channel, ImportRow } from './importTypes'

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

/** Flags non-error rows that select 2 or more channels on the same platform. */
export function findSamePlatformMultiChannelRows(
  rows: Array<Pick<ImportRow, 'rowNumber' | 'error'>>,
  selectedChannelsForRow: (rowNumber: number) => string[],
  channelById: ReadonlyMap<string, Pick<Channel, 'id' | 'name' | 'platform'>>
): Array<{ rowNumber: number; platform: 'facebook' | 'instagram'; count: number }> {
  const flagged: Array<{ rowNumber: number; platform: 'facebook' | 'instagram'; count: number }> =
    []
  for (const row of rows) {
    if (row.error) continue
    let facebookCount = 0
    let instagramCount = 0
    for (const channelId of new Set(selectedChannelsForRow(row.rowNumber))) {
      const platform = channelById.get(channelId)?.platform
      if (platform === 'facebook') facebookCount++
      else if (platform === 'instagram') instagramCount++
    }
    if (facebookCount >= 2) {
      flagged.push({ rowNumber: row.rowNumber, platform: 'facebook', count: facebookCount })
    }
    if (instagramCount >= 2) {
      flagged.push({ rowNumber: row.rowNumber, platform: 'instagram', count: instagramCount })
    }
  }
  return flagged
}
