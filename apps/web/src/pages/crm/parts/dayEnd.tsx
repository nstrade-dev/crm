// When the team's day ends, for everyone: the Calendar, the day view and the Daily report all count days this way.
// With "22:00", a customer who writes at 22:30 counts for the next day. Admins change it; everyone else sees it.
import { useEffect, useRef, useState } from 'react'
import { Moon } from 'lucide-react'
import { can, useMe } from '@/lib/auth'
import { run, sb } from '@/lib/data'
import { DEFAULT_DAY_END, dayShift, useDayEnd } from '@/lib/days'
import { toast } from '@/lib/toast'
import { Button, Select, useEscape } from '@/ui'

// Every half hour of the day.
const TIMES = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`)

const label = (end: string) => (end === DEFAULT_DAY_END ? 'midnight' : end)

/** "22:30", the clock time some minutes from an "HH:MM". */
function plus(end: string, minutes: number) {
  const [h, m] = end.split(':').map(Number)
  const t = (((h * 60 + m + minutes) % 1440) + 1440) % 1440
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}

/** One sentence on what the day end means, with an example. */
function explain(end: string) {
  const shift = dayShift(end)
  if (shift === 0) return 'Days run from midnight to midnight.'
  if (shift > 0) return `A chat at ${plus(end, 30)} counts for the next day.`
  return `A chat at ${plus(end, -30)} still counts for the day before.`
}

export function DayEndSetting() {
  const me = useMe()
  const end = useDayEnd()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(end)
  const [busy, setBusy] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEscape(() => setOpen(false))
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    window.addEventListener('mousedown', away)
    return () => window.removeEventListener('mousedown', away)
  }, [open])

  if (!can.admin(me.role)) {
    return end === DEFAULT_DAY_END ? null : <span className="text-[12.5px] text-faint" title={explain(end)}>Day ends {end}</span>
  }

  async function save() {
    setBusy(true)
    const ok = await run(sb.from('settings').upsert({ key: 'crm.day_end', value: draft }))
    setBusy(false)
    if (ok !== undefined) {
      setOpen(false)
      toast(`Day now ends at ${label(draft)}`, 'ok')
    }
  }

  return (
    <div ref={ref} className="relative">
      <Button icon={Moon} onClick={() => { setDraft(end); setOpen(!open) }} aria-expanded={open}>
        Day ends {label(end)}
      </Button>
      {open && (
        <div className="animate-rise absolute top-full right-0 z-30 mt-2 w-[300px] rounded-[22px] border border-line-strong bg-overlay p-4 shadow-2xl">
          <div className="text-[13.5px] font-medium">End of the day</div>
          <div className="mb-3 text-[12px] text-faint">For the whole team: Calendar, day view and Daily report</div>
          <Select aria-label="Day ends at" value={draft} onChange={(e) => setDraft(e.target.value)}>
            {TIMES.map((t) => <option key={t} value={t}>{t === DEFAULT_DAY_END ? '00:00 (midnight)' : t}</option>)}
          </Select>
          <div className="mt-2 text-[12.5px] text-muted">{explain(draft)}</div>
          <div className="mt-4 flex items-center justify-end gap-2 border-t border-line pt-3">
            <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button size="sm" variant="primary" busy={busy} disabled={draft === end} onClick={save}>Save</Button>
          </div>
        </div>
      )}
    </div>
  )
}
