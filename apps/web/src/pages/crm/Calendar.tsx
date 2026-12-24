// The Calendar: a month of chats at a glance. Each day shows the numbers picked in Customize; hover it for more, click it to read that day's chats.
// On a phone, tapping a day shows its numbers under the month, with a button to its chats.
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { sb, useQ } from '@/lib/data'
import { addDays, DAY_TABLES, formatDay, todayIn, useDayClock, weekdayIndex } from '@/lib/days'
import { usePhone } from '@/lib/screen'
import type { CalendarDay } from '@/lib/types'
import { cx } from '@/lib/util'
import { Button, Card, Page, Spinner } from '@/ui'
import { DayEndSetting } from './parts/dayEnd'
import { CardRows, CardSettings, CellFace, PhoneCellFace, useCardItems, useCellLook, type Item } from './parts/dayCard'

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/** The 6 weeks shown for a month, Monday first. */
function gridFor(month: string): string[] {
  const first = `${month}-01`
  const start = addDays(first, -((weekdayIndex(first) + 6) % 7))
  return Array.from({ length: 42 }, (_, i) => addDays(start, i))
}

function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + n, 1))
  return d.toISOString().slice(0, 7)
}

export default function Calendar() {
  const { tz, shift } = useDayClock()
  const today = todayIn(tz, shift)
  const navigate = useNavigate()
  const phone = usePhone()
  const [picked, setPicked] = useState<string | null>(null)
  const [tapped, setTapped] = useState<string | null>(null)
  const setMonth = (m: string) => { setPicked(m); setTapped(null) }
  const month = picked ?? today.slice(0, 7)
  const { shown } = useCardItems()
  const { main, small } = useCellLook()
  const days = useMemo(() => gridFor(month), [month])

  const stats = useQ<CalendarDay[]>([`calendar_stats+${DAY_TABLES}`, days[0], days[41]], () => sb.rpc('calendar_stats', { p_from: days[0], p_to: days[41] }), {
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    placeholderData: (prev) => prev,
  })
  const byDay = new Map((stats.data ?? []).map((d) => [d.day, d]))
  // Busier days are shaded darker, by the big number picked for the card (chats when none is picked).
  const shade = (d: CalendarDay) => (main ? main.value(d) : d.chats)
  const busiest = Math.max(1, ...(stats.data ?? []).map(shade))
  // The preview in Customize uses a real day: the latest one with chats.
  const sample = [...(stats.data ?? [])].filter((d) => d.day <= today && d.chats > 0).sort((a, b) => b.day.localeCompare(a.day))[0]

  return (
    <Page
      title="Calendar"
      tabs={
        <div className="flex items-center gap-1 max-lg:-ml-2 max-lg:w-full lg:ml-2">
          <Button variant="ghost" size="sm" icon={ChevronLeft} aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))} />
          <span className="w-36 text-center text-[15px] max-lg:text-[16px] font-medium tracking-[-0.02em]">{formatDay(`${month}-01`, { month: 'long', year: 'numeric' })}</span>
          <Button variant="ghost" size="sm" icon={ChevronRight} aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))} />
          {month !== today.slice(0, 7) && <Button variant="ghost" size="sm" onClick={() => setMonth(today.slice(0, 7))} className="max-lg:ml-auto">Today</Button>}
        </div>
      }
      actions={
        <div className="flex items-center gap-2">
          <DayEndSetting />
          <CardSettings sample={sample} />
        </div>
      }
    >
      {!stats.data ? <Spinner /> : phone ? (
        <PhoneMonth
          // Leave out a last week that belongs entirely to the next month.
          days={days.slice(35).some((d) => d.startsWith(month)) ? days : days.slice(0, 35)}
          month={month}
          today={today}
          dim={stats.isPlaceholderData}
          picked={tapped ?? (month === today.slice(0, 7) ? today : null)}
          onPick={setTapped}
          stats={byDay}
          heat={(d) => shade(d) / busiest}
          items={shown}
          main={main}
          small={small}
          onOpen={(day) => navigate(`/calendar/${day}`)}
        />
      ) : (
        <div className={cx('transition-opacity', stats.isPlaceholderData && 'opacity-60')}>
          <div className="grid grid-cols-7 gap-2 pb-2">
            {WEEKDAYS.map((w) => <div key={w} className="px-3 text-[12px] text-faint">{w}</div>)}
          </div>
          <div className="grid grid-cols-7 gap-2">
            {days.map((day, i) => (
              <DayCell
                key={day}
                day={day}
                stats={byDay.get(day)}
                inMonth={day.startsWith(month)}
                today={day === today}
                future={day > today}
                heat={byDay.has(day) ? shade(byDay.get(day)!) / busiest : 0}
                items={shown}
                main={main}
                small={small}
                side={i % 7 >= 4 ? 'right' : 'left'}
                above={i >= 28}
                onOpen={() => navigate(`/calendar/${day}`)}
              />
            ))}
          </div>
        </div>
      )}
    </Page>
  )
}

