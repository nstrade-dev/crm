// Days in the team's time zone (Settings → crm.timezone, Jakarta by default), so "today" is the same for everyone.
// The team also picks when its day ends (crm.day_end, midnight by default): with "22:00", 22:30 already counts as tomorrow.
import { sb, useQ } from './data'
import type { DayReport } from './types'

export const DEFAULT_TZ = 'Asia/Jakarta'

export function useTimezone(): string {
  const row = useQ<{ value: unknown } | null>(['settings', 'crm.timezone'], () => sb.from('settings').select('value').eq('key', 'crm.timezone').maybeSingle())
  return typeof row.data?.value === 'string' && row.data.value ? row.data.value : DEFAULT_TZ
}

export const DEFAULT_DAY_END = '00:00'

/** When the team's day ends, "HH:MM". */
export function useDayEnd(): string {
  const row = useQ<{ value: unknown } | null>(['settings', 'crm.day_end'], () => sb.from('settings').select('value').eq('key', 'crm.day_end').maybeSingle())
  return typeof row.data?.value === 'string' && /^\d{1,2}:\d{2}$/.test(row.data.value) ? row.data.value : DEFAULT_DAY_END
}

/**
 * Minutes a clock time is moved to find its day, the same rule as the database (crm_day_shift):
 * a day ending at 22:00 moves times 2 hours forward; one ending at 02:00 moves them 2 hours back.
 */
export function dayShift(end: string): number {
  const [h, m] = end.split(':').map(Number)
  const at = ((h * 60 + m) % 1440 + 1440) % 1440
  return at === 0 ? 0 : at >= 720 ? 1440 - at : -at
}

/** The team's time zone and day end together, for working out days. */
export function useDayClock() {
  const tz = useTimezone()
  const end = useDayEnd()
  return { tz, end, shift: dayShift(end) }
}

/** YYYY-MM-DD of a moment, in a time zone, with the team's day end (shift in minutes). */
export function dayOf(at: Date | string | number, tz: string, shift = 0): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(new Date(at).getTime() + shift * 60_000))
}

export const todayIn = (tz: string, shift = 0) => dayOf(Date.now(), tz, shift)

/** Minutes the time zone is ahead of UTC at that moment. */
function offsetMinutes(at: number, tz: string): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(new Date(at)).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT'
  const m = /GMT([+-])(\d\d):?(\d\d)?/.exec(name)
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0
}

/** The start and end (exclusive) of a day in that time zone, as ISO times for database filters. */
export function dayRange(day: string, tz: string, shift = 0): { from: string; to: string } {
  const [y, m, d] = day.split('-').map(Number)
  const local = Date.UTC(y, m - 1, d)
  const start = local - offsetMinutes(local, tz) * 60_000
  const nextLocal = Date.UTC(y, m - 1, d + 1)
  const end = nextLocal - offsetMinutes(nextLocal, tz) * 60_000
  const move = shift * 60_000
  return { from: new Date(start - move).toISOString(), to: new Date(end - move).toISOString() }
}

/** Moves a YYYY-MM-DD by whole days. */
export function addDays(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10)
}

export function weekdayIndex(day: string): number {
  const [y, m, d] = day.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

/** "Tue, 16 Dec 2026" style labels, without time-zone surprises. */
export function formatDay(day: string, options: Intl.DateTimeFormatOptions): string {
  const [y, m, d] = day.split('-').map(Number)
  return new Intl.DateTimeFormat([], { ...options, timeZone: 'UTC' }).format(new Date(Date.UTC(y, m - 1, d)))
}

/**
 * What day numbers are built from, besides messages: they reload on every screen as soon as one of these changes
 * (a mark, a tag, a ticket, the day end). New messages are picked up every minute, to keep busy days light.
 */
export const DAY_TABLES = 'settings+chat_marks+contact_tags+tickets'

/** Every chat of one day, refreshed every minute while open. */
export function useDayReport(day: string) {
  return useQ<DayReport>([`day_report+${DAY_TABLES}`, day], () => sb.rpc('day_report', { p_day: day }), { refetchInterval: 60_000, refetchOnWindowFocus: true })
}
