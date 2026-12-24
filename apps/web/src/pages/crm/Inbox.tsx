import { useEffect, useState, type ReactNode } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Check, Search, SlidersHorizontal, X } from 'lucide-react'
import { useMe, useTeam } from '@/lib/auth'
import { run, sb, useQ } from '@/lib/data'
import type { Live } from '@/lib/live'
import { useMedia } from '@/lib/screen'
import type { Conversation } from '@/lib/types'
import { cx, shortTime } from '@/lib/util'
import { Avatar, Button, Empty, Menu, Segmented, Select, Sheet, Spinner, Toggle } from '@/ui'
import { Chat } from './parts/Chat'
import { Details, DetailsPanel } from './parts/Details'
import { CONTACT_TABLES, contactName, safeTerm, useBots } from './parts/shared'
import { Swatch, useTagBook } from './parts/tags'

type Tab = 'open' | 'mine' | 'closed'
const TABS: { value: Tab; label: string }[] = [
  { value: 'open', label: 'Open' },
  { value: 'mine', label: 'Mine' },
  { value: 'closed', label: 'Closed' },
]

const SELECT = '*, contact:contacts(*, tags(*)), bot:bots(id, name, ai_mode)'
const TABLES = `conversations+bots+${CONTACT_TABLES}`

/** Searching looks across every conversation, whatever its status. */
async function searchConversations(term: string) {
  const people = await sb.from('contacts').select('id').or(`name.ilike.%${term}%,username.ilike.%${term}%`).limit(50)
  if (people.error) return { data: null, error: people.error }
  return sb.from('conversations').select(SELECT).in('contact_id', (people.data ?? []).map((p) => p.id)).order('last_message_at', { ascending: false }).limit(50)
}

const PAGE = 50

type Sort = 'newest' | 'oldest' | 'unread'
const SORTS: { value: Sort; label: string }[] = [
  { value: 'newest', label: 'Newest' },
  { value: 'oldest', label: 'Oldest' },
  { value: 'unread', label: 'Most unread' },
]
const ORDER: Record<Sort, (a: Conversation, b: Conversation) => number> = {
  newest: (a, b) => Date.parse(b.last_message_at) - Date.parse(a.last_message_at),
  oldest: (a, b) => Date.parse(a.last_message_at) - Date.parse(b.last_message_at),
  unread: (a, b) => b.unread - a.unread || Date.parse(b.last_message_at) - Date.parse(a.last_message_at),
}

/** What narrows the list beyond the tab. Empty strings mean "any". */
interface Filters { unread: boolean; assignee: string; bot: string; tags: string[]; match: 'any' | 'all' }
const NO_FILTERS: Filters = { unread: false, assignee: '', bot: '', tags: [], match: 'any' }

/** With tags picked, only chats whose contact has them come back: any one of them, or all of them. */
function tagged(f: Filters) {
  if (f.match === 'any' || f.tags.length < 2) return '*, contact:contacts!inner(*, tags(*), tagged:contact_tags!inner(tag_id)), bot:bots(id, name, ai_mode)'
  const each = f.tags.map((_, i) => `t${i}:contact_tags!inner(tag_id)`).join(', ')
  return `*, contact:contacts!inner(*, tags(*), ${each}), bot:bots(id, name, ai_mode)`
}

function listConversations(tab: Tab, me: string, limit: number, sort: Sort, f: Filters) {
  let q = sb.from('conversations').select<string, Conversation>(f.tags.length ? tagged(f) : SELECT)
  q = sort === 'unread'
    ? q.order('unread', { ascending: false }).order('last_message_at', { ascending: false })
    : q.order('last_message_at', { ascending: sort === 'oldest' })
  q = q.limit(limit)
  if (tab === 'closed') q = q.eq('status', 'closed')
  else q = q.neq('status', 'closed')
  if (tab === 'mine') q = q.eq('assignee_id', me)
  else if (f.assignee === 'none') q = q.is('assignee_id', null)
  else if (f.assignee) q = q.eq('assignee_id', f.assignee)
  if (f.unread) q = q.gt('unread', 0)
  if (f.bot) q = q.eq('bot_id', f.bot)
  if (f.tags.length === 1 || (f.tags.length > 1 && f.match === 'any')) q = q.in('contact.tagged.tag_id', f.tags)
  else f.tags.forEach((id, i) => { q = q.eq(`contact.t${i}.tag_id`, id) })
  return q
}

