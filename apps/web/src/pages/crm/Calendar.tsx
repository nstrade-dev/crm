// The Calendar: a month of chats at a glance. Each day shows the numbers picked in Customize; hover it for more, click it to read that day's chats.
import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { sb, useQ } from '@/lib/data'
import { addDays, DAY_TABLES, formatDay, todayIn, useDayClock, weekdayIndex } from '@/lib/days'
import type { CalendarDay } from '@/lib/types'
import { cx } from '@/lib/util'
import { Button, Page, Spinner } from '@/ui'
import { DayEndSetting } from './parts/dayEnd'
import { CardRows, CardSettings, CellFace, useCardItems, useCellLook, type Item } from './parts/dayCard'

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
  const [picked, setMonth] = useState<string | null>(null)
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
        <div className="ml-2 flex items-center gap-1">
          <Button variant="ghost" size="sm" icon={ChevronLeft} aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))} />
          <span className="w-36 text-center text-[15px] font-medium tracking-[-0.02em]">{formatDay(`${month}-01`, { month: 'long', year: 'numeric' })}</span>
          <Button variant="ghost" size="sm" icon={ChevronRight} aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))} />
          {month !== today.slice(0, 7) && <Button variant="ghost" size="sm" onClick={() => setMonth(today.slice(0, 7))}>Today</Button>}
        </div>
      }
      actions={
        <div className="flex items-center gap-2">
          <DayEndSetting />
          <CardSettings sample={sample} />
        </div>
      }
    >
      {!stats.data ? <Spinner /> : (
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

function DayCell({ day, stats: s, inMonth, today, future, heat, items, main, small, side, above, onOpen }: {
  day: string; stats?: CalendarDay; inMonth: boolean; today: boolean; future: boolean; heat: number
  items: Item[]; main: Item | null; small: Item[]; side: 'left' | 'right'; above: boolean; onOpen: () => void
}) {
  const [hover, setHover] = useState(false)
  const active = Boolean(s && (s.chats || s.tickets || s.closed))

  return (
    <div className="relative" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <button
        onClick={onOpen}
        disabled={future}
        style={{ backgroundColor: active ? `color-mix(in oklab, var(--color-ink) ${(2 + heat * 7).toFixed(1)}%, transparent)` : undefined }}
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
