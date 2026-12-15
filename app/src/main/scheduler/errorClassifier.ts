import { MetaApiError } from '../meta/graphClient'

export type ClassifiedErrorKind =
  'auth_expired' | 'missing_media' | 'ambiguous_publish' | 'transient' | 'permanent'

export interface ClassifiedError {
  kind: ClassifiedErrorKind
  retryAfterSec?: number
  publicMessage: string
}

const RETRY_BACKOFF_MS = [60_000, 300_000, 900_000] as const
const TRANSIENT_GRAPH_CODES = new Set([4, 17, 32, 613])
const AUTH_EXPIRED_PATTERN = /\(#190\)|\bOAuth.*token.*expired\b/i
const TRANSPORT_ERROR_PATTERN =
  /fetch failed|network|timeout|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN/i

function toPublicMessage(error: unknown): string {
  if (error instanceof Error) {
    const raw = error.message || error.name || 'Meta không thể hoàn thành thao tác.'
    return raw.slice(0, 600)
  }
  return 'Meta không thể hoàn thành thao tác.'
}

export function classifyPublishError(
  error: unknown,
  stage: 'publish' | 'comment'
): ClassifiedError {
  const publicMessage = toPublicMessage(error)

  if (
    (error instanceof MetaApiError && (error.graphCode === 190 || error.statusCode === 401)) ||
    (error instanceof Error && AUTH_EXPIRED_PATTERN.test(error.message))
  ) {
    return { kind: 'auth_expired', publicMessage }
  }

  if (error instanceof Error && error.message.startsWith('Không tìm thấy file video')) {
    return { kind: 'missing_media', publicMessage }
  }

  if (stage === 'publish' && error instanceof MetaApiError && error.ambiguousPublish === true) {
    return { kind: 'ambiguous_publish', publicMessage }
  }

  if (error instanceof MetaApiError) {
    if (
      error.statusCode === 429 ||
      (error.statusCode !== undefined && error.statusCode >= 500) ||
      error.isTransient ||
      TRANSIENT_GRAPH_CODES.has(error.graphCode ?? -1)
    ) {
      return {
        kind: 'transient',
        ...(error.retryAfterSec !== undefined ? { retryAfterSec: error.retryAfterSec } : {}),
        publicMessage
      }
    }
    return { kind: 'permanent', publicMessage }
  }

  if (
    error instanceof Error &&
    (error.name === 'AbortError' ||
      error.name === 'TimeoutError' ||
      error.name === 'TypeError' ||
      TRANSPORT_ERROR_PATTERN.test(error.message))
  ) {
    return { kind: 'transient', publicMessage }
  }

  return { kind: 'permanent', publicMessage }
}

export function retryDelayMs(nextAttempt: number, retryAfterSec?: number): number {
  const normalizedAttempt = Number.isFinite(nextAttempt)
    ? Math.floor(nextAttempt)
    : RETRY_BACKOFF_MS.length
  const index = Math.min(Math.max(0, normalizedAttempt - 1), RETRY_BACKOFF_MS.length - 1)
  const baseMs = RETRY_BACKOFF_MS[index]
  const retryAfterMs =
    typeof retryAfterSec === 'number' && Number.isFinite(retryAfterSec) && retryAfterSec > 0
      ? retryAfterSec * 1000
      : 0
  return Math.max(baseMs, retryAfterMs)
}