/** Which chats the list shows, so a live change can move a chat in or out of the list without reloading it. */
function fits(c: Conversation, tab: Tab, me: string, f: Filters) {
  if (tab === 'closed' ? c.status !== 'closed' : c.status === 'closed') return false
  if (tab === 'mine' && c.assignee_id !== me) return false
  if (tab !== 'mine' && f.assignee === 'none' && c.assignee_id) return false
  if (tab !== 'mine' && f.assignee && f.assignee !== 'none' && c.assignee_id !== f.assignee) return false
  if (f.unread && !c.unread) return false
  if (f.bot && c.bot_id !== f.bot) return false
  // A chat that just arrived has no contact attached yet; let the database decide.
  if (f.tags.length && c.contact) {
    const has = (id: string) => Boolean(c.contact?.tags?.some((t) => t.id === id))
    if (f.match === 'all' ? !f.tags.every(has) : !f.tags.some(has)) return false
  }
  return true
}

function useSavedSort(): [Sort, (s: Sort) => void] {
  const [sort, setSort] = useState<Sort>(() => {
    const saved = localStorage.getItem('inbox-sort')
    return SORTS.some((s) => s.value === saved) ? (saved as Sort) : 'newest'
  })
  return [sort, (s) => { setSort(s); localStorage.setItem('inbox-sort', s) }]
}

