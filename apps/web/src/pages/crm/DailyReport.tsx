// Analytics → Daily report: one day's chats live, with tags, filters and sorting, plus the ready-to-send report message.
import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Check, ChevronLeft, ChevronRight, CircleAlert, Copy, Pencil, X } from 'lucide-react'
import { can, useMe, useTeam } from '@/lib/auth'
import { run, sb, useQ } from '@/lib/data'
import { addDays, formatDay, todayIn, useDayClock, useDayReport } from '@/lib/days'
import { renderReport, reportTagIds, untaggedChats, VARIABLES } from '@/lib/report'
import { usePhone } from '@/lib/screen'
import { toast } from '@/lib/toast'
import type { DayChat } from '@/lib/types'
import { copyText, cx } from '@/lib/util'
import { Avatar, Button, Card, Input, Select, Spinner, Stat, Textarea } from '@/ui'
import { DayFilterBar, dayNumbers, handledBy, timeIn, useDayFilters } from './parts/day'
import { contactName } from './parts/shared'
import { Swatch, TagPill, useTagBook } from './parts/tags'

type Sort = 'latest' | 'earliest' | 'messages' | 'name'
const SORTS: Record<Sort, { label: string; fn: (a: DayChat, b: DayChat) => number }> = {
  latest: { label: 'Latest first', fn: (a, b) => Date.parse(b.last_at ?? '') - Date.parse(a.last_at ?? '') },
  earliest: { label: 'Earliest first', fn: (a, b) => Date.parse(a.first_at ?? '') - Date.parse(b.first_at ?? '') },
  messages: { label: 'Most messages', fn: (a, b) => b.messages_in + b.messages_out - (a.messages_in + a.messages_out) },
  name: { label: 'Name', fn: (a, b) => contactName(a.contact).localeCompare(contactName(b.contact)) },
}

export function DayPicker({ day, onChange, max }: { day: string; onChange: (day: string) => void; max: string }) {
  return (
    <div className="flex items-center gap-1 max-lg:w-full">
      <Button variant="ghost" size="sm" icon={ChevronLeft} aria-label="Previous day" onClick={() => onChange(addDays(day, -1))} />
      <Input type="date" value={day} max={max} onChange={(e) => e.target.value && onChange(e.target.value)} className="max-lg:min-w-0 max-lg:flex-1 lg:!h-9 lg:!w-40" />
      <Button variant="ghost" size="sm" icon={ChevronRight} aria-label="Next day" disabled={day >= max} onClick={() => onChange(addDays(day, 1))} />
      {day !== max && <Button variant="ghost" size="sm" onClick={() => onChange(max)}>Today</Button>}
    </div>
  )
}

/** The team's report template, shared by the report card and the untagged-chats check. */
function useReportTemplate() {
  const saved = useQ<{ value: unknown } | null>(['settings', 'report.template'], () => sb.from('settings').select('value').eq('key', 'report.template').maybeSingle())
  return typeof saved.data?.value === 'string' ? saved.data.value : ''
}

