import { describe, expect, it } from 'vitest'
import type { Channel } from '../../../src/shared/importTypes'
import {
  findDuplicateChannelRows,
  findSamePlatformMultiChannelRows,
  hasInstagramLinkWarning,
  hasYoutubeLinkWarning
} from '../../../src/shared/importWarnings'

function makeChannels(): Map<string, Channel> {
  return new Map<string, Channel>([
    [
      'facebook:1',
      {
        id: 'facebook:1',
        name: 'FB Page 1',
        platform: 'facebook',
        connectionId: 'meta:u1',
        enabled: true,
        linkedPageId: null,
        lastImportDir: null
      }
    ],
    [
      'facebook:2',
      {
        id: 'facebook:2',
        name: 'FB Page 2',
        platform: 'facebook',
        connectionId: 'meta:u2',
        enabled: true,
        linkedPageId: null,
        lastImportDir: null
      }
    ],
    [
      'instagram:1',
      {
        id: 'instagram:1',
        name: 'IG Account 1',
        platform: 'instagram',
        connectionId: 'meta:u1',
        enabled: true,
        linkedPageId: '1',
        lastImportDir: null
      }
    ],
    [
      'instagram:2',
      {
        id: 'instagram:2',
        name: 'IG Account 2',
        platform: 'instagram',
        connectionId: 'meta:u2',
        enabled: true,
        linkedPageId: '2',
        lastImportDir: null
      }
    ],
    [
      'youtube:1',
      {
        id: 'youtube:1',
        name: 'YT Channel 1',
        platform: 'youtube',
        connectionId: 'youtube:u1',
        enabled: true,
        linkedPageId: null,
        lastImportDir: null
      }
    ],
    [
      'youtube:2',
      {
        id: 'youtube:2',
        name: 'YT Channel 2',
        platform: 'youtube',
        connectionId: 'youtube:u2',
        enabled: true,
        linkedPageId: null,
        lastImportDir: null
      }
    ]
  ])
}

