import { z } from 'zod'
import type { ChannelSchedule } from '../../shared/importTypes'

export const channelScheduleSchema = z.object({
  weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  times: z
    .array(z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/))
    .min(1)
    .max(24),
  paused: z.boolean()
})

export const defaultSchedule: ChannelSchedule = {
  weekdays: [0, 1, 2, 3, 4, 5, 6],
  times: ['09:00', '12:00', '19:00'],
  paused: false
}

const minuteMs = 60_000
const dayMs = 1440 * minuteMs
const offsetMs = 420 * minuteMs

export function nextSlot(
  afterMs: number,
  occupied: Set<string>,
  schedule: ChannelSchedule
): string {
  const localDay = Math.floor((afterMs + offsetMs) / dayMs) * dayMs
  const minutes = schedule.times
    .map((time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3)))
    .sort((a, b) => a - b)
  for (let day = localDay; ; day += dayMs) {
    if (!schedule.weekdays.includes(new Date(day).getUTCDay())) continue
    for (const minute of minutes) {
      const slot = day + minute * minuteMs - offsetMs
      if (slot <= afterMs) continue
      const timestamp = new Date(slot).toISOString()
      if (!occupied.has(timestamp)) return timestamp
    }
  }
}