export default function DailyReport({ day, tz }: { day: string; tz: string }) {
  const navigate = useNavigate()
  const report = useDayReport(day)
  const filters = useDayFilters()
  const [sort, setSort] = useState<Sort>('latest')
  const { byId: teammate } = useTeam()
  const { tags, groupOf, byId } = useTagBook()
  const template = useReportTemplate()
  const [onlyUntagged, setOnlyUntagged] = useState(false)
  const phone = usePhone()
  const list = useRef<HTMLDivElement>(null)

  const r = report.data
  const n = r ? dayNumbers(r) : null
  // Chats the report would not count under any of its tags: worth a look before copying.
  const untagged = useMemo(() => {
    if (!r) return new Set<string>()
    const counted = reportTagIds(template, tags.map((t) => ({ id: t.id, name: t.name, group: groupOf(t)?.name })))
    return new Set(untaggedChats(r.chats, counted).map((c) => c.conversation_id))
  }, [r, template, tags, groupOf])
  const rows = useMemo(
    () => (r ? filters.apply(r.chats).filter((c) => !onlyUntagged || untagged.has(c.conversation_id)).sort(SORTS[sort].fn) : []),
    [r, filters, sort, onlyUntagged, untagged],
  )
  const tagCounts = useMemo(
    () => (r ? tags.map((t) => ({ tag: t, n: r.chats.filter((c) => c.tags.includes(t.id)).length })).filter((x) => x.n > 0) : []),
    [r, tags],
  )

  if (!r || !n) return <Spinner />

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-3 gap-4 max-lg:gap-2 2xl:grid-cols-6">
        <Stat label="Chats in" value={n.chats} />
        <Stat label="New topics" value={n.fresh} />
        <Stat label="Continued" value={n.continued} />
        <Stat label="Closed" value={n.closed} />
        <Stat label="New tickets" value={n.tickets} />
        <Stat label="Messages in" value={n.messages} />
      </div>

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(300px,1fr)]">
        {/* On a phone the report message comes first: copying it is the reason to be here. */}
        <div ref={list} className="scroll-mt-3 max-lg:order-2">
        <Card>
          <div className="space-y-3 px-5 pt-4 pb-3 max-lg:px-4">
            <div className="flex items-center gap-2">
              <h2 className="font-medium whitespace-nowrap">Chats <span className="text-muted tabular-nums">{rows.length}</span></h2>
              {onlyUntagged && (
                <button onClick={() => setOnlyUntagged(false)} className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-warn/[0.13] pr-2 pl-2.5 text-[12px] whitespace-nowrap text-warn">
                  Untagged only <X size={12} />
                </button>
              )}
              <span className="mr-auto" />
              <Select aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value as Sort)} className="max-lg:!w-[136px] lg:!h-9 lg:!w-40">
                {(Object.keys(SORTS) as Sort[]).map((s) => <option key={s} value={s}>{SORTS[s].label}</option>)}
              </Select>
            </div>
            <DayFilterBar filters={filters} />
          </div>
          {rows.length === 0 ? <div className="px-5 pb-8 pt-4 text-center text-muted">{onlyUntagged ? 'Every chat here has a report tag' : filters.active ? 'No chats match' : 'No chats this day'}</div> : (
            <div className="divide-y divide-line border-t border-line">
              {rows.map((c) => {
                const people = [...handledBy(c)].map(teammate).filter((p) => p !== undefined)
                const own = c.tags.map(byId).filter((t) => t !== undefined)
                return (
                  <button
                    key={c.conversation_id}
                    onClick={() => navigate(`/calendar/${day}?c=${c.conversation_id}`)}
                    className="flex min-h-[60px] w-full items-center gap-3 px-5 py-2.5 text-left transition-colors hover:bg-ink/[0.03] max-lg:px-4 max-lg:py-3"
                  >
                    <Avatar name={contactName(c.contact)} size={32} />
                    <div className="contents max-lg:block max-lg:min-w-0 max-lg:flex-1">
                      <div className="w-44 min-w-0 shrink-0 max-lg:w-auto">
                        <div className="truncate font-medium">{contactName(c.contact)}</div>
                        <div className="text-[12px] text-muted">
                          {c.messages_in === 0 ? 'No message in' : c.new_topic ? <span className="text-info">New topic</span> : 'Continued'}
                          {c.closed && ' · Closed'}
                          {people.length > 0 && <span className="lg:hidden"> · {people.map((p) => p.name.split(' ')[0]).join(', ')}</span>}
                        </div>
                      </div>
                      <div className="flex min-w-0 flex-1 flex-wrap gap-1 max-lg:mt-1.5 max-lg:empty:hidden">
                        {own.map((t) => <TagPill key={t.id} tag={t} group={groupOf(t)} className="!h-[22px] !px-2 !text-[11.5px]" />)}
                      </div>
                    </div>
                    <span className="w-28 shrink-0 max-lg:hidden truncate text-[12.5px] text-muted">{people.map((p) => p.name.split(' ')[0]).join(', ') || '—'}</span>
                    <span className="w-14 shrink-0 text-right max-lg:hidden text-[12.5px] text-muted tabular-nums">{c.messages_in + c.messages_out}</span>
                    <span className="w-12 shrink-0 text-right text-[12px] text-faint tabular-nums max-lg:self-start max-lg:pt-0.5">{timeIn(c.last_at, tz)}</span>
                  </button>
                )
              })}
            </div>
          )}
        </Card>
        </div>

        <div className="space-y-4">
          <ReportCard day={day} untagged={untagged.size} onShowUntagged={() => { setOnlyUntagged(true); if (phone) list.current?.scrollIntoView({ behavior: 'smooth' }) }} />
          <Card className="px-5 py-4">
            <h2 className="mb-3 font-medium">Tags</h2>
            {!tagCounts.length ? <div className="text-muted">No tagged chats this day</div> : (
              <div className="space-y-2">
                {tagCounts.map(({ tag, n }) => (
                  <div key={tag.id} className="flex items-center gap-2.5">
                    <Swatch tone={tag.color} />
                    <span className="min-w-0 flex-1 truncate">{groupOf(tag) && <span className="text-muted">{groupOf(tag)!.name} · </span>}{tag.name}</span>
                    <span className="font-medium tabular-nums">{n}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>
    </div>
  )
}

/** The report message: filled from the day's numbers, copied in one click. Anyone on the CRM team edits the template. */
function ReportCard({ day, untagged, onShowUntagged }: { day: string; untagged: number; onShowUntagged: () => void }) {
  const me = useMe()
  const report = useDayReport(day)
  const { tags, groupOf } = useTagBook()
  const template = useReportTemplate()
  const [draft, setDraft] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const editing = draft !== null

  const book = tags.map((t) => ({ id: t.id, name: t.name, group: groupOf(t)?.name }))
  const out = report.data ? renderReport(draft ?? template, report.data, book) : null

  // Tag names the template asks for that do not exist yet ("iseng", "Source: Instagram" needs its group to exist).
  const missing = [...new Set((out?.unknown ?? [])
    .map((u) => /^tag\s*:(.+)$/i.exec(u)?.[1] ?? '')
    .flatMap((expr) => expr.split('+').map((t) => t.trim()))
    .filter((t) => t && !t.includes(':') && !tags.some((x) => x.name.toLowerCase() === t.toLowerCase())))]
  async function createMissing() {
    await run(sb.from('tags').insert(missing.map((name) => ({ name }))))
  }

  async function copy() {
    if (!out) return
    await copyText(out.text)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  async function save() {
    const ok = await run(sb.from('settings').upsert({ key: 'report.template', value: draft ?? '' }))
    if (ok !== undefined) {
      setDraft(null)
      toast('Template saved', 'ok')
    }
  }
  // Puts {{variable}} where the cursor is (or over the selected text), then keeps typing from after it.
  const box = useRef<HTMLTextAreaElement>(null)
  function insert(variable: string) {
    const text = draft ?? template
    const el = box.current
    const start = el?.selectionStart ?? text.length
    const end = el?.selectionEnd ?? text.length
    const piece = `{{${variable}}}`
    setDraft(text.slice(0, start) + piece + text.slice(end))
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(start + piece.length, start + piece.length)
    })
  }
  // A tag is inserted by name; "Group: Name" only when two groups share the name.
  const tagRef = (t: (typeof tags)[number]) =>
    tags.some((x) => x.id !== t.id && x.name.toLowerCase() === t.name.toLowerCase()) && groupOf(t) ? `tag:${groupOf(t)!.name}: ${t.name}` : `tag:${t.name}`
  const sample = report.data ? renderReport(VARIABLES.map((v) => `{{${v.name}}}`).join('\n'), report.data, book).text.split('\n') : []

  return (
    <Card className="px-5 py-4 max-lg:px-4">
      <div className="mb-3 flex items-center gap-2">
        <h2 className="mr-auto font-medium">Report</h2>
        {!editing && can.crm(me.role) && <Button size="sm" variant="ghost" icon={Pencil} onClick={() => setDraft(template)}>Edit</Button>}
        {!editing && <Button size="sm" variant="primary" icon={copied ? Check : Copy} onClick={copy} disabled={!out?.text}>{copied ? 'Copied' : 'Copy'}</Button>}
      </div>

      {editing && (
        <div className="mb-3 space-y-2">
          <Textarea ref={box} value={draft} onChange={(e) => setDraft(e.target.value)} className="min-h-48 font-mono text-[12.5px]" />
          <div className="space-y-2 pt-1">
            <div className="text-[12px] text-faint">Click to insert at the cursor</div>
            <ChipRow label="Date">
              {VARIABLES.filter((v) => v.kind === 'date').map((v) => (
                <Chip key={v.name} code={v.name} onClick={() => insert(v.name)}>{sample[VARIABLES.indexOf(v)] || v.meaning}</Chip>
              ))}
            </ChipRow>
            <ChipRow label="Numbers">
              {VARIABLES.filter((v) => v.kind === 'number').map((v) => (
                <Chip key={v.name} code={v.name} hint={v.meaning} onClick={() => insert(v.name)}>{v.label}</Chip>
              ))}
            </ChipRow>
            {tags.length > 0 && (
              <ChipRow label="Tags">
                {tags.map((t) => (
                  <Chip key={t.id} code={tagRef(t)} onClick={() => insert(tagRef(t))}><Swatch tone={t.color} />{t.name}</Chip>
                ))}
              </ChipRow>
            )}
            <div className="text-[11.5px] leading-relaxed text-faint">
              Join tags with + to count chats that have both, e.g. <span className="font-mono text-muted">{'{{tag:NDA+pindah ib}}'}</span>.
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-1">
            <Button size="sm" variant="ghost" onClick={() => setDraft(null)}>Cancel</Button>
            <Button size="sm" variant="primary" onClick={save}>Save template</Button>
          </div>
        </div>
      )}

      {/* Before copying: are there chats the report does not count under any of its tags? */}
      {!editing && template && (report.data?.chats.length ?? 0) > 0 && (
        untagged > 0 ? (
          <div className="mb-3 flex items-center gap-2 rounded-2xl bg-warn/[0.1] px-3.5 py-2.5 text-[12.5px] text-warn">
            <CircleAlert size={14} className="shrink-0" />
            <span className="flex-1">{untagged} {untagged === 1 ? 'chat has' : 'chats have'} none of the report's tags</span>
            <Button size="sm" variant="ghost" onClick={onShowUntagged} className="!text-warn">Show</Button>
          </div>
        ) : (
          <div className="mb-3 flex items-center gap-2 px-1 text-[12.5px] text-ok"><Check size={14} /> Every chat has a report tag</div>
        )
      )}
      {editing && <div className="mb-1.5 text-[12px] text-faint">Preview</div>}
      {!template && !editing ? (
        <div className="text-muted">No template yet.</div>
      ) : (
        <div className={cx('rounded-2xl bg-ink/[0.04] px-4 py-3 text-[13px] leading-relaxed whitespace-pre-wrap break-words')}>{out?.text}</div>
      )}
      {out && out.unknown.length > 0 && (
        <div className="mt-2 flex items-start gap-3 text-[12px] text-warn">
          <span className="flex-1">Not recognised: {out.unknown.map((u) => `{{${u}}}`).join(', ')}. Check the spelling, or create the missing tags.</span>
          {missing.length > 0 && <Button size="sm" onClick={createMissing}>Create {missing.join(', ')}</Button>}
        </div>
      )}
    </Card>
  )
}

function ChipRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-2">
      <span className="w-16 shrink-0 pt-1 text-[12px] text-muted">{label}</span>
      <div className="flex min-w-0 flex-1 flex-wrap gap-1">{children}</div>
    </div>
  )
}

function Chip({ code, hint, onClick, children }: { code: string; hint?: string; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      title={`{{${code}}}${hint ? ` — ${hint}` : ''}`}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="inline-flex h-7 items-center gap-1.5 rounded-full border border-line px-2.5 text-[12px] text-muted transition-colors hover:border-line-strong hover:text-fg max-lg:h-9 max-lg:px-3.5"
    >
      {children}
    </button>
  )
}

export function useReportDay() {
  const { tz, shift } = useDayClock()
  const today = todayIn(tz, shift)
  // Until a day is picked, follow today (it can move once the team's day end has loaded, or at the day's end).
  const [picked, setDay] = useState<string | null>(null)
  const day = picked ?? today
  return { tz, today, day, setDay, label: formatDay(day, { weekday: 'long', day: 'numeric', month: 'long' }) }
}