export default function Inbox() {
  const { id } = useParams()
  const navigate = useNavigate()
  const me = useMe()
  const [tab, setTab] = useState<Tab>('open')
  const [search, setSearch] = useState('')
  // The customer's details sit beside the chat when there is room, and open over it when there is not.
  const wide = useMedia('(width >= 80rem)')
  const [beside, setBeside] = useState(true)
  const [over, setOver] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  const [sort, setSort] = useSavedSort()
  const [filters, setFilters] = useState<Filters>(NO_FILTERS)
  const term = safeTerm(search)
  const view = (change: () => void) => { change(); setLimit(PAGE) }

  const bots = useBots()
  const manyBots = (bots.data?.length ?? 0) > 1
  const searching = term.length > 1
  const viewKey = JSON.stringify([tab, term, sort, filters])
  const list = useQ<Conversation[]>([TABLES, 'list', viewKey, limit], () => (searching ? searchConversations(term) : listConversations(tab, me.id, limit, sort, filters)), {
    // While "Show more" loads, keep the chats already shown (but never show another view's chats).
    placeholderData: (prev, prevQuery) => (prevQuery?.queryKey[2] === viewKey ? prev : undefined),
    meta: {
      live: {
        belongs: (c: Conversation) => searching || fits(c, tab, me.id, filters),
        order: searching ? ORDER.newest : ORDER[sort],
      } satisfies Live<Conversation>,
    },
  })
  const current = useQ<Conversation | null>([TABLES, 'one', id], () => sb.from('conversations').select(SELECT).eq('id', id!).maybeSingle(), {
    enabled: Boolean(id),
    meta: { live: {} },
  })
  const more = !searching && (list.data?.length ?? 0) >= limit
  const conversation = id ? current.data ?? null : null

  // Opening a conversation (or receiving a message while it is open) marks it as read.
  const unread = conversation?.unread ?? 0
  useEffect(() => {
    if (id && unread > 0) run(sb.from('conversations').update({ unread: 0 }).eq('id', id))
  }, [id, unread])


  return (
    <div className="flex h-full min-w-0">
      <div className={cx('flex w-[340px] shrink-0 flex-col border-r border-line max-lg:w-full max-lg:border-r-0', id && 'max-lg:hidden')}>
        <header className="flex h-[76px] shrink-0 items-center justify-between pr-4 pl-6 max-lg:h-[60px] max-lg:pl-4">
          <h1 className="text-[21px] font-medium tracking-[-0.03em]">Inbox</h1>
          <Segmented value={tab} onChange={(t) => view(() => setTab(t))} options={TABS} />
        </header>
        <div className="mx-4 mb-2 flex shrink-0 items-center gap-2">
          <label className="flex h-10 min-w-0 flex-1 items-center gap-2.5 rounded-xl border border-line bg-ink/[0.03] px-3.5 text-muted max-lg:h-11 focus-within:border-line-strong">
            <Search size={15} strokeWidth={1.8} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" className="h-full min-w-0 flex-1 bg-transparent text-fg" />
          </label>
          <ViewMenu
            tab={tab}
            sort={sort}
            filters={filters}
            onSort={(s) => view(() => setSort(s))}
            onFilters={(f) => view(() => setFilters(f))}
            showBots={manyBots}
          />
        </div>
        {!searching && <ActiveFilters filters={filters} sort={sort} tab={tab} onFilters={(f) => view(() => setFilters(f))} onSort={(s) => view(() => setSort(s))} />}
        {searching && (sort !== 'newest' || activeCount(filters, tab) > 0) && <div className="mx-5 mb-2 text-[12px] text-faint">Search looks at every chat, newest first</div>}
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {list.isLoading ? <Spinner /> : list.data?.map((c) => (
            <button
              key={c.id}
              onClick={() => navigate(`/inbox/${c.id}`)}
              className={cx('flex h-[68px] w-full items-center gap-3 rounded-2xl px-3 text-left transition-colors max-lg:h-[72px] max-lg:px-2 max-lg:active:bg-ink/[0.05]', c.id === id ? 'bg-ink/[0.07]' : 'hover:bg-ink/[0.035]')}
            >
              <Avatar name={contactName(c.contact)} size={40} />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-2">
                  <span className="truncate font-medium">{contactName(c.contact)}</span>
                  {manyBots && <span className="shrink-0 text-[12px] text-faint">{c.bot?.name}</span>}
                  <span className="ml-auto shrink-0 text-[12px] text-faint tabular-nums">{shortTime(c.last_message_at)}</span>
                </div>
                <div className="mt-0.5 flex items-center gap-2">
                  <span className={cx('truncate text-[13px]', c.unread ? 'text-fg/90' : 'text-muted')}>{c.last_message_preview || ' '}</span>
                  {c.unread > 0 && <span className="ml-auto size-2 shrink-0 rounded-full bg-fg" />}
                </div>
              </div>
            </button>
          ))}
          {list.data?.length === 0 && (
            <div className="px-3 py-10 text-center text-muted">
              {!searching && activeCount(filters, tab) > 0 ? (
                <>No chats match these filters<br /><button onClick={() => view(() => setFilters(NO_FILTERS))} className="mt-2 text-[13px] text-fg underline-offset-4 hover:underline">Clear filters</button></>
              ) : 'No conversations'}
            </div>
          )}
          {more && (
            <button
              onClick={() => setLimit((n) => n + PAGE)}
              disabled={list.isFetching}
              className="mt-1 flex h-10 w-full items-center justify-center rounded-2xl text-[13px] text-muted transition-colors hover:bg-ink/[0.035] hover:text-fg disabled:opacity-50"
            >
              {list.isFetching ? 'Loading…' : 'Show more'}
            </button>
          )}
        </div>
      </div>

      {conversation ? (
        <>
          <Chat key={conversation.id} conversation={conversation} details={wide ? beside : over} onToggleDetails={() => (wide ? setBeside((d) => !d) : setOver(true))} />
          {wide && beside && conversation.contact && <DetailsPanel conversation={conversation} contact={conversation.contact} />}
          {!wide && over && conversation.contact && (
            <Sheet title="Customer" width={380} onClose={() => setOver(false)}><Details conversation={conversation} contact={conversation.contact} /></Sheet>
          )}
        </>
      ) : (
        <div className={cx('min-w-0 flex-1', !id && 'max-lg:hidden')}>
          {id && current.isLoading ? <Spinner /> : bots.data?.length === 0 ? (
            <Empty action={<Button variant="primary" onClick={() => navigate('/bots')}>Connect a Telegram bot</Button>}>No bot connected</Empty>
          ) : (
            <Empty action={id && <Button onClick={() => navigate('/inbox')}>Back to Inbox</Button>}>{id ? 'This chat was not found' : 'Select a conversation'}</Empty>
          )}
        </div>
      )}
    </div>
  )
}