describe('importWarnings', () => {
  it('detects Instagram link warnings only on valid rows with Instagram channels and URL comments', () => {
    const channels = makeChannels()

    expect(
      hasInstagramLinkWarning(
        [{ rowNumber: 2, comment: 'Mua ngay tại https://shop.example/item', error: null }],
        () => ['instagram:1'],
        channels
      )
    ).toBe(true)

    expect(
      hasInstagramLinkWarning(
        [{ rowNumber: 2, comment: 'Xem thêm ở www.example.com/reel', error: null }],
        () => ['facebook:1', 'instagram:1'],
        channels
      )
    ).toBe(true)

    // Facebook-only does not trigger IG link warning
    expect(
      hasInstagramLinkWarning(
        [{ rowNumber: 2, comment: 'https://shop.example/item', error: null }],
        () => ['facebook:1'],
        channels
      )
    ).toBe(false)

    // Empty or plain-text comment without URL does not trigger warning
    expect(
      hasInstagramLinkWarning(
        [
          { rowNumber: 2, comment: '', error: null },
          { rowNumber: 3, comment: 'Nhắn tin để nhận giá ưu đãi', error: null }
        ],
        () => ['instagram:1'],
        channels
      )
    ).toBe(false)

    // Error rows are ignored
    expect(
      hasInstagramLinkWarning(
        [{ rowNumber: 2, comment: 'https://shop.example/item', error: 'Missing file' }],
        () => ['instagram:1'],
        channels
      )
    ).toBe(false)
  })

  it('flags non-error rows selecting >= 2 channels on the same platform while allowing 1 FB + 1 IG', () => {
    const channels = makeChannels()
    const selectionByRow = new Map<number, string[]>([
      [2, ['facebook:1', 'instagram:1']],
      [3, ['facebook:1']],
      [4, ['facebook:1', 'facebook:2']],
      [5, ['instagram:1', 'instagram:2']],
      [6, ['facebook:1', 'facebook:2', 'instagram:1', 'instagram:2']],
      [7, ['facebook:1', 'facebook:2']]
    ])

    const rows = [
      { rowNumber: 2, error: null },
      { rowNumber: 3, error: null },
      { rowNumber: 4, error: null },
      { rowNumber: 5, error: null },
      { rowNumber: 6, error: null },
      { rowNumber: 7, error: 'Invalid MP4' }
    ]

    expect(
      findSamePlatformMultiChannelRows(rows, (row) => selectionByRow.get(row) ?? [], channels)
    ).toEqual([
      { rowNumber: 4, platform: 'facebook', count: 2 },
      { rowNumber: 5, platform: 'instagram', count: 2 },
      { rowNumber: 6, platform: 'facebook', count: 2 },
      { rowNumber: 6, platform: 'instagram', count: 2 }
    ])
  })

  it('detects YouTube link warnings in comment or description only on non-error rows with YouTube channels', () => {
    const channels = makeChannels()

    expect(
      hasYoutubeLinkWarning(
        [
          {
            rowNumber: 2,
            description: 'Mô tả không có link',
            comment: 'Mua ngay tại https://shop.example/item',
            error: null
          }
        ],
        () => ['youtube:1'],
        channels
      )
    ).toBe(true)

    expect(
      hasYoutubeLinkWarning(
        [
          {
            rowNumber: 2,
            description: 'Xem tại www.example.com/shorts',
            comment: '',
            error: null
          }
        ],
        () => ['facebook:1', 'youtube:1'],
        channels
      )
    ).toBe(true)

    expect(
      hasYoutubeLinkWarning(
        [
          {
            rowNumber: 2,
            description: 'https://shop.example/item',
            comment: 'https://shop.example/comment',
            error: null
          }
        ],
        () => ['facebook:1', 'instagram:1'],
        channels
      )
    ).toBe(false)

    expect(
      hasYoutubeLinkWarning(
        [
          {
            rowNumber: 2,
            description: 'https://shop.example/item',
            comment: '',
            error: 'Missing video'
          }
        ],
        () => ['youtube:1'],
        channels
      )
    ).toBe(false)
  })

  it('flags non-error rows selecting >= 2 YouTube channels while allowing 1 FB + 1 IG + 1 YT', () => {
    const channels = makeChannels()
    const selectionByRow = new Map<number, string[]>([
      [2, ['facebook:1', 'instagram:1', 'youtube:1']],
      [3, ['youtube:1', 'youtube:2']],
      [4, ['youtube:1', 'youtube:2']]
    ])

    const rows = [
      { rowNumber: 2, error: null },
      { rowNumber: 3, error: null },
      { rowNumber: 4, error: 'Invalid MP4' }
    ]

    expect(
      findSamePlatformMultiChannelRows(rows, (row) => selectionByRow.get(row) ?? [], channels)
    ).toEqual([{ rowNumber: 3, platform: 'youtube', count: 2 }])
  })

  it('flags non-error rows whose selected channels overlap existingByChannel and skips error or non-overlapping rows', () => {
    const channels = makeChannels()
    const rows = [
      {
        rowNumber: 2,
        filename: 'clip-01.mp4',
        error: null,
        existingByChannel: {
          'facebook:1': 'completed' as const,
          'instagram:1': 'scheduled' as const
        }
      },
      {
        rowNumber: 3,
        filename: 'clip-02.mp4',
        error: null,
        existingByChannel: { 'facebook:1': 'review' as const }
      },
      {
        rowNumber: 4,
        filename: 'clip-03.mp4',
        error: 'Missing file',
        existingByChannel: { 'facebook:1': 'completed' as const }
      },
      {
        rowNumber: 5,
        filename: 'clip-04.mp4',
        error: null
      }
    ]
    const selectionByRow = new Map<number, string[]>([
      [2, ['facebook:1', 'facebook:1', 'youtube:1']],
      [3, ['instagram:1']],
      [4, ['facebook:1']],
      [5, ['facebook:1']]
    ])

    expect(
      findDuplicateChannelRows(rows, (row) => selectionByRow.get(row) ?? [], channels)
    ).toEqual([
      {
        rowNumber: 2,
        filename: 'clip-01.mp4',
        conflicts: [
          {
            channelId: 'facebook:1',
            channelName: 'FB Page 1',
            state: 'completed'
          }
        ]
      }
    ])
  })
})
