// What the Calendar shows for each day, one layout for the whole team, picked by an admin in a live preview:
// - the day card on the calendar: one big number and up to 4 small ones;
// - the summary when hovering a day: which numbers and tags, in what order (rows dragged into place).
import { useRef, useState, type DragEvent, type KeyboardEvent, type ReactNode } from 'react'
import { ArrowUp, Eye, EyeOff, GripVertical, Plus, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { can, useMe } from '@/lib/auth'
import { run, sb, useQ } from '@/lib/data'
import { formatDay } from '@/lib/days'
import { toast } from '@/lib/toast'
import type { CalendarDay, Tag } from '@/lib/types'
import { cx } from '@/lib/util'
import { Button, Popover, Segmented } from '@/ui'
import { Swatch, useTagBook } from './tags'

export const STATS = {
  chats: { label: 'Chats in', short: 'chats', of: (s: CalendarDay) => s.chats },
  new_topics: { label: 'New topics', short: 'new', of: (s: CalendarDay) => s.new_topics },
  continued: { label: 'Continued', short: 'continued', of: (s: CalendarDay) => Math.max(0, s.chats - s.new_topics) },
  closed: { label: 'Closed', short: 'closed', of: (s: CalendarDay) => s.closed },
  tickets: { label: 'New tickets', short: 'tickets', of: (s: CalendarDay) => s.tickets },
  messages_in: { label: 'Messages in', short: 'messages', of: (s: CalendarDay) => s.messages_in },
} as const
type StatKey = keyof typeof STATS
const STAT_KEYS = Object.keys(STATS) as StatKey[]

/** One row of the card: a number ("chats") or a tag ("tag:<id>"). */
export type Item = { key: string; label: string; short: string; tag?: Tag; group?: string; value: (s: CalendarDay) => number }

// One layout for the whole team, kept in Settings: admins change it, every screen follows live.
const SUMMARY_KEY = 'calendar.summary'
const CELL_KEY = 'calendar.card'
const SMALL_MAX = 4

function useTeamChoice<T>(key: string): T | null {
  const row = useQ<{ value: unknown } | null>(['settings', key], () => sb.from('settings').select('value').eq('key', key).maybeSingle())
  return (row.data?.value as T | undefined) ?? null
}
/** Saves the team's choice; null goes back to the starting layout. */
async function saveTeamChoice(key: string, value: unknown) {
  return value === null
    ? run(sb.from('settings').delete().eq('key', key))
    : run(sb.from('settings').upsert({ key, value }))
}

/** Every number and tag that can be shown, by key. */
function useItemBook() {
  const { tags, groupOf, byMessage } = useTagBook()
  // Tags marked on messages (NDA, Interest …) are shown until the team picks its own.
  const marked = tags.filter(byMessage).map((t) => `tag:${t.id}`)
  const item = (key: string): Item | undefined => {
    if (key in STATS) {
      const st = STATS[key as StatKey]
      return { key, label: st.label, short: st.short, value: st.of }
    }
    const t = tags.find((x) => `tag:${x.id}` === key)
    return t && { key, label: t.name, short: t.name, tag: t, group: groupOf(t)?.name, value: (s) => s.tags[t.id] ?? 0 }
  }
  const items = (keys: string[]) => keys.map(item).filter((i): i is Item => Boolean(i))
  const all = [...STAT_KEYS, ...tags.map((t) => `tag:${t.id}`)]
  return { item, items, all, marked }
}

export function useCardItems() {
  const book = useItemBook()
  const saved = useTeamChoice<string[]>(SUMMARY_KEY)
  const defaults = [...STAT_KEYS, ...book.marked]
  const build = (keys: string[]) => ({
    shown: book.items(keys),
    hidden: book.items(book.all.filter((k) => !keys.includes(k))),
  })
  const keys = build(Array.isArray(saved) ? saved : defaults).shown.map((i) => i.key)
  return { ...build(keys), keys, defaults, build, save: (k: string[] | null) => saveTeamChoice(SUMMARY_KEY, k) }
}

/** The day card on the calendar: one big number (or none) and a few small ones. */
export type Look = { main: string | null; small: string[] }

export function useCellLook() {
  const book = useItemBook()
  const saved = useTeamChoice<Look>(CELL_KEY)
  const defaults: Look = { main: 'chats', small: ['new_topics', ...book.marked.slice(0, SMALL_MAX - 1)] }
  const build = (l: Look) => ({ main: l.main ? book.item(l.main) ?? null : null, small: book.items(l.small).slice(0, SMALL_MAX) })
  const look = saved && Array.isArray(saved.small) ? saved : defaults
  return { ...build(look), look, defaults, build, all: book.items(book.all), save: (l: Look | null) => saveTeamChoice(CELL_KEY, l) }
}

/** What is written inside a day's card: the date, the big number, and the small numbers above 0. */
export function CellFace({ day, stats: s, today, main, small }: { day: string; stats?: CalendarDay; today?: boolean; main: Item | null; small: Item[] }) {
  const big = main && s ? main.value(s) : 0
  return (
    <>
      <div className="flex items-start justify-between gap-1">
        <span className={cx('flex size-7 shrink-0 items-center justify-center rounded-full text-[13px] tabular-nums', today ? 'bg-fg font-medium text-panel' : 'text-muted')}>
          {Number(day.slice(8)) || ''}
        </span>
        {main && big > 0 && (
          <span className="min-w-0 text-right leading-none">
            <span className="block text-[20px] font-medium tracking-[-0.03em] tabular-nums">{big}</span>
            <span className="block truncate text-[11px] text-faint">{main.short}</span>
          </span>
        )}
      </div>
      <div className="mt-auto flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] text-muted tabular-nums">
        {s && small.map((i) => {
          const n = i.value(s)
          if (n <= 0) return null
          return i.tag
            ? <span key={i.key} className="flex items-center gap-1" title={i.group ? `${i.group} · ${i.label}` : i.label}><Swatch tone={i.tag.color} />{n}</span>
            : <span key={i.key} className={cx(i.key === 'new_topics' && 'text-info')} title={i.label}>{n} {i.short}</span>
        })}
      </div>
    </>
  )
}

/** The same day card at phone size: the date, the big number, and a coloured dot for each small tag above 0. */
export function PhoneCellFace({ day, stats: s, today, main, small }: { day: string; stats?: CalendarDay; today?: boolean; main: Item | null; small: Item[] }) {
  const big = main && s ? main.value(s) : 0
  return (
    <>
      <span className={cx('flex size-6 items-center justify-center rounded-full text-[12.5px] tabular-nums', today ? 'bg-fg font-medium text-panel' : 'text-muted')}>{Number(day.slice(8))}</span>
      <span className="h-[18px] text-[15px] leading-[18px] font-medium tracking-[-0.03em] tabular-nums">{big > 0 && big}</span>
      <span className="flex h-1.5 items-center gap-[3px]">
        {s && small.map((i) => i.tag && i.value(s) > 0 && <Swatch key={i.key} tone={i.tag.color} className="!size-[5px]" />)}
      </span>
    </>
  )
}

/** The card's rows, as seen when hovering a day (or tapping it, on a phone). */
export function CardRows({ items, stats, className }: { items: Item[]; stats: CalendarDay; className?: string }) {
  return (
    <div className={cx('text-[13px]', className ?? 'space-y-1.5')}>
      {items.map((i) => <Row key={i.key} item={i} value={i.value(stats)} />)}
    </div>
  )
}

function Row({ item: i, value }: { item: Item; value: number }) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-2">
      {i.tag && <Swatch tone={i.tag.color} />}
      <span className={cx('min-w-0 flex-1 truncate', !i.tag && 'text-muted')}>{i.group && <span className="text-muted">{i.group} · </span>}{i.label}</span>
      <span className={cx('tabular-nums', i.key === 'chats' && 'font-medium')}>{value}</span>
    </div>
  )
}

