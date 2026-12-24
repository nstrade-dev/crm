import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  BarChart3, BookOpen, Bot, BotMessageSquare, CalendarDays, ClipboardList, Menu as MenuIcon, ShieldCheck, SmilePlus, Signpost, Link2, Radar, SlidersHorizontal, Clapperboard, Inbox, LayoutGrid, MessagesSquare, LogOut, Moon, Search, Settings, Sun, Ticket, TrendingUp, UserRound, Users, Workflow, Zap, type LucideIcon,
} from 'lucide-react'
import { can, useMe } from '@/lib/auth'
import { BRAND } from '@/lib/brand'
import { sb, useEngine, useLiveSync, useQ } from '@/lib/data'
import { usePhone } from '@/lib/screen'
import { setTheme, useTheme } from '@/lib/theme'
import { useToasts } from '@/lib/toast'
import type { Live } from '@/lib/live'
import type { Contact, Conversation, Project, Role } from '@/lib/types'
import { cx } from '@/lib/util'
import { Avatar, BottomSheet, Dot, Kbd, Menu, MenuDivider, MenuItem } from '@/ui'

interface NavItem { to: string; label: string; icon: LucideIcon; end?: boolean }

// The product is a few dashboards that share one frame. Each has its own sidebar.
type Area = 'crm' | 'tracking' | 'content' | 'bot'
const AREAS: { id: Area; label: string; home: string; icon: LucideIcon }[] = [
  { id: 'crm', label: 'CRM', home: '/inbox', icon: MessagesSquare },
  { id: 'tracking', label: 'Tracking', home: '/tracking', icon: Radar },
  { id: 'content', label: 'Content', home: '/content', icon: Clapperboard },
  { id: 'bot', label: 'Bot', home: '/bot/reaction', icon: BotMessageSquare },
]

// Groups are separated by a hairline, like the reference.
const CRM_NAV: NavItem[][] = [
  [
    { to: '/inbox', label: 'Inbox', icon: Inbox },
    { to: '/contacts', label: 'Contacts', icon: Users },
    { to: '/calendar', label: 'Calendar', icon: CalendarDays },
    { to: '/tickets', label: 'Tickets', icon: Ticket },
  ],
  [
    { to: '/automation', label: 'Automation', icon: Zap },
    { to: '/knowledge', label: 'Knowledge', icon: BookOpen },
    { to: '/bots', label: 'Bots', icon: Bot },
    { to: '/analytics', label: 'Analytics', icon: BarChart3 },
  ],
]
const TRACKING_NAV: NavItem[] = [
  { to: '/tracking', label: 'Links', icon: Link2, end: true },
  { to: '/tracking/sources', label: 'Sources', icon: Signpost },
  { to: '/tracking/analytics', label: 'Analytics', icon: BarChart3 },
]
const TRACKING_SETUP: NavItem = { to: '/tracking/setup', label: 'Setup', icon: SlidersHorizontal }
const CONTENT_NAV: NavItem[] = [
  { to: '/content', label: 'Brands', icon: LayoutGrid, end: true },
  { to: '/content/insights', label: 'Insights', icon: TrendingUp },
]
// Owner only: the business's own Telegram accounts.
const BOT_NAV: NavItem[] = [
  { to: '/bot/reaction', label: 'Reaction', icon: SmilePlus },
  { to: '/bot/security', label: 'Security', icon: ShieldCheck },
]
// Not tied to either dashboard; owner only.
const SHARED_NAV: NavItem[] = [
  { to: '/workflows', label: 'Workflows', icon: Workflow },
  { to: '/settings', label: 'Settings', icon: Settings },
]

// The tabs at the bottom of a phone: what the team opens all day. Everything else is one tap further, under More.
const PHONE_TABS: NavItem[] = [
  { to: '/inbox', label: 'Inbox', icon: Inbox },
  { to: '/contacts', label: 'Contacts', icon: Users },
  { to: '/calendar', label: 'Calendar', icon: CalendarDays },
  { to: '/analytics?tab=daily', label: 'Report', icon: ClipboardList },
]
const ROLE_LABEL: Record<Role, string> = { owner: 'Owner', admin: 'Admin', agent: 'Agent', creator: 'Creator' }

