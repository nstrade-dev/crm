// Days in the team's time zone (Settings → crm.timezone, Jakarta by default), so "today" is the same for everyone.
import { sb, useQ } from './data'
import type { DayReport } from './types'

export const DEFAULT_TZ = 'Asia/Jakarta'

export function useTimezone(): string {
  const row = useQ<{ value: unknown } | null>(['settings', 'crm.timezone'], () => sb.from('settings').select('value').eq('key', 'crm.timezone').maybeSingle())
  return typeof row.data?.value === 'string' && row.data.value ? row.data.value : DEFAULT_TZ
}

/** YYYY-MM-DD of a moment, in a time zone. */
export function dayOf(at: Date | string | number, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at))
}

export const todayIn = (tz: string) => dayOf(Date.now(), tz)

/** Minutes the time zone is ahead of UTC at that moment. */
function offsetMinutes(at: number, tz: string): number {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(new Date(at)).find((p) => p.type === 'timeZoneName')?.value ?? 'GMT'
  const m = /GMT([+-])(\d\d):?(\d\d)?/.exec(name)
  return m ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] ?? 0)) : 0
}

/** The start and end (exclusive) of a day in that time zone, as ISO times for database filters. */
export function dayRange(day: string, tz: string): { from: string; to: string } {
  const [y, m, d] = day.split('-').map(Number)
  const local = Date.UTC(y, m - 1, d)
  const start = local - offsetMinutes(local, tz) * 60_000
  const nextLocal = Date.UTC(y, m - 1, d + 1)
  const end = nextLocal - offsetMinutes(nextLocal, tz) * 60_000
  return { from: new Date(start).toISOString(), to: new Date(end).toISOString() }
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

/** Every chat of one day, refreshed every minute while open. */
export function useDayReport(day: string) {
  return useQ<DayReport>(['day_report', day], () => sb.rpc('day_report', { p_day: day }), { refetchInterval: 60_000, refetchOnWindowFocus: true })
}
