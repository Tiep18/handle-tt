import { describe, expect, it } from 'vitest'
import {
  composeMetaCaption,
  parseTags,
  resolveYoutubeMetadata,
  toHashtag,
  validateContentForPlatform,
  validateContentForPlatforms,
  youtubeTagsCharLength
} from '../../../src/shared/contentFormat'

describe('contentFormat', () => {
  it('normalizes comma-separated and space-separated hashtags cleanly', () => {
    expect(parseTags('review, #gia dung,  review , #Shorts')).toEqual([
      'review',
      'gia dung',
      'Shorts'
    ])
    expect(parseTags('#banhang #giadung #banhang')).toEqual(['banhang', 'giadung'])
    expect(parseTags([' #tag1 ', 'tag1', '', '#tag2'])).toEqual(['tag1', 'tag2'])
  })

  it('converts tags to hashtags preserving Vietnamese Unicode letters, digits, and underscores', () => {
    expect(toHashtag('Gia dụng thông minh!')).toBe('#Giadụngthôngminh')
    expect(toHashtag('Top 10 sản phẩm 2026')).toBe('#Top10sảnphẩm2026')
    expect(toHashtag('hang_noi_dia')).toBe('#hang_noi_dia')
    expect(toHashtag('___')).toBe('')
    expect(toHashtag('!!!')).toBe('')
  })

  it('composes Meta caption from title, description, and hashtags', () => {
    expect(
      composeMetaCaption({
        title: 'Tiêu đề',
        description: 'Mô tả chi tiết',
        tags: ['gia dụng', 'review']
      })
    ).toBe('Tiêu đề\n\nMô tả chi tiết\n\n#giadụng #review')

    expect(
      composeMetaCaption({
        title: '',
        description: 'Chỉ có mô tả',
        tags: []
      })
    ).toBe('Chỉ có mô tả')

    expect(
      composeMetaCaption({
        title: 'Peony là hoa vừa dễ vừa khó.',
        description: 'Peony là hoa vừa dễ vừa khó. Dễ vì không cần tạo cánh cầu kì.',
        tags: ['hoacuom']
      })
    ).toBe('Peony là hoa vừa dễ vừa khó. Dễ vì không cần tạo cánh cầu kì.\n\n#hoacuom')

    expect(
      composeMetaCaption({
        title: 'Mấy bồ lên tiktok sắm đồ nghề…',
        description: 'Mấy bồ lên tiktok sắm đồ nghề để vào việc chưaaaa',
        tags: ['beaded']
      })
    ).toBe('Mấy bồ lên tiktok sắm đồ nghề để vào việc chưaaaa\n\n#beaded')

    expect(
      composeMetaCaption({
        title: 'Cat',
        description: 'Catalog mẫu mới',
        tags: []
      })
    ).toBe('Cat\n\nCatalog mẫu mới')
  })

  it('computes YouTube quoted comma-joined tag length and enforces YouTube limits', () => {
    expect(youtubeTagsCharLength(['abc', 'hello world'])).toBe(17)
    expect(youtubeTagsCharLength([])).toBe(0)

    const exact500Tag = 'a'.repeat(500)
    expect(youtubeTagsCharLength([exact500Tag])).toBe(500)
    expect(
      validateContentForPlatform(
        { title: 'Video ngắn', description: 'Mô tả', tags: [exact500Tag], legacyFormat: false },
        'youtube'
      )
    ).toEqual({ error: null, warning: null })

    const over500Tag = 'a'.repeat(501)
    expect(
      validateContentForPlatform(
        { title: 'Video ngắn', description: 'Mô tả', tags: [over500Tag], legacyFormat: false },
        'youtube'
      ).error
    ).toBeTruthy()

    expect(
      validateContentForPlatform(
        { title: 'Video ngắn', description: 'Mô tả', tags: ['bad<tag>'], legacyFormat: false },
        'youtube'
      ).error
    ).toBeTruthy()

    expect(
      validateContentForPlatform(
        { title: 'a'.repeat(101), description: 'Mô tả', tags: [], legacyFormat: false },
        'youtube'
      ).error
    ).toBeTruthy()

    expect(
      validateContentForPlatform(
        { title: 'Hợp lệ', description: 'a'.repeat(5001), tags: [], legacyFormat: false },
        'youtube'
      ).error
    ).toBeTruthy()
  })

  it('derives YouTube title from legacy 3-column description with warning while failing 5-column empty title', () => {
    const resolvedLegacy = resolveYoutubeMetadata({
      title: '',
      description: '  \nDòng đầu tiên làm tiêu đề\nDòng hai',
      tags: ['tag1'],
      legacyFormat: true
    })
    expect(resolvedLegacy).toMatchObject({
      title: 'Dòng đầu tiên làm tiêu đề',
      description: 'Dòng đầu tiên làm tiêu đề\nDòng hai',
      tags: ['tag1'],
      derivedTitleFromLegacy: true
    })

    const legacyValidation = validateContentForPlatform(
      {
        title: '',
        description: '  \nDòng đầu tiên làm tiêu đề\nDòng hai',
        tags: ['tag1'],
        legacyFormat: true
      },
      'youtube'
    )
    expect(legacyValidation.error).toBeNull()
    expect(legacyValidation.warning).toBeTruthy()

    const resolvedModern = resolveYoutubeMetadata({
      title: '',
      description: 'Dòng đầu tiên làm mô tả',
      tags: ['tag1'],
      legacyFormat: false
    })
    expect(resolvedModern.derivedTitleFromLegacy).toBe(false)
    expect(resolvedModern.title).toBe('')

    expect(
      validateContentForPlatform(
        {
          title: '',
          description: 'Dòng đầu tiên làm mô tả',
          tags: ['tag1'],
          legacyFormat: false
        },
        'youtube'
      ).error
    ).toBeTruthy()
  })

  it('validates across multiple selected platforms including Meta 2,200 char limit and YouTube rules', () => {
    expect(
      validateContentForPlatforms(
        {
          title: 'Tiêu đề ngắn',
          description: 'a'.repeat(2190),
          tags: [],
          legacyFormat: false
        },
        ['facebook', 'youtube']
      ).error
    ).toBeTruthy()

    expect(
      validateContentForPlatforms(
        {
          title: 'Tiêu đề hợp lệ',
          description: 'Mô tả hợp lệ',
          tags: ['tag1', 'tag2'],
          legacyFormat: false
        },
        ['facebook', 'youtube']
      )
    ).toEqual({ error: null, warning: null })
  })
})
