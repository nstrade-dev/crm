// What the Calendar shows when hovering a day: which numbers and tags, in what order. Each person picks their own,
// in a live preview where rows are dragged into place and hidden or shown with one click.
import { useEffect, useRef, useState, useSyncExternalStore, type DragEvent, type KeyboardEvent } from 'react'
import { Eye, EyeOff, GripVertical, Plus, RotateCcw, SlidersHorizontal } from 'lucide-react'
import { formatDay } from '@/lib/days'
import type { CalendarDay, Tag } from '@/lib/types'
import { cx } from '@/lib/util'
import { Button, useEscape } from '@/ui'
import { Swatch, useShownTags, useTagBook } from './tags'

export const STATS = {
  chats: { label: 'Chats in', of: (s: CalendarDay) => s.chats },
  new_topics: { label: 'New topics', of: (s: CalendarDay) => s.new_topics },
  continued: { label: 'Continued', of: (s: CalendarDay) => Math.max(0, s.chats - s.new_topics) },
  closed: { label: 'Closed', of: (s: CalendarDay) => s.closed },
  tickets: { label: 'New tickets', of: (s: CalendarDay) => s.tickets },
  messages_in: { label: 'Messages in', of: (s: CalendarDay) => s.messages_in },
} as const
type StatKey = keyof typeof STATS
const STAT_KEYS = Object.keys(STATS) as StatKey[]

/** One row of the card: a number ("chats") or a tag ("tag:<id>"). */
export type Item = { key: string; label: string; tag?: Tag; group?: string; value: (s: CalendarDay) => number }

const STORE = 'calendar-card'

// One shared copy of the saved choice, so saving in Customize updates every day's hover card at once.
const listeners = new Set<() => void>()
const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => listeners.delete(fn)
}
const readStore = () => {
  try {
    return localStorage.getItem(STORE)
  } catch {
    return null
  }
}
function writeStore(keys: string[] | null) {
  try {
    if (keys) localStorage.setItem(STORE, JSON.stringify(keys))
    else localStorage.removeItem(STORE)
  } catch {
    // Private browsing: nothing is kept.
  }
  listeners.forEach((fn) => fn())
}

export function useCardItems() {
  const { tags, groupOf } = useTagBook()
  const [shownTags] = useShownTags('calendar')
  const raw = useSyncExternalStore(subscribe, readStore)
  let saved: string[] | null = null
  try {
    saved = raw ? (JSON.parse(raw) as string[]) : null
  } catch {
    saved = null
  }
  const defaults = [...STAT_KEYS, ...shownTags.map((id) => `tag:${id}`)]

  const item = (key: string): Item | undefined => {
    if (key in STATS) return { key, label: STATS[key as StatKey].label, value: STATS[key as StatKey].of }
    const t = tags.find((x) => `tag:${x.id}` === key)
    return t && { key, label: t.name, tag: t, group: groupOf(t)?.name, value: (s) => s.tags[t.id] ?? 0 }
  }
  const all = [...STAT_KEYS, ...tags.map((t) => `tag:${t.id}`)]
  const build = (keys: string[]) => ({
    shown: keys.map(item).filter((i): i is Item => Boolean(i)),
    hidden: all.filter((k) => !keys.includes(k)).map(item).filter((i): i is Item => Boolean(i)),
  })
  const keys = build(saved ?? defaults).shown.map((i) => i.key)
  return { ...build(keys), keys, defaults, build, save: writeStore }
}

/** The card's rows, as seen when hovering a day. */
export function CardRows({ items, stats }: { items: Item[]; stats: CalendarDay }) {
  return (
    <div className="space-y-1.5 text-[13px]">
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

/** The "Customize" button and its panel: a live copy of the hover card, edited in place. */
export function CardSettings({ sample }: { sample?: CalendarDay }) {
  const card = useCardItems()
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState<string[] | null>(null) // unsaved changes; null = none yet
  const [order, setOrder] = useState<string[] | null>(null) // the order while a row is being dragged
  const dragging = useRef<string | null>(null)
  const ref = useRef<HTMLDivElement>(null)
  const close = () => {
    setOpen(false)
    setDraft(null)
  }
  useEscape(close)
  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && close()
    window.addEventListener('mousedown', away)
    return () => window.removeEventListener('mousedown', away)
  }, [open])

  const keys = order ?? draft ?? card.keys
  const { shown: rows, hidden } = card.build(keys)
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((k, i) => k === b[i])
  const dirty = draft !== null && !same(draft, card.keys)
  const isDefault = same(keys, card.defaults)
  const s = sample ?? EMPTY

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
  const saveNow = () => {
    card.save(same(keys, card.defaults) ? null : keys)
    close()
  }

  return (
    <div ref={ref} className="relative">
      <Button icon={SlidersHorizontal} onClick={() => (open ? close() : setOpen(true))} aria-expanded={open}>Customize</Button>
      {open && (
        <div className="animate-rise absolute top-full right-0 z-30 mt-2 w-[340px] rounded-[22px] border border-line-strong bg-overlay p-4 shadow-2xl">
          <div className="mb-3 flex items-center">
            <div className="mr-auto">
              <div className="text-[13.5px] font-medium">Day summary</div>
              <div className="text-[12px] text-faint">Shown when you hover a day</div>
            </div>
            {!isDefault && <Button size="sm" variant="ghost" icon={RotateCcw} onClick={() => setDraft(card.defaults)}>Reset</Button>}
          </div>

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
                    'group flex h-8 cursor-grab items-center gap-1 rounded-lg pr-1 text-[13px] transition-colors hover:bg-ink/[0.05] active:cursor-grabbing',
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
                  <button
                    aria-label={`Hide ${i.label}`}
                    onClick={() => setDraft(keys.filter((k) => k !== i.key))}
                    className="ml-1.5 flex size-6 shrink-0 items-center justify-center rounded-md text-muted opacity-0 transition-opacity group-hover:opacity-100 hover:bg-ink/[0.08] hover:text-fg focus-visible:opacity-100"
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
                    className="inline-flex h-7 items-center gap-1.5 rounded-full border border-line px-2.5 text-[12px] text-muted transition-colors hover:border-line-strong hover:text-fg"
                  >
                    {i.tag ? <Swatch tone={i.tag.color} /> : <Plus size={11} />}
                    {i.group ? `${i.group} · ${i.label}` : i.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="mt-4 flex items-center justify-end gap-2 border-t border-line pt-3">
            {dirty && <span className="mr-auto text-[12px] text-faint">Unsaved changes</span>}
            <Button size="sm" variant="ghost" onClick={close}>{dirty ? 'Cancel' : 'Close'}</Button>
            <Button size="sm" variant="primary" onClick={saveNow} disabled={!dirty}>Save</Button>
          </div>
        </div>
      )}
    </div>
  )
}
