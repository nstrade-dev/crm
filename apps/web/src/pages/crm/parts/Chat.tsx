import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { ArrowLeft, ArrowUp, Check, CircleCheck, Copy, Ellipsis, File as FileIcon, Hand, PanelRight, Paperclip, RotateCcw, Sparkles, UserRound, X, type LucideIcon } from 'lucide-react'
import { keepPreviousData } from '@tanstack/react-query'
import { useMe, useTeam } from '@/lib/auth'
import { run, runJob, sb, unwrap, useQ } from '@/lib/data'
import { dayOf, formatDay, useDayClock } from '@/lib/days'
import type { Live } from '@/lib/live'
import { useBack, useLongPress, usePhone, useTouch } from '@/lib/screen'
import { toast } from '@/lib/toast'
import type { AiMode, ChatMark, Conversation, Media, Message, Template } from '@/lib/types'
import { copyText, cx, fullTime } from '@/lib/util'
import { Avatar, Button, ContextMenu, Menu, MenuDivider, MenuItem, MenuLabel, Spinner } from '@/ui'
import { contactName } from './shared'
import { ResolveDialog, TopicLine, type TopicInfo } from './resolve'
import { Swatch, TagPill, useTagBook } from './tags'

const AI_LABEL: Record<AiMode, string> = { off: 'Off', suggest: 'Suggest', auto: 'Auto' }
const IMAGE_TYPES = ['image', 'photo', 'sticker']

const PAGE = 50
const oldestFirst = (a: Message, b: Message) => Date.parse(a.created_at) - Date.parse(b.created_at)

export function Chat({ conversation: c, details, onToggleDetails }: { conversation: Conversation; details: boolean; onToggleDetails: () => void }) {
  const [limit, setLimit] = useState(PAGE)
  const messages = useQ<Message[]>(['messages', c.id, limit], async () => {
    const res = await sb.from('messages').select().eq('conversation_id', c.id).order('created_at', { ascending: false }).limit(limit)
    return { data: res.data ? [...res.data].reverse() : null, error: res.error }
  }, {
    placeholderData: keepPreviousData,
    // New messages and status changes ("sent", "failed") are added in place; the thread is never reloaded for them.
    meta: { live: { belongs: (m: Message) => m.conversation_id === c.id, complete: true, order: oldestFirst } satisfies Live<Message> },
  })
  const loaded = messages.data ?? []
  const marks = useMarks(c.id)
  const lastMessage = loaded.findLast((m) => m.sender_type !== 'system')
  const [focus, setFocus] = useState<string | null>(null)

  /** Scrolls to a tagged message, loading older messages first when it is further back. */
  async function jumpTo(messageId: string, at: string) {
    if (!loaded.some((m) => m.id === messageId)) {
      const { count } = await sb.from('messages').select('id', { count: 'exact', head: true }).eq('conversation_id', c.id).gte('created_at', at)
      setLimit((n) => Math.max(n, (count ?? 0) + 10))
    }
    setFocus(messageId)
  }

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <Header conversation={c} details={details} onToggleDetails={onToggleDetails} lastMessage={lastMessage} marks={marks} />
      <TagBar marks={marks} messages={loaded} onJump={jumpTo} />
      {messages.isLoading ? <div className="flex-1"><Spinner /></div> : (
        <Thread
          conversationId={c.id}
          messages={loaded}
          marks={marks}
          focus={focus}
          onFocused={() => setFocus(null)}
          earlier={loaded.length >= limit ? { loading: messages.isPlaceholderData, load: () => setLimit((n) => n + PAGE) } : undefined}
        />
      )}
      <Composer conversation={c} />
    </div>
  )
}