/** Reading one chat or document takes the whole phone screen, with a back arrow instead of the tabs. */
const isReading = (pathname: string, search: string) =>
  /^\/inbox\/./.test(pathname) || (/^\/calendar\/./.test(pathname) && new URLSearchParams(search).has('c')) || (pathname === '/knowledge' && new URLSearchParams(search).has('d'))

function areaOf(pathname: string): Area | null {
  if (/^\/bot(\/|$)/.test(pathname)) return 'bot'
  if (pathname.startsWith('/content')) return 'content'
  if (pathname.startsWith('/tracking')) return 'tracking'
  if (CRM_NAV.flat().some((i) => pathname.startsWith(i.to))) return 'crm'
  return null
}

function NavRow({ to, label, lead, end, badge }: { to: string; label: string; lead: ReactNode; end?: boolean; badge?: number }) {
  return (
    <NavLink
      to={to}
      end={end}
      className={({ isActive }) =>
        cx(
          'flex h-[42px] items-center gap-3 rounded-[14px] border px-3 text-[14.5px] font-medium tracking-[-0.02em] transition-colors',
          isActive ? 'border-line-strong bg-ink/[0.07]' : 'border-transparent text-fg/90 hover:bg-ink/[0.04]',
        )
      }
    >
      <span className="flex w-[19px] shrink-0 justify-center">{lead}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {badge ? <span className="text-[12.5px] text-muted tabular-nums">{badge}</span> : null}
    </NavLink>
  )
}

const PageRow = ({ item, badge }: { item: NavItem; badge?: number }) => (
  <NavRow to={item.to} label={item.label} end={item.end} badge={badge} lead={<item.icon size={19} strokeWidth={1.5} />} />
)