/** The sort and filter panel, opened from the button beside search. */
function ViewMenu({ tab, sort, filters: f, onSort, onFilters, showBots }: {
  tab: Tab; sort: Sort; filters: Filters; onSort: (s: Sort) => void; onFilters: (f: Filters) => void; showBots: boolean
}) {
  const { team } = useTeam()
  const bots = useBots().data ?? []
  const { tags, groupOf } = useTagBook()
  const count = activeCount(f, tab) + (sort !== 'newest' ? 1 : 0)
  const set = (patch: Partial<Filters>) => onFilters({ ...f, ...patch })

  return (
    <Menu
      className="!max-h-[min(640px,calc(100vh-180px))]"
      trigger={
        <button
          aria-label="Sort and filter"
          className={cx('relative flex size-10 shrink-0 items-center justify-center rounded-xl border transition-colors max-lg:size-11', count ? 'border-line-strong bg-ink/[0.07] text-fg' : 'border-line bg-ink/[0.03] text-muted hover:text-fg')}
        >
          <SlidersHorizontal size={15} strokeWidth={1.8} />
          {count > 0 && <span className="absolute -top-1.5 -right-1.5 flex size-[18px] items-center justify-center rounded-full bg-fg text-[10.5px] font-medium text-panel tabular-nums">{count}</span>}
        </button>
      }
    >
      {() => (
        <div className="w-72 space-y-3.5 p-2.5 max-lg:w-full max-lg:space-y-5 max-lg:px-3">
          <Field label="Sort">
            <Segmented value={sort} onChange={onSort} options={SORTS} />
          </Field>
          <label className="flex cursor-pointer items-center justify-between">
            <span className="text-[13.5px]">Unread only</span>
            <Toggle on={f.unread} onChange={(unread) => set({ unread })} />
          </label>
          {tab !== 'mine' && (
            <Field label="Assigned to">
              <Select value={f.assignee} onChange={(e) => set({ assignee: e.target.value })} className="!h-9">
                <option value="">Anyone</option>
                <option value="none">Unassigned</option>
                {team.filter((p) => p.role !== 'creator').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </Field>
          )}
          {tags.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex h-7 items-center justify-between">
                <span className="text-[12px] text-muted">Tags</span>
                {f.tags.length > 1 && (
                  <Segmented value={f.match} onChange={(match) => set({ match })} options={[{ value: 'any', label: 'Any' }, { value: 'all', label: 'All' }]} />
                )}
              </div>
              <div className="flex max-h-40 flex-wrap gap-1.5 overflow-y-auto max-lg:max-h-none max-lg:gap-2">
                {tags.map((t) => {
                  const on = f.tags.includes(t.id)
                  return (
                    <button
                      key={t.id}
                      aria-pressed={on}
                      onClick={() => set({ tags: on ? f.tags.filter((id) => id !== t.id) : [...f.tags, t.id] })}
                      className={cx(
                        'inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12px] transition-colors max-lg:h-9 max-lg:px-3.5 max-lg:text-[13px]',
                        on ? 'border-line-strong bg-ink/[0.1] text-fg' : 'border-line text-muted hover:border-line-strong hover:text-fg',
                      )}
                    >
                      <Swatch tone={t.color} />
                      {groupOf(t) ? `${groupOf(t)!.name} · ${t.name}` : t.name}
                      {on && <Check size={12} strokeWidth={2.2} />}
                    </button>
                  )
                })}
              </div>
              {f.tags.length > 1 && <div className="text-[11.5px] text-faint">{f.match === 'all' ? 'Chats with every picked tag' : 'Chats with at least one picked tag'}</div>}
            </div>
          )}
          {showBots && (
            <Field label="Bot">
              <Select value={f.bot} onChange={(e) => set({ bot: e.target.value })} className="!h-9">
                <option value="">Any bot</option>
                {bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </Select>
            </Field>
          )}
          {count > 0 && (
            <button onClick={() => { onFilters(NO_FILTERS); onSort('newest') }} className="w-full pt-1 text-center text-[12.5px] text-muted transition-colors hover:text-fg">
              Reset
            </button>
          )}
        </div>
      )}
    </Menu>
  )
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="text-[12px] text-muted">{label}</div>
      {children}
    </div>
  )
}