function Header({ conversation: c, details, onToggleDetails, lastMessage, marks }: {
  conversation: Conversation; details: boolean; onToggleDetails: () => void; lastMessage?: Message; marks: ChatMark[]
}) {
  const { team, byId } = useTeam()
  const update = (patch: Partial<Conversation>) => run(sb.from('conversations').update(patch).eq('id', c.id))
  const botMode = c.bot?.ai_mode ?? 'off'
  const closed = c.status === 'closed'
  const [resolving, setResolving] = useState(false)
  const back = useBack('/inbox')

  /**
   * Resolving marks the latest message, so reports know exactly where the topic ended; the team names the topic first.
   * Reopening undoes that mark.
   */
  async function toggleClosed() {
    if (closed) {
      const lastClose = marks.filter((k) => k.kind === 'close').at(-1)
      if (lastClose) await run(sb.from('chat_marks').delete().eq('id', lastClose.id))
      return update({ status: 'open' })
    }
    if (!lastMessage) return update({ status: 'closed' })
    if (marks.some((k) => k.kind === 'close' && k.message_id === lastMessage.id)) return update({ status: 'closed' })
    setResolving(true)
  }

  const assignee = byId(c.assignee_id)?.name.split(' ')[0] ?? 'Unassigned'
  const assignTo = (close: () => void) => (
    <>
      <MenuItem active={!c.assignee_id} onClick={() => { update({ assignee_id: null }); close() }}>Unassigned</MenuItem>
      {team.filter((p) => p.active && p.role !== 'creator').map((p) => (
        <MenuItem key={p.id} active={p.id === c.assignee_id} onClick={() => { update({ assignee_id: p.id }); close() }}>
          <Avatar name={p.name} size={22} />
          {p.name}
        </MenuItem>
      ))}
    </>
  )
  const aiModes = (close: () => void) => (
    <>
      <MenuItem active={c.ai_mode === null} onClick={() => { update({ ai_mode: null }); close() }}>
        Bot default <span className="text-muted">{AI_LABEL[botMode]}</span>
      </MenuItem>
      {(Object.keys(AI_LABEL) as AiMode[]).map((m) => (
        <MenuItem key={m} active={c.ai_mode === m} onClick={() => { update({ ai_mode: m }); close() }}>{AI_LABEL[m]}</MenuItem>
      ))}
    </>
  )
  const resolve = <Button icon={closed ? undefined : Check} onClick={toggleClosed}>{closed ? 'Reopen' : 'Resolve'}</Button>
  const dialog = resolving && lastMessage && <ResolveDialog conversationId={c.id} messageId={lastMessage.id} onClose={() => setResolving(false)} />

  // On a phone: back, the customer (tap for details), Resolve, and the rest behind one button.
  if (usePhone()) {
    return (
      <header className="flex h-[60px] shrink-0 items-center gap-1 border-b border-line px-2">
        <Button variant="ghost" icon={ArrowLeft} aria-label="Back" onClick={back} />
        <button onClick={onToggleDetails} aria-label={`About ${contactName(c.contact)}`} className="min-w-0 flex-1 rounded-xl px-1.5 py-1 text-left active:bg-ink/[0.05]">
          <span className="block truncate text-[16px] leading-tight font-medium tracking-[-0.02em]">{contactName(c.contact)}</span>
          <span className="block truncate text-[12.5px] text-muted">{assignee} · AI {AI_LABEL[c.ai_mode ?? botMode].toLowerCase()}</span>
        </button>
        {resolve}
        <Menu trigger={<Button variant="ghost" icon={Ellipsis} aria-label="More" />}>
          {(close) => (
            <>
              <MenuItem icon={UserRound} onClick={() => { close(); onToggleDetails() }}>Customer details</MenuItem>
              <MenuDivider />
              <MenuLabel>Assigned to</MenuLabel>
              {assignTo(close)}
              <MenuDivider />
              <MenuLabel>AI replies</MenuLabel>
              {aiModes(close)}
            </>
          )}
        </Menu>
        {dialog}
      </header>
    )
  }

  return (
    <header className="flex h-[76px] shrink-0 items-center gap-2 border-b border-line pr-4 pl-6">
      <span className="min-w-0 flex-1 truncate text-[16px] font-medium tracking-[-0.02em]">{contactName(c.contact)}</span>
      <Menu trigger={<Button variant="ghost" icon={UserRound}>{assignee}</Button>}>{assignTo}</Menu>
      <Menu trigger={<Button variant="ghost" icon={Sparkles}>{AI_LABEL[c.ai_mode ?? botMode]}</Button>}>{aiModes}</Menu>
      {resolve}
      <Button variant="ghost" icon={PanelRight} aria-label="Details" aria-pressed={details} onClick={onToggleDetails} className={cx(details && '!text-fg')} />
      {dialog}
    </header>
  )
}