export function Shell() {
  const me = useMe()
  const { online } = useEngine()
  const theme = useTheme()
  const navigate = useNavigate()
  const { pathname, search } = useLocation()
  const phone = usePhone()
  const [palette, setPalette] = useState(false)
  useLiveSync(true)

  // Which dashboard is showing. Shared pages (Workflows, Settings) keep whichever one you came from.
  const areas = AREAS.filter((a) => (a.id === 'content' ? can.content(me.role) : a.id === 'bot' ? can.owner(me.role) : can.crm(me.role)))
  const trackingNav = can.owner(me.role) ? [...TRACKING_NAV, TRACKING_SETUP] : TRACKING_NAV
  const here = areaOf(pathname)
  const [last, setLast] = useState<Area | null>(() => localStorage.getItem('area') as Area | null)
  useEffect(() => {
    if (!here) return
    setLast(here)
    localStorage.setItem('area', here)
  }, [here])
  const area = here ?? areas.find((a) => a.id === last)?.id ?? areas[0].id

  type Unread = Pick<Conversation, 'id' | 'unread' | 'status'>
  const unread = useQ<Unread[]>(['conversations', 'unread'], () => sb.from('conversations').select('id, unread, status').gt('unread', 0).neq('status', 'closed'), {
    enabled: can.crm(me.role),
    meta: { live: { belongs: (c: Unread) => c.unread > 0 && c.status !== 'closed', complete: true } satisfies Live<Unread> },
  })
  const brands = useQ<Pick<Project, 'id' | 'slug' | 'name' | 'design'>[]>(
    ['projects', 'nav'],
    () => sb.from('projects').select('id, slug, name, design').eq('archived', false).order('created_at'),
    { enabled: area === 'content' },
  )

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPalette((p) => !p)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const shared = can.owner(me.role) ? SHARED_NAV : []
  const everyPage = [...(can.crm(me.role) ? [...CRM_NAV.flat(), ...trackingNav] : []), ...(can.content(me.role) ? CONTENT_NAV : []), ...(can.owner(me.role) ? BOT_NAV : []), ...shared]

  const logo = (
    // Same 42px slot as the buttons below it, so the mark lines up with them when the rail is narrow or wide.
    <div className="flex size-[42px] shrink-0 items-center justify-center">
      <img src={BRAND.logo} alt={BRAND.name} width={28} height={28} draggable={false} className="size-7 select-none" />
    </div>
  )
  const railLabel = 'font-medium tracking-[-0.02em] whitespace-nowrap opacity-0 transition-opacity duration-150 group-hover/rail:opacity-100 group-has-[:focus-visible]/rail:opacity-100'

  if (phone) {
    const reading = isReading(pathname, search)
    // Inside Tracking, Content and Bot, that area's pages sit in a strip on top; the bottom tabs stay the same everywhere.
    const strip = !can.crm(me.role) || pathname === '/account' || shared.some((i) => pathname.startsWith(i.to)) ? [] : area === 'tracking' ? trackingNav : area === 'content' ? CONTENT_NAV : area === 'bot' ? BOT_NAV : []
    return (
      <div className="flex h-full flex-col bg-panel pt-[env(safe-area-inset-top)]">
        {!reading && strip.length > 0 && (
          <nav className="no-scrollbar flex shrink-0 gap-1 overflow-x-auto border-b border-line px-3 py-2">
            {strip.map((i) => (
              <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => cx('flex h-9 shrink-0 items-center gap-2 rounded-full px-3.5 text-[13.5px] font-medium', isActive ? 'bg-ink/[0.09]' : 'text-muted')}>
                <i.icon size={15} strokeWidth={1.7} />{i.label}
              </NavLink>
            ))}
          </nav>
        )}
        <main className="min-h-0 flex-1 overflow-hidden"><Outlet /></main>
        {!reading && (
          <PhoneTabs
            role={me.role}
            name={me.name}
            online={online}
            unread={unread.data?.length ?? 0}
            areas={areas}
            shared={shared}
            onSearch={() => setPalette(true)}
          />
        )}
        {palette && <Palette items={everyPage} onClose={() => setPalette(false)} searchContacts={can.crm(me.role)} />}
        <Toasts />
      </div>
    )
  }

  return (
    <div className="frame-glow flex h-full">
      {areas.length > 1 && (
        // The dashboard picker: a slim rail that widens on hover to show names. It floats over the sidebar
        // while open, so nothing on the page shifts.
        <div className="group/rail relative z-20 w-[60px] shrink-0">
          <div className={cx(
            'absolute inset-y-0 left-0 flex w-[60px] flex-col gap-1 overflow-hidden border-r border-line px-[9px] pt-4 transition-[width,background-color,box-shadow] duration-200 ease-out group-hover/rail:delay-100',
            'group-hover/rail:w-[188px] group-hover/rail:border-line-strong group-hover/rail:bg-frame group-hover/rail:shadow-2xl',
            'group-has-[:focus-visible]/rail:w-[188px] group-has-[:focus-visible]/rail:border-line-strong group-has-[:focus-visible]/rail:bg-frame',
          )}>
            <div className="mb-4 flex items-center gap-3">
              {logo}
              <span className={cx(railLabel, 'text-[16px]')}>{BRAND.name}</span>
            </div>
            {areas.map((a) => (
              <button
                key={a.id}
                aria-label={a.label}
                aria-current={a.id === area}
                onClick={() => a.id !== area && navigate(a.home)}
                className={cx(
                  'flex h-[42px] w-full shrink-0 items-center overflow-hidden rounded-[14px] border text-left transition-colors',
                  a.id === area ? 'border-line-strong bg-ink/[0.07]' : 'border-transparent text-muted hover:bg-ink/[0.04] hover:text-fg',
                )}
              >
                <span className="flex size-[40px] shrink-0 items-center justify-center"><a.icon size={19} strokeWidth={1.5} /></span>
                <span className={cx(railLabel, 'text-[14.5px]')}>{a.label}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      <aside className="flex w-[268px] shrink-0 flex-col px-4 pt-4 pb-3">
        <div className="flex items-center gap-2.5">
          {areas.length < 2 && logo}
          <button
            onClick={() => setPalette(true)}
            className="flex h-[42px] min-w-0 flex-1 items-center gap-2.5 rounded-[14px] border border-line-strong bg-ink/[0.06] pr-1.5 pl-1.5 text-muted transition-colors hover:bg-ink/[0.09]"
          >
            <span className="flex size-[30px] items-center justify-center rounded-[9px] bg-key text-fg"><Search size={15} strokeWidth={2} /></span>
            <span className="flex-1 text-left text-[14px]">Search</span>
            <Kbd>⌘</Kbd>
            <Kbd>K</Kbd>
          </button>
        </div>

        <nav className="mt-3 flex-1 overflow-y-auto">
          {area === 'crm' && CRM_NAV.map((group, i) => (
            <div key={i} className={cx('space-y-0.5 py-3', i > 0 && 'border-t border-line')}>
              {group.map((item) => <PageRow key={item.to} item={item} badge={item.to === '/inbox' ? unread.data?.length : undefined} />)}
            </div>
          ))}
          {area === 'bot' && (
            <div className="space-y-0.5 py-3">
              {BOT_NAV.map((item) => <PageRow key={item.to} item={item} />)}
            </div>
          )}
          {area === 'tracking' && (
            <div className="space-y-0.5 py-3">
              {trackingNav.map((item) => <PageRow key={item.to} item={item} />)}
            </div>
          )}
          {area === 'content' && (
            <>
              <div className="space-y-0.5 py-3">
                {CONTENT_NAV.map((item) => <PageRow key={item.to} item={item} />)}
              </div>
              {Boolean(brands.data?.length) && (
                <div className="space-y-0.5 border-t border-line py-3">
                  {brands.data!.map((b) => (
                    <NavRow
                      key={b.id}
                      to={`/content/${b.slug}`}
                      label={b.name}
                      lead={<span className="size-[9px] rounded-full border border-line-strong" style={{ background: b.design.colors?.accent }} />}
                    />
                  ))}
                </div>
              )}
            </>
          )}
        </nav>

        <div className="space-y-0.5 border-t border-line pt-3">
          {shared.map((item) => <PageRow key={item.to} item={item} />)}
          <Menu align="left" side="top" trigger={
            <button className="flex h-[46px] w-[236px] items-center gap-3 rounded-[14px] px-2.5 text-left transition-colors hover:bg-ink/[0.04]">
              <Avatar name={me.name} size={28} />
              <span className="min-w-0 flex-1 truncate text-[14px] font-medium tracking-[-0.02em]">{me.name}</span>
              <span title={online ? 'Engine online' : 'Engine offline'}><Dot tone={online ? 'green' : 'red'} /></span>
            </button>
          }>
            {(close) => (
              <>
                <MenuItem icon={UserRound} onClick={() => { navigate('/account'); close() }}>Account</MenuItem>
                <MenuItem icon={theme === 'dark' ? Sun : Moon} onClick={() => { setTheme(theme === 'dark' ? 'light' : 'dark'); close() }}>
                  {theme === 'dark' ? 'Light mode' : 'Dark mode'}
                </MenuItem>
                <MenuItem icon={LogOut} onClick={() => sb.auth.signOut()}>Sign out</MenuItem>
              </>
            )}
          </Menu>
        </div>
      </aside>

      <main className="mt-3 min-w-0 flex-1 overflow-hidden rounded-tl-[28px] border-t border-l border-line-strong bg-panel">
        <Outlet />
      </main>

      {palette && <Palette items={everyPage} onClose={() => setPalette(false)} searchContacts={can.crm(me.role)} />}
      <Toasts />
    </div>
  )
}

/** The phone's bottom bar, and the More sheet with every other page and the account. */
function PhoneTabs({ role, name, online, unread, areas, shared, onSearch }: {
  role: Role; name: string; online: boolean; unread: number; areas: typeof AREAS; shared: NavItem[]; onSearch: () => void
}) {
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const theme = useTheme()
  const [more, setMore] = useState(false)
  const tabs = can.crm(role) ? PHONE_TABS : CONTENT_NAV
  const path = (i: NavItem) => i.to.split('?')[0]
  const isOn = (i: NavItem) => (i.end ? pathname === path(i) : pathname.startsWith(path(i)))
  const onTab = tabs.some(isOn)

  const tiles: NavItem[] = can.crm(role) ? [
    ...CRM_NAV.flat().filter((i) => !tabs.some((t) => path(t) === i.to)),
    ...areas.filter((a) => a.id !== 'crm').map((a) => ({ to: a.home, label: a.id === 'bot' ? 'Reaction' : a.label, icon: a.icon })),
    ...shared,
  ] : []
  const go = (to: string) => { setMore(false); navigate(to) }

  const item = 'flex min-w-0 flex-1 flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors'
  return (
    <>
      <nav className="keyboard:hidden shrink-0 border-t border-line bg-frame pb-[env(safe-area-inset-bottom)]">
        <div className="flex h-14">
          {tabs.map((t) => (
            <button key={t.to} aria-current={isOn(t) ? 'page' : undefined} onClick={() => navigate(t.to)} className={cx(item, isOn(t) ? 'text-fg' : 'text-muted')}>
              <span className="relative">
                <t.icon size={21} strokeWidth={isOn(t) ? 2 : 1.6} />
                {t.to === '/inbox' && unread > 0 && (
                  <span className="absolute -top-1.5 left-3 flex h-[17px] min-w-[17px] items-center justify-center rounded-full border-2 border-frame bg-fg px-1 text-[10px] text-panel tabular-nums">{unread > 99 ? '99+' : unread}</span>
                )}
              </span>
              {t.label}
            </button>
          ))}
          <button aria-expanded={more} onClick={() => setMore(true)} className={cx(item, more || !onTab ? 'text-fg' : 'text-muted')}>
            <MenuIcon size={21} strokeWidth={onTab ? 1.6 : 2} />
            More
          </button>
        </div>
      </nav>

      {more && (
        <BottomSheet onClose={() => setMore(false)}>
          {tiles.length > 0 && (
            <>
              <div className="grid grid-cols-4 gap-1 pt-1 pb-2">
                {tiles.map((t) => {
                  const on = pathname.startsWith(t.to.replace(/\/reaction$/, ''))
                  return (
                    <button key={t.to} onClick={() => go(t.to)} className={cx('flex h-[76px] min-w-0 flex-col items-center justify-center gap-2 rounded-2xl text-[12px] active:bg-ink/[0.07]', on && 'bg-ink/[0.07]')}>
                      <t.icon size={21} strokeWidth={1.6} />
                      <span className="max-w-full truncate">{t.label}</span>
                    </button>
                  )
                })}
              </div>
              <MenuDivider />
            </>
          )}
          <div className="flex items-center gap-3 px-3 py-2.5">
            <Avatar name={name} size={36} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-medium">{name}</div>
              <div className="flex items-center gap-1.5 text-[12.5px] text-muted">{ROLE_LABEL[role]} · <Dot tone={online ? 'green' : 'red'} /> {online ? 'Engine online' : 'Engine offline'}</div>
            </div>
          </div>
          <MenuItem icon={Search} onClick={() => { setMore(false); onSearch() }}>Search</MenuItem>
          <MenuItem icon={UserRound} onClick={() => go('/account')}>Account</MenuItem>
          <MenuItem icon={theme === 'dark' ? Sun : Moon} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</MenuItem>
          <MenuItem icon={LogOut} onClick={() => sb.auth.signOut()}>Sign out</MenuItem>
        </BottomSheet>
      )}
    </>
  )
}

/** ⌘K: jump to a page or straight to a customer. */
function Palette({ items, onClose, searchContacts }: { items: NavItem[]; onClose: () => void; searchContacts: boolean }) {
  const navigate = useNavigate()
  const [q, setQ] = useState('')
  const [index, setIndex] = useState(0)
  const term = q.trim()

  const contacts = useQ<Pick<Contact, 'id' | 'name' | 'username'>[]>(
    ['contacts', 'palette', term],
    () => sb.from('contacts').select('id, name, username').or(`name.ilike.%${term.replace(/[%,()]/g, '')}%,username.ilike.%${term.replace(/[%,()]/g, '')}%`).limit(6),
    { enabled: searchContacts && term.length > 1 },
  )

  const results = useMemo(() => {
    const pages = items.filter((i) => i.label.toLowerCase().includes(term.toLowerCase())).map((i) => ({ key: i.to, label: i.label, hint: '', icon: i.icon, to: i.to }))
    const people = (term.length > 1 ? contacts.data ?? [] : []).map((c) => ({ key: c.id, label: c.name || c.username || 'Unknown', hint: c.username ? `@${c.username}` : '', icon: Users, to: `/contacts?c=${c.id}` }))
    return [...pages, ...people]
  }, [items, term, contacts.data])

  const go = (to: string) => { navigate(to); onClose() }

  return (
    <div className="animate-fade fixed inset-0 z-50 flex items-start justify-center bg-scrim pt-[18vh] backdrop-blur-sm max-lg:px-3 max-lg:pt-[calc(0.75rem+env(safe-area-inset-top))]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="animate-rise w-full max-w-lg overflow-hidden rounded-[24px] border border-line-strong bg-overlay shadow-2xl">
        <div className="flex h-14 items-center gap-3 border-b border-line px-5">
          <Search size={16} className="text-muted" />
          <input
            autoFocus
            value={q}
            onChange={(e) => { setQ(e.target.value); setIndex(0) }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') onClose()
              if (e.key === 'ArrowDown') { e.preventDefault(); setIndex((i) => Math.min(i + 1, results.length - 1)) }
              if (e.key === 'ArrowUp') { e.preventDefault(); setIndex((i) => Math.max(i - 1, 0)) }
              if (e.key === 'Enter' && results[index]) go(results[index].to)
            }}
            placeholder="Search"
            className="h-full flex-1 bg-transparent text-[15px]"
          />
        </div>
        <div className="max-h-80 overflow-y-auto p-2">
          {results.map((r, i) => (
            <button
              key={r.key}
              onMouseEnter={() => setIndex(i)}
              onClick={() => go(r.to)}
              className={cx('flex h-10 w-full items-center gap-3 rounded-xl px-3 text-left text-[14px] max-lg:h-12', i === index && 'bg-ink/[0.07]')}
            >
              <r.icon size={16} strokeWidth={1.6} className="text-muted" />
              <span className="truncate">{r.label}</span>
              <span className="truncate text-muted">{r.hint}</span>
            </button>
          ))}
          {!results.length && <div className="px-3 py-6 text-center text-muted">Nothing found</div>}
        </div>
      </div>
    </div>
  )
}

function Toasts() {
  const toasts = useToasts()
  return (
    <div className="pointer-events-none fixed right-5 bottom-5 z-[60] flex flex-col items-end gap-2 max-lg:inset-x-4 max-lg:top-[calc(0.75rem+env(safe-area-inset-top))] max-lg:bottom-auto max-lg:items-center">
      {toasts.map((t) => (
        <div key={t.id} className="animate-rise flex max-w-sm items-center gap-2.5 rounded-2xl border border-line-strong bg-overlay px-4 py-3 text-[13.5px] shadow-2xl">
          <Dot tone={t.tone === 'ok' ? 'green' : 'red'} />
          {t.text}
        </div>
      ))}
    </div>
  )
}
