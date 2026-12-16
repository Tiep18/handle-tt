import type { ChannelPlatform, YouTubePrivacyStatus } from './importTypes'

export const metaMaxCaptionLength = 2200
export const youtubeMaxTitleLength = 100
export const youtubeMaxDescriptionLength = 5000
export const youtubeMaxTagsCharLength = 500

export interface ContentInput {
  title?: string
  description?: string
  tags?: string[] | string
}

export interface PlatformValidationInput {
  title: string
  description: string
  tags: string[] | string
  legacyFormat?: boolean
}

export interface PlatformValidationResult {
  error: string | null
  warning: string | null
}

/** Splits and normalizes raw tag strings or arrays into unique non-empty tag labels. */
export function parseTags(raw: string | string[]): string[] {
  const parts = Array.isArray(raw) ? raw : splitRawTags(raw)
  const seen = new Set<string>()
  const normalized: string[] = []
  for (const part of parts) {
    const cleaned = part.trim().replace(/^#+/, '').trim()
    if (!cleaned) continue
    const key = cleaned.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    normalized.push(cleaned)
  }
  return normalized
}

function splitRawTags(raw: string): string[] {
  const trimmed = raw.trim()
  if (!trimmed) return []
  if (/[,\r\n]/.test(trimmed)) {
    return trimmed
      .split(/[,\r\n]+/)
      .flatMap((segment) => (/\s+#/.test(segment.trim()) ? segment.trim().split(/\s+/) : [segment]))
  }
  if (/\s+#/.test(trimmed)) {
    return trimmed.split(/\s+/)
  }
  return [trimmed]
}

/** Formats a tag label as a social hashtag while keeping Unicode letters, digits, and underscores. */
export function toHashtag(tag: string): string {
  const cleaned = tag.normalize('NFC').replace(/[^\p{L}\p{N}\p{M}_]/gu, '')
  if (!cleaned || !/[\p{L}\p{N}]/u.test(cleaned)) return ''
  return `#${cleaned}`
}

/** Composes a Meta (Facebook/Instagram) caption from title, description, and hashtags. */
export function composeMetaCaption(input: ContentInput): string {
  const title = (input.title ?? '').trim()
  const description = (input.description ?? '').trim()
  let effectiveTitle = title
  if (effectiveTitle && description) {
    const titleBase = effectiveTitle.replace(/(?:\.{2,}|…)+$/g, '').trim()
    if (titleBase && description.toLocaleLowerCase().startsWith(titleBase.toLocaleLowerCase())) {
      const nextChar = description.slice(titleBase.length, titleBase.length + 1)
      if (!nextChar || titleBase !== effectiveTitle || /[\s.,!?;:\-–—\r\n]/.test(nextChar)) {
        effectiveTitle = ''
      }
    }
  }
  const seen = new Set<string>()
  const hashtags: string[] = []
  for (const tag of parseTags(input.tags ?? [])) {
    const hashtag = toHashtag(tag)
    if (!hashtag) continue
    const key = hashtag.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    hashtags.push(hashtag)
  }
  return [effectiveTitle, description, hashtags.join(' ')].filter(Boolean).join('\n\n')
}

/** Computes YouTube's total comma-joined tag length, quoting tags that contain whitespace. */
export function youtubeTagsCharLength(tags: string[]): number {
  const normalized = tags.map((tag) => tag.trim()).filter(Boolean)
  if (!normalized.length) return 0
  let total = normalized.length - 1
  for (const tag of normalized) {
    total += /\s/.test(tag) ? tag.length + 2 : tag.length
  }
  return total
}

/** Resolves YouTube metadata, deriving a legacy 3-column title from the first non-empty line. */
export function resolveYoutubeMetadata(input: {
  title: string
  description: string
  tags: string[] | string
  legacyFormat?: boolean
  privacyStatus?: YouTubePrivacyStatus
  madeForKids?: boolean
}): {
  title: string
  description: string
  tags: string[]
  privacyStatus: YouTubePrivacyStatus
  madeForKids: boolean
  derivedTitleFromLegacy: boolean
} {
  const rawTitle = input.title.trim()
  const description = input.description.trim()
  const tags = parseTags(input.tags)

  let title = rawTitle
  let derivedTitleFromLegacy = false
  if (!title && input.legacyFormat) {
    const firstLine =
      description
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line.length > 0) ?? ''
    if (firstLine) {
      title = firstLine.slice(0, youtubeMaxTitleLength).trim()
      derivedTitleFromLegacy = title.length > 0
    }
  }

  return {
    title,
    description,
    tags,
    privacyStatus: input.privacyStatus ?? 'public',
    madeForKids: input.madeForKids ?? false,
    derivedTitleFromLegacy
  }
}

/** Validates row content against a single target channel platform. */
export function validateContentForPlatform(
  input: PlatformValidationInput,
  platform: ChannelPlatform
): PlatformValidationResult {
  if (platform === 'youtube') {
    const resolved = resolveYoutubeMetadata(input)
    if (!resolved.title || resolved.title.length > youtubeMaxTitleLength) {
      return {
        error: `Tiêu đề YouTube Shorts cần từ 1 đến ${youtubeMaxTitleLength} ký tự.`,
        warning: null
      }
    }
    if (resolved.description.length > youtubeMaxDescriptionLength) {
      return {
        error: 'Mô tả YouTube Shorts tối đa 5.000 ký tự.',
        warning: null
      }
    }
    if (resolved.tags.some((tag) => /[<>]/.test(tag))) {
      return {
        error: 'Thẻ tag YouTube không được chứa ký tự < hoặc >.',
        warning: null
      }
    }
    if (youtubeTagsCharLength(resolved.tags) > youtubeMaxTagsCharLength) {
      return {
        error: `Tổng độ dài thẻ tag YouTube tối đa ${youtubeMaxTagsCharLength} ký tự.`,
        warning: null
      }
    }
    return {
      error: null,
      warning: resolved.derivedTitleFromLegacy
        ? 'File Excel 3 cột cũ không có cột title; YouTube sẽ lấy dòng đầu của caption làm tiêu đề (tối đa 100 ký tự).'
        : null
    }
  }

  const composed = composeMetaCaption(input)
  if (!composed || composed.length > metaMaxCaptionLength) {
    return {
      error: 'Caption sau khi ghép cho Facebook/Instagram cần có nội dung và tối đa 2.200 ký tự.',
      warning: null
    }
  }
  return { error: null, warning: null }
}

/** Validates row content against all selected channel platforms. */
export function validateContentForPlatforms(
  input: PlatformValidationInput,
  platforms: Iterable<ChannelPlatform>
): PlatformValidationResult {
  const errors: string[] = []
  const warnings: string[] = []
  const seenErrors = new Set<string>()
  const seenWarnings = new Set<string>()

  for (const platform of new Set(platforms)) {
    const result = validateContentForPlatform(input, platform)
    if (result.error && !seenErrors.has(result.error)) {
      seenErrors.add(result.error)
      errors.push(result.error)
    }
    if (result.warning && !seenWarnings.has(result.warning)) {
      seenWarnings.add(result.warning)
      warnings.push(result.warning)
    }
  }

  return {
    error: errors.length ? errors.join(' ') : null,
    warning: warnings.length ? warnings.join(' ') : null
  }
}
