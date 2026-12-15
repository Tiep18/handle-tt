import { z } from 'zod'
import type { ChannelSchedule, PausedRange } from '../../shared/importTypes'

function isValidCalendarDate(value: string): boolean {
  const year = Number(value.slice(0, 4))
  const month = Number(value.slice(5, 7))
  const day = Number(value.slice(8, 10))
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  )
}

export const dateStringSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày phải có dạng YYYY-MM-DD.')
  .refine(isValidCalendarDate, 'Ngày không tồn tại trong lịch.')

export const pausedRangeSchema = z
  .object({
    startDate: dateStringSchema,
    endDate: dateStringSchema
  })
  .refine((range) => range.startDate <= range.endDate, {
    message: 'Ngày bắt đầu phải trước hoặc bằng ngày kết thúc.'
  })

export const channelScheduleSchema = z.object({
  weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  times: z
    .array(z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/))
    .min(1)
    .max(24),
  paused: z.boolean(),
  excludedDates: z.array(dateStringSchema).optional().default([]),
  pausedRanges: z.array(pausedRangeSchema).optional().default([])
})

export type NormalizedChannelSchedule = ChannelSchedule & {
  excludedDates: string[]
  pausedRanges: PausedRange[]
}

export const defaultSchedule: NormalizedChannelSchedule = {
  weekdays: [0, 1, 2, 3, 4, 5, 6],
  times: ['09:00', '12:00', '19:00'],
  paused: false,
  excludedDates: [],
  pausedRanges: []
}

/** Parses, deduplicates, and sorts a channel schedule including holiday and pause-range rules. */
export function normalizeChannelSchedule(input: unknown): NormalizedChannelSchedule {
  const parsed = channelScheduleSchema.parse(input)
  const weekdays = [...new Set(parsed.weekdays)].sort((a, b) => a - b)
  const times = [...new Set(parsed.times)].sort()
  const excludedDates = [...new Set(parsed.excludedDates)].sort()
  const seenRanges = new Set<string>()
  const pausedRanges: PausedRange[] = []
  for (const range of parsed.pausedRanges) {
    const key = `${range.startDate}:${range.endDate}`
    if (seenRanges.has(key)) continue
    seenRanges.add(key)
    pausedRanges.push({ startDate: range.startDate, endDate: range.endDate })
  }
  pausedRanges.sort(
    (a, b) => a.startDate.localeCompare(b.startDate) || a.endDate.localeCompare(b.endDate)
  )
  return {
    weekdays,
    times,
    paused: parsed.paused,
    excludedDates,
    pausedRanges
  }
}

const minuteMs = 60_000
const dayMs = 1440 * minuteMs
const offsetMs = 420 * minuteMs
const maxSlotSearchDays = 730

/** Finds the next unoccupied future slot in Vietnam time (UTC+07) within 730 days. */
export function nextSlot(
  afterMs: number,
  occupied: Set<string>,
  schedule: ChannelSchedule
): string {
  const localDay = Math.floor((afterMs + offsetMs) / dayMs) * dayMs
  const minutes = schedule.times
    .map((time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3)))
    .sort((a, b) => a - b)
  const excludedDates = new Set(schedule.excludedDates ?? [])
  const pausedRanges = schedule.pausedRanges ?? []

  for (let offset = 0; offset <= maxSlotSearchDays; offset++) {
    const day = localDay + offset * dayMs
    const date = new Date(day)
    if (!schedule.weekdays.includes(date.getUTCDay())) continue
    const localDate = date.toISOString().slice(0, 10)
    if (excludedDates.has(localDate)) continue
    if (pausedRanges.some((range) => range.startDate <= localDate && localDate <= range.endDate)) {
      continue
    }
    for (const minute of minutes) {
      const slot = day + minute * minuteMs - offsetMs
      if (slot <= afterMs) continue
      const timestamp = new Date(slot).toISOString()
      if (!occupied.has(timestamp)) return timestamp
    }
  }

  throw new Error(
    'Không tìm được khung giờ trống trong 730 ngày tới. Kiểm tra ngày chạy, ngày nghỉ hoặc khoảng tạm dừng.'
  )
}