const activeCount = (f: Filters, tab: Tab) => [f.unread, tab !== 'mine' && f.assignee, f.bot].filter(Boolean).length + f.tags.length

/** What is narrowing the list right now, each removable in one click, so chats never seem to go missing. */
function ActiveFilters({ filters: f, sort, tab, onFilters, onSort }: { filters: Filters; sort: Sort; tab: Tab; onFilters: (f: Filters) => void; onSort: (s: Sort) => void }) {
  const { byId: person } = useTeam()
  const bots = useBots().data ?? []
  const { byId: tag, groupOf } = useTagBook()
  const chips: { key: string; label: ReactNode; clear: () => void }[] = []
  if (sort !== 'newest') chips.push({ key: 'sort', label: sort === 'oldest' ? 'Oldest first' : 'Most unread first', clear: () => onSort('newest') })
  if (f.unread) chips.push({ key: 'unread', label: 'Unread', clear: () => onFilters({ ...f, unread: false }) })
  if (f.assignee && tab !== 'mine') chips.push({ key: 'who', label: f.assignee === 'none' ? 'Unassigned' : person(f.assignee)?.name ?? 'Teammate', clear: () => onFilters({ ...f, assignee: '' }) })
  if (f.tags.length > 1 && f.match === 'all') chips.push({ key: 'all', label: 'Has all tags', clear: () => onFilters({ ...f, match: 'any' }) })
  for (const id of f.tags) {
    const t = tag(id)
    chips.push({
      key: `tag:${id}`,
      label: <><Swatch tone={t?.color ?? 'gray'} />{t ? (groupOf(t) ? `${groupOf(t)!.name} · ${t.name}` : t.name) : 'Tag'}</>,
      clear: () => onFilters({ ...f, tags: f.tags.filter((x) => x !== id) }),
    })
  }
  if (f.bot) chips.push({ key: 'bot', label: bots.find((b) => b.id === f.bot)?.name ?? 'Bot', clear: () => onFilters({ ...f, bot: '' }) })
  if (!chips.length) return null
  return (
    <div className="mx-4 mb-2 flex flex-wrap gap-1.5">
      {chips.map((c) => (
        <button
          key={c.key}
          onClick={c.clear}
          aria-label="Remove filter"
          className="group inline-flex h-7 items-center gap-1.5 rounded-full border border-line-strong bg-ink/[0.05] pr-2 pl-2.5 text-[12px] max-lg:h-8 transition-colors hover:bg-ink/[0.09]"
        >
          {c.label}
          <X size={12} strokeWidth={2} className="text-muted group-hover:text-fg" />
        </button>
      ))}
    </div>
  )
}