/** Under the chat's header: every tagged message in this chat, oldest first. Click one to scroll to it. */
function TagBar({ marks, messages, onJump }: { marks: ChatMark[]; messages: Message[]; onJump: (messageId: string, at: string) => void }) {
  const { byId: tagById } = useTagBook()
  const { tz, shift } = useDayClock()
  const tagged = marks.filter((k) => k.kind === 'tag' && tagById(k.tag_id ?? ''))
  // When each tagged message came in; older ones may not be loaded in the thread yet.
  const ids = [...new Set(tagged.map((k) => k.message_id))].sort()
  const times = useQ<{ id: string; created_at: string }[]>(['chat_marks', 'times', ids.join(',')], () => sb.from('messages').select('id, created_at').in('id', ids), {
    enabled: ids.length > 0,
    staleTime: Infinity,
  })
  const at = (id: string) => messages.find((m) => m.id === id)?.created_at ?? times.data?.find((m) => m.id === id)?.created_at
  if (!tagged.length) return null
  const list = tagged.map((k) => ({ mark: k, tag: tagById(k.tag_id ?? '')!, at: at(k.message_id) })).sort((a, b) => (a.at ?? '').localeCompare(b.at ?? ''))

  return (
    <div className="no-scrollbar flex h-10 shrink-0 items-center gap-1.5 overflow-x-auto border-b border-line px-6 max-lg:h-12 max-lg:px-3">
      {list.map(({ mark: k, tag, at }) => (
        <button
          key={k.id}
          disabled={!at}
          onClick={() => at && onJump(k.message_id, at)}
          title={at ? `Go to the message · ${fullTime(at)}` : undefined}
          className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-full border border-line px-2.5 text-[12px] whitespace-nowrap max-lg:h-8.5 max-lg:px-3 text-muted transition-colors hover:border-line-strong hover:text-fg disabled:opacity-50"
        >
          <Swatch tone={tag.color} />
          <span className="text-fg">{tag.name}</span>
          {/* The day it counts for in reports, which follows the team's day end (22:30 can be the next day). */}
          {at && <span className="text-faint tabular-nums">{formatDay(dayOf(at, tz, shift), { day: 'numeric', month: 'short' })}</span>}
        </button>
      ))}
    </div>
  )
}

/** The marks in one chat, kept live. */
export function useMarks(conversationId: string): ChatMark[] {
  return useQ<ChatMark[]>(['chat_marks', conversationId], () => sb.from('chat_marks').select().eq('conversation_id', conversationId).order('created_at'), {
    meta: { live: { belongs: (k: ChatMark) => k.conversation_id === conversationId, complete: true } satisfies Live<ChatMark> },
  }).data ?? []
}

const HELD_KEY = 'held-a-message'