const tint = (heat: number) => `color-mix(in oklab, var(--color-ink) ${(2 + heat * 7).toFixed(1)}%, transparent)`
const hasActivity = (s?: CalendarDay) => Boolean(s && (s.chats || s.tickets || s.closed))

/** The month on a phone: small cells to tap, and the tapped day's numbers underneath (what hovering shows on a computer). */
function PhoneMonth({ days, month, today, dim, picked, onPick, stats, heat, items, main, small, onOpen }: {
  days: string[]; month: string; today: string; dim: boolean; picked: string | null; onPick: (day: string) => void
  stats: Map<string, CalendarDay>; heat: (d: CalendarDay) => number; items: Item[]; main: Item | null; small: Item[]; onOpen: (day: string) => void
}) {
  const s = picked ? stats.get(picked) : undefined
  return (
    <div className={cx('transition-opacity', dim && 'opacity-60')}>
      <div className="grid grid-cols-7 gap-1 pb-1.5">
        {WEEKDAYS.map((w) => <div key={w} className="text-center text-[11.5px] text-faint">{w}</div>)}
      </div>
      <div className="grid grid-cols-7 gap-1">
        {days.map((day) => {
          const own = stats.get(day)
          return (
            <button
              key={day}
              aria-pressed={day === picked}
              aria-label={formatDay(day, { weekday: 'long', day: 'numeric', month: 'long' })}
              disabled={day > today}
              onClick={() => onPick(day)}
              style={{ backgroundColor: own && hasActivity(own) ? tint(heat(own)) : undefined }}
              className={cx(
                'flex h-[62px] min-w-0 flex-col items-center justify-center gap-0.5 rounded-xl border',
                day === picked ? 'border-fg/60' : day.startsWith(month) ? 'border-line' : 'border-transparent',
                !day.startsWith(month) && 'opacity-35',
              )}
            >
              <PhoneCellFace day={day} stats={own} today={day === today} main={main} small={small} />
            </button>
          )
        })}
      </div>
      {picked && (
        <Card className="mt-3 px-4 py-3.5">
          <div className="flex items-center gap-2">
            <h2 className="mr-auto text-[15px] font-medium">{formatDay(picked, { weekday: 'long', day: 'numeric', month: 'long' })}</h2>
            <Button size="sm" variant="primary" onClick={() => onOpen(picked)}>Open chats</Button>
          </div>
          {s && hasActivity(s)
            ? <CardRows items={items} stats={s} className="mt-3 grid grid-cols-2 gap-x-6 gap-y-2" />
            : <div className="mt-2 text-muted">No chats this day</div>}
        </Card>
      )}
    </div>
  )
}

function DayCell({ day, stats: s, inMonth, today, future, heat, items, main, small, side, above, onOpen }: {
  day: string; stats?: CalendarDay; inMonth: boolean; today: boolean; future: boolean; heat: number
  items: Item[]; main: Item | null; small: Item[]; side: 'left' | 'right'; above: boolean; onOpen: () => void
}) {
  const [hover, setHover] = useState(false)
  const active = hasActivity(s)

  return (
    <div className="relative" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <button
        onClick={onOpen}
        disabled={future}
        style={{ backgroundColor: active ? tint(heat) : undefined }}
        className={cx(
          'flex h-[112px] w-full flex-col rounded-2xl border p-3 text-left transition-colors',
          inMonth ? 'border-line' : 'border-transparent opacity-40',
          !future && 'hover:border-line-strong',
          future && 'cursor-default',
        )}
      >
        <CellFace day={day} stats={s} today={today} main={main} small={small} />
      </button>

      {hover && active && s && (
        <div
          className={cx(
            'animate-rise pointer-events-none absolute z-20 w-64 rounded-2xl border border-line-strong bg-overlay p-4 shadow-2xl',
            side === 'right' ? 'right-0' : 'left-0',
            above ? 'bottom-full mb-2' : 'top-full mt-2',
          )}
        >
          <div className="mb-3 text-[13px] font-medium">{formatDay(day, { weekday: 'long', day: 'numeric', month: 'long' })}</div>
          {items.length ? <CardRows items={items} stats={s} /> : <div className="text-[12.5px] text-muted">Pick what to show in Customize</div>}
        </div>
      )}
    </div>
  )
}