const EMPTY: CalendarDay = { day: '', chats: 0, new_topics: 0, closed: 0, messages_in: 0, tickets: 0, tags: {} }

/** The "Customize" button and its panel: live copies of the day card and the hover summary, edited in place. */
export function CardSettings({ sample }: { sample?: CalendarDay }) {
  const me = useMe()
  const card = useCardItems()
  const cell = useCellLook()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [view, setView] = useState<'card' | 'hover'>('card')
  const [cellDraft, setCellDraft] = useState<Look | null>(null) // unsaved day card changes; null = none yet
  const [draft, setDraft] = useState<string[] | null>(null) // unsaved summary changes; null = none yet
  const [order, setOrder] = useState<string[] | null>(null) // the order while a row is being dragged
  const dragging = useRef<string | null>(null)
  const close = () => {
    setOpen(false)
    setDraft(null)
    setCellDraft(null)
  }

  const keys = order ?? draft ?? card.keys
  const { shown: rows, hidden } = card.build(keys)
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((k, i) => k === b[i])
  const look = cellDraft ?? cell.look
  const sameLook = (a: Look, b: Look) => a.main === b.main && same(a.small, b.small)
  const summaryDirty = draft !== null && !same(draft, card.keys)
  const cellDirty = cellDraft !== null && !sameLook(cellDraft, cell.look)
  const dirty = summaryDirty || cellDirty
  const isDefault = view === 'card' ? sameLook(look, cell.defaults) : same(keys, card.defaults)
  const s = sample ?? EMPTY
  const face = cell.build(look)

  const move = (key: string, to: number) => {
    const rest = keys.filter((k) => k !== key)
    rest.splice(Math.max(0, Math.min(rest.length, to)), 0, key)
    return rest
  }
  const onDragOver = (e: DragEvent, index: number) => {
    const key = dragging.current
    if (!key) return
    e.preventDefault()
    if (keys.indexOf(key) !== index) setOrder(move(key, index))
  }
  const onDragEnd = () => {
    if (order) setDraft(order)
    dragging.current = null
    setOrder(null)
  }
  const onKey = (e: KeyboardEvent, key: string) => {
    const at = keys.indexOf(key)
    if (e.key === 'ArrowUp' && at > 0) { e.preventDefault(); setDraft(move(key, at - 1)) }
    if (e.key === 'ArrowDown' && at < keys.length - 1) { e.preventDefault(); setDraft(move(key, at + 1)) }
  }
  const saveNow = async () => {
    setBusy(true)
    const done = await Promise.all([
      summaryDirty && card.save(same(keys, card.defaults) ? null : keys),
      cellDirty && cell.save(sameLook(look, cell.defaults) ? null : look),
    ])
    setBusy(false)
    if (done.includes(undefined)) return // the error is already shown
    toast('Calendar updated for the whole team', 'ok')
    close()
  }
  const toggleSmall = (key: string) =>
    setCellDraft({ ...look, small: look.small.includes(key) ? look.small.filter((k) => k !== key) : [...look.small, key] })

  // One layout for the team: only admins change it.
  if (!can.admin(me.role)) return null

  return (
    <Popover open={open} onClose={close} width={360} trigger={
      <Button icon={SlidersHorizontal} compact onClick={() => (open ? close() : setOpen(true))} aria-expanded={open}>Customize</Button>
    }>
          <div className="mb-1 flex items-center gap-2">
            <Segmented value={view} onChange={setView} options={[{ value: 'card', label: 'Day card' }, { value: 'hover', label: 'Hover summary' }]} />
            {!isDefault && (
              <Button size="sm" variant="ghost" icon={RotateCcw} className="ml-auto" onClick={() => (view === 'card' ? setCellDraft(cell.defaults) : setDraft(card.defaults))}>
                Reset
              </Button>
            )}
          </div>
          <div className="mb-3 px-1 text-[12px] text-faint">{view === 'card' ? 'The numbers on each day, for the whole team' : 'Shown when hovering or tapping a day, for the whole team'}</div>

          {view === 'card' ? (
            <>
              {/* The preview is a real day's card: what you pick here is what every day shows. */}
              <div className="flex items-center gap-3 rounded-2xl border border-line-strong bg-panel/60 p-3">
                <div className="flex h-[112px] w-[150px] shrink-0 flex-col rounded-2xl border border-line bg-ink/[0.05] p-3">
                  <CellFace day={s.day} stats={s} main={face.main} small={face.small} />
                </div>
                <div className="text-[12px] text-faint">
                  {s.day ? formatDay(s.day, { weekday: 'long', day: 'numeric', month: 'long' }) : 'Preview'}
                  {s.day && <div>real data</div>}
                </div>
              </div>

              <div className="mt-3.5 mb-1.5 text-[12px] text-muted">Big number</div>
              <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto max-lg:max-h-none">
                <Chip on={!look.main} onClick={() => setCellDraft({ ...look, main: null })}>None</Chip>
                {cell.all.map((i) => (
                  <Chip key={i.key} item={i} on={look.main === i.key} onClick={() => setCellDraft({ ...look, main: i.key })} />
                ))}
              </div>

              <div className="mt-3.5 mb-1.5 flex items-baseline text-[12px] text-muted">
                Small numbers
                <span className="ml-auto text-[11.5px] text-faint">{face.small.length} of {SMALL_MAX} · shown when above 0</span>
              </div>
              <div className="flex max-h-28 flex-wrap gap-1.5 overflow-y-auto max-lg:max-h-none">
                {cell.all.map((i) => {
                  const on = look.small.includes(i.key)
                  return <Chip key={i.key} item={i} on={on} disabled={!on && face.small.length >= SMALL_MAX} onClick={() => toggleSmall(i.key)} />
                })}
              </div>
            </>
          ) : (
          <>
          {/* The preview is the card itself: what you arrange here is what hovering shows. */}
          <div className="rounded-2xl border border-line-strong bg-panel/60 px-2 py-3">
            <div className="mb-2 flex items-baseline px-2 text-[13px] font-medium">
              {s.day ? formatDay(s.day, { weekday: 'long', day: 'numeric', month: 'long' }) : 'Preview'}
              {s.day && <span className="ml-auto text-[11px] font-normal text-faint">real data</span>}
            </div>
            {rows.length === 0 && <div className="px-2 py-3 text-center text-[12.5px] text-muted">Nothing shown. Add something below.</div>}
            <div>
              {rows.map((i, index) => (
                <div
                  key={i.key}
                  draggable
                  onDragStart={(e) => { dragging.current = i.key; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', i.key) }}
                  onDragOver={(e) => onDragOver(e, index)}
                  onDrop={(e) => e.preventDefault()}
                  onDragEnd={onDragEnd}
                  className={cx(
                    'group flex h-8 cursor-grab items-center gap-1 rounded-lg pr-1 text-[13px] max-lg:h-10 transition-colors hover:bg-ink/[0.05] active:cursor-grabbing',
                    order && dragging.current === i.key && 'bg-ink/[0.08] ring-1 ring-line-strong',
                  )}
                >
                  <button
                    aria-label={`Move ${i.label}. Use arrow keys.`}
                    onKeyDown={(e) => onKey(e, i.key)}
                    className="flex h-full w-5 shrink-0 items-center justify-center text-faint opacity-40 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
                  >
                    <GripVertical size={13} />
                  </button>
                  <Row item={i} value={i.value(s)} />
                  {/* Fingers scroll instead of dragging, so a phone moves rows up one step at a time. */}
                  <button
                    aria-label={`Move ${i.label} up`}
                    disabled={index === 0}
                    onClick={() => setDraft(move(i.key, index - 1))}
                    className="ml-1.5 hidden size-9 shrink-0 items-center justify-center rounded-md text-muted disabled:opacity-30 touch:flex"
                  >
                    <ArrowUp size={14} />
                  </button>
                  <button
                    aria-label={`Hide ${i.label}`}
                    onClick={() => setDraft(keys.filter((k) => k !== i.key))}
                    className="ml-1.5 flex size-6 shrink-0 items-center justify-center rounded-md text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:bg-ink/[0.08] hover:text-fg focus-visible:opacity-100 touch:ml-0 touch:size-9 touch:opacity-100"
                  >
                    <EyeOff size={13} />
                  </button>
                </div>
              ))}
            </div>
          </div>

          {hidden.length > 0 && (
            <div className="mt-3.5">
              <div className="mb-1.5 flex items-center gap-1.5 text-[12px] text-muted"><Eye size={12} /> Add to summary</div>
              <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto">
                {hidden.map((i) => (
                  <button
                    key={i.key}
                    onClick={() => setDraft([...keys, i.key])}
                    className="inline-flex h-7 items-center gap-1.5 rounded-full border border-line px-2.5 text-[12px] text-muted transition-colors hover:border-line-strong hover:text-fg max-lg:h-9 max-lg:px-3.5"
                  >
                    {i.tag ? <Swatch tone={i.tag.color} /> : <Plus size={11} />}
                    {i.group ? `${i.group} · ${i.label}` : i.label}
                  </button>
                ))}
              </div>
            </div>
          )}
          </>
          )}

          <div className="mt-4 flex items-center justify-end gap-2 border-t border-line pt-3">
            {dirty && <span className="mr-auto text-[12px] text-faint">Unsaved changes</span>}
            <Button size="sm" variant="ghost" onClick={close}>{dirty ? 'Cancel' : 'Close'}</Button>
            <Button size="sm" variant="primary" busy={busy} onClick={saveNow} disabled={!dirty}>Save</Button>
          </div>
    </Popover>
  )
}

/** A pickable number or tag in the day card settings. */
function Chip({ item: i, on, disabled, onClick, children }: { item?: Item; on: boolean; disabled?: boolean; onClick: () => void; children?: ReactNode }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-pressed={on}
      className={cx(
        'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12px] transition-colors disabled:opacity-40 max-lg:h-9 max-lg:px-3.5',
        on ? 'border-line-strong bg-ink/[0.1] text-fg' : 'border-line text-muted enabled:hover:border-line-strong enabled:hover:text-fg',
      )}
    >
      {i?.tag && <Swatch tone={i.tag.color} />}
      {children ?? (i?.group ? `${i.group} · ${i.label}` : i?.label)}
    </button>
  )
}