/** The messages of a chat. Right-click a message (or hold a finger on it) to mark it, unless `readOnly`. */
export function Thread({ conversationId, messages, marks = [], earlier, readOnly, focus, onFocused }: {
  conversationId: string; messages: Message[]; marks?: ChatMark[]; earlier?: { loading: boolean; load: () => void }; readOnly?: boolean
  /** A message to scroll to and highlight briefly, once it is loaded. */
  focus?: string | null; onFocused?: () => void
}) {
  const { byId } = useTeam()
  const [menu, setMenu] = useState<{ x: number; y: number; message: Message } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  // Naming a topic: resolving at a message (from the right-click menu), or renaming one already resolved.
  const [resolving, setResolving] = useState<{ messageId: string; mark?: ChatMark } | null>(null)
  const partialStart = Boolean(earlier)
  const topics = useMemo(() => topicsOf(messages, marks, partialStart), [messages, marks, partialStart])
  const box = useRef<HTMLDivElement>(null)
  const fromBottom = useRef<number | null>(null)
  const first = messages[0]?.id
  const last = messages[messages.length - 1]?.id

  useLayoutEffect(() => {
    box.current?.scrollTo({ top: box.current.scrollHeight })
  }, [last])

  // When the thread gets shorter (the phone's keyboard opens, a reply grows), stay at the newest message.
  const atEnd = useRef(true)
  useEffect(() => {
    const el = box.current
    if (!el) return
    const observer = new ResizeObserver(() => { if (atEnd.current) el.scrollTop = el.scrollHeight })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // Holding a message is invisible, so a phone says it once, until someone has done it.
  const touch = useTouch()
  const [hint, setHint] = useState(() => !localStorage.getItem(HELD_KEY))
  function openMenu(x: number, y: number, message: Message) {
    setMenu({ x, y, message })
    if (!touch || !hint) return
    setHint(false)
    localStorage.setItem(HELD_KEY, '1')
  }

  // Older messages appear above: keep the ones being read exactly where they were.
  useLayoutEffect(() => {
    const el = box.current
    if (!el || fromBottom.current === null) return
    el.scrollTop = el.scrollHeight - fromBottom.current
    fromBottom.current = null
  }, [first])

  // Scroll to the message asked for (from the tag bar) as soon as it is in the thread, and light it up for a moment.
  const [flash, setFlash] = useState<string | null>(null)
  useEffect(() => {
    if (!focus) return
    const el = box.current?.querySelector(`[data-message="${focus}"]`)
    if (!el) return
    el.scrollIntoView({ block: 'center', behavior: 'smooth' })
    setFlash(focus)
    onFocused?.()
  }, [focus, messages, onFocused])
  useEffect(() => {
    if (!flash) return
    const t = setTimeout(() => setFlash(null), 1800)
    return () => clearTimeout(t)
  }, [flash])

  function loadEarlier() {
    if (box.current) fromBottom.current = box.current.scrollHeight - box.current.scrollTop
    earlier?.load()
  }

  return (
    <div
      ref={box}
      onScroll={(e) => { const el = e.currentTarget; atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40 }}
      className="min-h-0 flex-1 space-y-1.5 overflow-y-auto overscroll-contain px-6 py-5 max-lg:px-3 max-lg:py-3"
    >
      {earlier && (
        <div className="flex justify-center pb-2">
          <Button size="sm" variant="ghost" busy={earlier.loading} onClick={loadEarlier}>Load earlier messages</Button>
        </div>
      )}
      {messages.map((m, i) => {
        const own = marks.filter((k) => k.message_id === m.id)
        const day = new Date(m.created_at).toDateString()
        const newDay = i === 0 || new Date(messages[i - 1].created_at).toDateString() !== day
        return (
          <Fragment key={m.id}>
            {newDay && (
              <div className="py-3 text-center text-[12px] text-faint">
                {new Date(m.created_at).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}
              </div>
            )}
            {own.filter((k) => k.kind === 'reopen').map((k) => <Divider key={k.id} icon={RotateCcw} mark={k}>New topic</Divider>)}
            {m.sender_type === 'system'
              ? <div className="py-1 text-center text-[12.5px] text-muted">{m.text}</div>
              : (
                <Bubble
                  message={m}
                  author={byId(m.sender_id)?.name}
                  tagMarks={own.filter((k) => k.kind === 'tag')}
                  marked={Boolean(menu && menu.message.id === m.id)}
                  flash={flash === m.id}
                  onMenu={readOnly ? undefined : (x, y) => openMenu(x, y, m)}
                />
              )}
            {own.filter((k) => k.kind === 'close').map((k) => (
              <TopicLine key={k.id} mark={k} info={topics.get(k.id) ?? EMPTY_TOPIC} onEdit={readOnly ? undefined : () => setResolving({ messageId: k.message_id, mark: k })} />
            ))}
          </Fragment>
        )
      })}
      {touch && hint && !readOnly && messages.length > 0 && (
        <div className="flex items-center justify-center gap-1.5 pt-3 text-[12.5px] text-faint"><Hand size={13} /> Hold a message to tag or resolve it</div>
      )}
      {menu && <MarkMenu x={menu.x} y={menu.y} conversationId={conversationId} message={menu.message} marks={marks} onClose={closeMenu} onResolve={(messageId) => setResolving({ messageId })} />}
      {resolving && <ResolveDialog conversationId={conversationId} messageId={resolving.messageId} mark={resolving.mark} onClose={() => setResolving(null)} />}
    </div>
  )
}

const EMPTY_TOPIC: TopicInfo = { partial: true, messagesIn: 0, messagesOut: 0, tagIds: [] }

/** For each resolve mark: when its topic started, how many messages it had and which tags were marked in it. */
function topicsOf(messages: Message[], marks: ChatMark[], partialStart: boolean) {
  const out = new Map<string, TopicInfo>()
  let info: TopicInfo = { partial: partialStart, messagesIn: 0, messagesOut: 0, tagIds: [] }
  for (const m of messages) {
    const own = marks.filter((k) => k.message_id === m.id)
    if (own.some((k) => k.kind === 'reopen')) info = { partial: false, messagesIn: 0, messagesOut: 0, tagIds: [] }
    if (m.sender_type !== 'system') {
      info.startedAt ??= m.created_at
      if (m.direction === 'in') info.messagesIn++
      else info.messagesOut++
    }
    for (const k of own) if (k.kind === 'tag' && k.tag_id && !info.tagIds.includes(k.tag_id)) info.tagIds.push(k.tag_id)
    const closes = own.filter((k) => k.kind === 'close')
    if (closes.length) {
      for (const k of closes) out.set(k.id, { ...info, tagIds: [...info.tagIds] })
      info = { partial: false, messagesIn: 0, messagesOut: 0, tagIds: [] }
    }
  }
  return out
}

/** A line across the thread where a new topic was started by hand. */
function Divider({ icon: Icon, mark, children }: { icon: LucideIcon; mark: ChatMark; children: string }) {
  const { byId } = useTeam()
  const who = byId(mark.created_by)?.name.split(' ')[0]
  return (
    <div className="flex items-center gap-3 py-2.5 text-[12px] text-muted" title={fullTime(mark.created_at)}>
      <span className="h-px flex-1 bg-line" />
      <span className="flex items-center gap-1.5">
        <Icon size={13} strokeWidth={1.8} />
        {children}{who && <span className="text-faint">· {who}</span>}
      </span>
      <span className="h-px flex-1 bg-line" />
    </div>
  )
}

/** Right-click on a message (or hold it): end the topic here, start a new one here, or mark a stage (NDA, Interest …) or a "by message" tag (New Leads). */
function MarkMenu({ x, y, conversationId, message, marks, onClose, onResolve }: {
  x: number; y: number; conversationId: string; message: Message; marks: ChatMark[]; onClose: () => void; onResolve: (messageId: string) => void
}) {
  const { tags, groups } = useTagBook()
  const [phone, touch] = [usePhone(), useTouch()]
  const stageGroups = groups.filter((g) => g.on_messages)
  const plainByMessage = tags.filter((t) => !t.group_id && t.on_messages)
  const sections = [
    ...(plainByMessage.length ? [{ id: 'plain', name: 'Tags', own: plainByMessage }] : []),
    ...stageGroups.map((g) => ({ id: g.id, name: g.name, own: tags.filter((t) => t.group_id === g.id) })),
  ].filter((x) => x.own.length)
  const own = marks.filter((k) => k.message_id === message.id)
  const existing = (kind: ChatMark['kind'], tagId: string | null = null) => own.find((k) => k.kind === kind && k.tag_id === tagId)

  async function toggle(kind: ChatMark['kind'], tagId: string | null = null) {
    onClose()
    const found = existing(kind, tagId)
    if (found) await run(sb.from('chat_marks').delete().eq('id', found.id))
    else if (kind === 'close') onResolve(message.id) // the topic gets its title first
    else await run(sb.from('chat_marks').insert({ conversation_id: conversationId, message_id: message.id, kind, tag_id: tagId }))
  }
  const check = (on: unknown) => <Check size={14} strokeWidth={2} className={cx('ml-auto', !on && 'invisible')} />

  return (
    <ContextMenu x={x} y={y} onClose={onClose}>
      {/* Holding a message opens this menu instead of selecting its text, so copying is offered here. */}
      {(phone || touch) && message.text && (
        <div className="mx-1 mt-1 mb-1.5 line-clamp-2 rounded-2xl bg-ink/[0.05] px-3.5 py-2.5 text-[13.5px] break-words text-muted">{message.text}</div>
      )}
      {(phone || touch) && message.text && <MenuItem icon={Copy} onClick={() => { onClose(); copyText(message.text).then(() => toast('Copied', 'ok')) }}>Copy text</MenuItem>}
      <MenuItem icon={CircleCheck} onClick={() => toggle('close')}>Resolve here{check(existing('close'))}</MenuItem>
      <MenuItem icon={RotateCcw} onClick={() => toggle('reopen')}>Reopen here{check(existing('reopen'))}</MenuItem>
      {sections.map(({ id, name, own }) => {
        return (
          <Fragment key={id}>
            <MenuDivider />
            {sections.length > 1 && <MenuLabel>{name}</MenuLabel>}
            {own.map((t) => (
              <MenuItem key={t.id} onClick={() => toggle('tag', t.id)}>
                <span className="flex w-[15px] justify-center"><Swatch tone={t.color} /></span>
                {t.name}{check(existing('tag', t.id))}
              </MenuItem>
            ))}
          </Fragment>
        )
      })}
    </ContextMenu>
  )
}

function Bubble({ message: m, author, tagMarks = [], marked, flash, onMenu }: {
  message: Message; author?: string; tagMarks?: ChatMark[]; marked?: boolean; flash?: boolean; onMenu?: (x: number, y: number) => void
}) {
  const hold = useLongPress(onMenu && (() => onMenu(0, 0)))
  const { byId: tagById, groupOf } = useTagBook()
  const { byId } = useTeam()
  const out = m.direction === 'out'
  const by = m.sender_type === 'ai' ? 'AI' : m.sender_type === 'bot' ? 'Bot' : null
  const retry = () => run(sb.from('messages').update({ status: 'pending', error: null }).eq('id', m.id))

  return (
    <div data-message={m.id} className={cx('flex flex-col', out ? 'items-end' : 'items-start')}>
      <div
        title={[author, fullTime(m.created_at)].filter(Boolean).join(' · ')}
        onContextMenu={onMenu && ((e: MouseEvent) => { e.preventDefault(); onMenu(e.clientX, e.clientY) })}
        {...hold}
        className={cx(
          'max-w-[min(560px,78%)] rounded-[20px] px-4 py-2.5 leading-relaxed break-words whitespace-pre-wrap transition-[box-shadow,scale] duration-300 data-holding:scale-[0.96] data-holding:delay-75 max-lg:max-w-[84%] max-lg:px-3.5 max-lg:py-2 max-lg:text-[15px]',
          onMenu && 'touch:select-none touch:[-webkit-touch-callout:none]',
          out ? 'rounded-br-md bg-ink/[0.13]' : 'rounded-bl-md bg-ink/[0.07]',
          m.status === 'pending' && 'opacity-60',
          marked && 'ring-1 ring-line-strong',
          flash && 'ring-2 ring-info',
        )}
      >
        {m.media && <Attachment media={m.media} spaced={Boolean(m.text)} />}
        {m.text}
      </div>
      {m.buttons?.flat().length ? (
        <div className="mt-1 flex max-w-[78%] flex-wrap justify-end gap-1">
          {m.buttons.flat().map((b, i) => <span key={i} className="rounded-full border border-line px-3 py-1 text-[12.5px] text-muted">{b.text}</span>)}
        </div>
      ) : null}
      {tagMarks.length > 0 && (
        <div className="mt-1 flex flex-wrap gap-1">
          {tagMarks.map((k) => {
            const tag = tagById(k.tag_id ?? '')
            if (!tag) return null
            const who = byId(k.created_by)?.name
            return (
              <span key={k.id} title={[who && `Marked by ${who}`, fullTime(k.created_at)].filter(Boolean).join(' · ')}>
                <TagPill tag={tag} group={groupOf(tag)} className="!h-[22px] !px-2 !text-[11.5px]" />
              </span>
            )
          })}
        </div>
      )}
      {m.status === 'failed' ? (
        <div className="mt-1 flex items-center gap-1.5 px-1 text-[12px] text-bad">
          {m.error || 'Not sent'}
          <button onClick={retry} className="text-fg underline-offset-2 hover:underline">Retry</button>
        </div>
      ) : by && <div className="mt-0.5 px-1 text-[11.5px] text-faint">{by}</div>}
    </div>
  )
}

function Attachment({ media, spaced }: { media: Media; spaced: boolean }) {
  const isImage = IMAGE_TYPES.includes(media.type)
  const image = useQ<{ signedUrl: string }>(['storage', media.path], () => sb.storage.from('chat').createSignedUrl(media.path!, 3600), {
    enabled: isImage && Boolean(media.path),
    staleTime: 50 * 60_000,
  })

  async function open() {
    try {
      const { signedUrl } = await unwrap<{ signedUrl: string }>(sb.storage.from('chat').createSignedUrl(media.path!, 300))
      window.open(signedUrl, '_blank', 'noopener')
    } catch (e) {
      toast((e as Error).message)
    }
  }

  if (isImage && image.data) {
    return <img src={image.data.signedUrl} alt={media.name ?? ''} onClick={open} className={cx('max-h-80 cursor-zoom-in rounded-xl', spaced && 'mb-2')} />
  }
  return (
    <button onClick={open} disabled={!media.path} className={cx('flex items-center gap-2 rounded-xl bg-ink/[0.07] px-3 py-2 text-left text-[13px] enabled:hover:bg-ink/[0.12]', spaced && 'mb-2')}>
      <FileIcon size={15} strokeWidth={1.6} className="shrink-0 text-muted" />
      <span className="truncate">{media.name || media.type}</span>
    </button>
  )
}

function mediaType(file: File): string {
  if (file.type.startsWith('image/')) return 'image'
  if (file.type.startsWith('video/')) return 'video'
  return 'document'
}

function Composer({ conversation: c }: { conversation: Conversation }) {
  const me = useMe()
  const [text, setText] = useState('')
  const [pick, setPick] = useState(0)
  const [uploading, setUploading] = useState(false)
  const [suggesting, setSuggesting] = useState(false)
  const touch = useTouch()
  const area = useRef<HTMLTextAreaElement>(null)
  const file = useRef<HTMLInputElement>(null)

  const templates = useQ<Template[]>(['templates'], () => sb.from('templates').select().order('shortcut')).data
  const slash = /^\/\S*$/.test(text) ? text.slice(1).toLowerCase() : null
  const matches = useMemo(() => (slash === null ? [] : (templates ?? []).filter((t) => t.shortcut.toLowerCase().includes(slash))), [slash, templates])

  useEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`
  }, [text])

  const fromTemplate = (t: Template) => t.body.replaceAll('{name}', c.contact?.name ?? '')

  function fill(value: string) {
    setText(value)
    area.current?.focus()
  }

  async function send(media?: Media) {
    const body = text.trim()
    if (!body && !media) return
    setText('')
    const sent = await run<Message>(
      sb.from('messages').insert({ conversation_id: c.id, direction: 'out', sender_type: 'agent', sender_id: me.id, text: body, media: media ?? null, status: 'pending' }).select().single(),
    )
    if (!sent) return setText(body)
    if (!c.assignee_id) run(sb.from('conversations').update({ assignee_id: me.id }).eq('id', c.id))
  }

  async function attach(picked: File | undefined) {
    if (!picked) return
    setUploading(true)
    const path = `${c.id}/${crypto.randomUUID()}-${picked.name.replace(/[^\w.-]+/g, '_')}`
    const uploaded = await run(sb.storage.from('chat').upload(path, picked))
    if (uploaded) await send({ type: mediaType(picked), path, name: picked.name })
    setUploading(false)
    if (file.current) file.current.value = ''
  }

  async function suggest() {
    setSuggesting(true)
    try {
      await runJob('crm.suggest', { conversation_id: c.id })
    } catch (e) {
      toast((e as Error).message)
    }
    setSuggesting(false)
  }

  function onKeyDown(e: KeyboardEvent) {
    if (matches.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        return setPick((p) => (p + (e.key === 'ArrowDown' ? 1 : matches.length - 1)) % matches.length)
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault()
        return fill(fromTemplate(matches[Math.min(pick, matches.length - 1)]))
      }
    }
    // On a phone, Enter starts a new line, like in Telegram; the arrow sends.
    if (e.key === 'Enter' && !e.shiftKey && !touch) {
      e.preventDefault()
      send()
    }
  }


  return (
    <div className="relative shrink-0 px-6 pb-5 max-lg:px-2 max-lg:pt-1 max-lg:pb-safe-2">
      {matches.length > 0 && (
        <div className="animate-rise absolute right-6 bottom-full left-6 mb-2 max-h-64 max-lg:inset-x-2 overflow-y-auto rounded-2xl border border-line-strong bg-overlay p-1.5 shadow-2xl">
          {matches.map((t, i) => (
            <button
              key={t.id}
              onMouseEnter={() => setPick(i)}
              onClick={() => fill(fromTemplate(t))}
              className={cx('flex h-10 w-full items-center gap-3 rounded-xl px-3 text-left max-lg:h-12', i === Math.min(pick, matches.length - 1) && 'bg-ink/[0.07]')}
            >
              <span className="shrink-0 font-medium">/{t.shortcut}</span>
              <span className="truncate text-muted">{t.body}</span>
            </button>
          ))}
        </div>
      )}

      {c.ai_draft && (
        <div className="mb-2 flex items-start gap-3 rounded-2xl border border-line bg-ink/[0.03] py-3 pr-2.5 pl-4">
          <Sparkles size={15} strokeWidth={1.6} className="mt-1 shrink-0 text-muted" />
          <div className="max-h-40 min-w-0 flex-1 overflow-y-auto leading-relaxed whitespace-pre-wrap">{c.ai_draft}</div>
          <Button size="sm" onClick={() => fill(c.ai_draft!)}>Use</Button>
          <Button size="sm" variant="ghost" icon={X} aria-label="Dismiss" onClick={() => run(sb.from('conversations').update({ ai_draft: null }).eq('id', c.id))} />
        </div>
      )}

      <div className="flex items-end gap-1 rounded-[22px] border border-line bg-ink/[0.03] p-1.5 transition-colors focus-within:border-line-strong">
        <input ref={file} type="file" hidden onChange={(e) => attach(e.target.files?.[0])} />
        <Button variant="ghost" icon={Paperclip} busy={uploading} aria-label="Attach" onClick={() => file.current?.click()} />
        <textarea
          ref={area}
          rows={1}
          autoFocus={!touch}
          value={text}
          onChange={(e) => { setText(e.target.value); setPick(0) }}
          onKeyDown={onKeyDown}
          placeholder="Message"
          className="min-h-9 min-w-0 flex-1 resize-none bg-transparent px-1.5 py-[7px] leading-relaxed max-lg:min-h-10"
        />
        <Button variant="ghost" icon={Sparkles} busy={suggesting} aria-label="Suggest a reply" title="Suggest a reply" onClick={suggest} />
        <Button variant="primary" icon={ArrowUp} aria-label="Send" disabled={!text.trim()} onMouseDown={(e) => e.preventDefault()} onClick={() => send()} />
      </div>
    </div>
  )
}
