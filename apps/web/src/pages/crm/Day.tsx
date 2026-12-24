// One day from the Calendar: that day's chats with filters, and each chat's messages from that day only. Read-only.
import { useEffect, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, ChevronLeft, ChevronRight, MessageCircle } from 'lucide-react'
import { sb, useQ } from '@/lib/data'
import type { Live } from '@/lib/live'
import { addDays, dayRange, formatDay, todayIn, useDayClock, useDayReport } from '@/lib/days'
import { useBack, usePhone } from '@/lib/screen'
import type { DayChat, Message } from '@/lib/types'
import { cx } from '@/lib/util'
import { Avatar, Button, Empty, Spinner } from '@/ui'
import { Thread, useMarks } from './parts/Chat'
import { DayFilterBar, dayNumbers, timeIn, useDayFilters } from './parts/day'
import { contactName } from './parts/shared'
import { TagPill, useTagBook } from './parts/tags'

export default function Day() {
  const { day = '' } = useParams()
  const navigate = useNavigate()
  const { tz, shift } = useDayClock()
  const today = todayIn(tz, shift)
  const report = useDayReport(day)
  const filters = useDayFilters()
  const [params, setParams] = useSearchParams()
  const phone = usePhone()
  const [picked, setPicked] = useState<string | null>(params.get('c'))
  const chats = report.data ? filters.apply(report.data.chats) : []
  const current = chats.find((c) => c.conversation_id === picked) ?? (phone ? undefined : chats[0])
  // On a phone, a chat takes the whole screen and has its own address, so the back button returns to the day's list.
  const pick = (id: string) => (phone ? setParams({ c: id }) : setPicked(id))
  const n = report.data ? dayNumbers(report.data) : null

  useEffect(() => setPicked(params.get('c')), [day, params])

  return (
    <div className="flex h-full min-w-0 flex-col">
      <header className={cx('flex h-[76px] shrink-0 items-center gap-3 px-6 max-lg:h-auto max-lg:flex-wrap max-lg:gap-x-1 max-lg:gap-y-1 max-lg:px-2 max-lg:py-2.5', current && 'max-lg:hidden')}>
        <Button variant="ghost" size="sm" icon={ArrowLeft} aria-label="Back to calendar" onClick={() => navigate('/calendar')} />
        <h1 className="min-w-0 truncate text-[21px] font-medium tracking-[-0.03em] max-lg:text-[19px]">{formatDay(day, phone ? { weekday: 'short', day: 'numeric', month: 'long' } : { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</h1>
        <div className="flex items-center gap-1 max-lg:ml-auto">
          <Button variant="ghost" size="sm" icon={ChevronLeft} aria-label="Previous day" onClick={() => navigate(`/calendar/${addDays(day, -1)}`)} />
          <Button variant="ghost" size="sm" icon={ChevronRight} aria-label="Next day" disabled={day >= today} onClick={() => navigate(`/calendar/${addDays(day, 1)}`)} />
        </div>
        {n && (
          <div className="no-scrollbar ml-auto flex items-center gap-5 text-[13px] whitespace-nowrap text-muted tabular-nums max-lg:w-full max-lg:gap-4 max-lg:overflow-x-auto max-lg:px-2">
            <span><span className="font-medium text-fg">{n.chats}</span> chats</span>
            <span><span className="text-info">{n.fresh}</span> new</span>
            <span>{n.continued} continued</span>
            <span>{n.closed} closed</span>
            <span>{n.tickets} tickets</span>
          </div>
        )}
      </header>

      <div className={cx('px-6 pb-3 max-lg:px-4', current && 'max-lg:hidden')}><DayFilterBar filters={filters} /></div>

      {report.isLoading ? <Spinner /> : (
        <div className={cx('flex min-h-0 flex-1 border-t border-line', current && 'max-lg:border-t-0')}>
          <div className={cx('w-[360px] shrink-0 overflow-y-auto border-r border-line p-2 max-lg:w-full max-lg:border-r-0', current && 'max-lg:hidden')}>
            {chats.length === 0 && <div className="px-3 py-10 text-center text-muted">{filters.active ? 'No chats match' : 'No chats this day'}</div>}
            {chats.map((c) => <ChatRow key={c.conversation_id} chat={c} tz={tz} active={c.conversation_id === current?.conversation_id} onClick={() => pick(c.conversation_id)} />)}
          </div>
          {current ? <DayThread key={current.conversation_id + day} chat={current} day={day} tz={tz} shift={shift} /> : <div className="flex-1 max-lg:hidden"><Empty>Pick a chat</Empty></div>}
        </div>
      )}
    </div>
  )
}

function ChatRow({ chat: c, tz, active, onClick }: { chat: DayChat; tz: string; active: boolean; onClick: () => void }) {
  const { byId, groupOf } = useTagBook()
  const tags = c.tags.map(byId).filter((t) => t !== undefined)
  return (
    <button onClick={onClick} className={cx('flex w-full gap-3 rounded-2xl px-3 py-3 text-left transition-colors', active ? 'bg-ink/[0.07]' : 'hover:bg-ink/[0.035]')}>
      <Avatar name={contactName(c.contact)} size={36} />
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate font-medium">{contactName(c.contact)}</span>
          <span className="ml-auto shrink-0 text-[12px] text-faint tabular-nums">
            {timeIn(c.first_at, tz)}{c.last_at && c.last_at !== c.first_at ? `–${timeIn(c.last_at, tz)}` : ''}
          </span>
        </div>
        <div className="mt-0.5 flex items-center gap-2 text-[12.5px] text-muted">
          {c.messages_in > 0 && (c.new_topic ? <span className="text-info">New topic</span> : <span>Continued</span>)}
          {c.closed && <span>· Closed</span>}
          <span className="ml-auto tabular-nums">{c.messages_in} in · {c.messages_out} out</span>
        </div>
        {tags.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {tags.slice(0, 4).map((t) => <TagPill key={t.id} tag={t} group={groupOf(t)} className="!h-[22px] !px-2 !text-[11.5px]" />)}
          </div>
        )}
      </div>
    </button>
  )
}

function DayThread({ chat: c, day, tz, shift }: { chat: DayChat; day: string; tz: string; shift: number }) {
  const navigate = useNavigate()
  const back = useBack(`/calendar/${day}`)
  const { from, to } = dayRange(day, tz, shift)
  const messages = useQ<Message[]>(['messages', c.conversation_id, 'day', day, shift], () =>
    sb.from('messages').select().eq('conversation_id', c.conversation_id).gte('created_at', from).lt('created_at', to).order('created_at'), {
    meta: {
      live: {
        belongs: (m: Message) => m.conversation_id === c.conversation_id && Date.parse(m.created_at) >= Date.parse(from) && Date.parse(m.created_at) < Date.parse(to),
        complete: true,
        order: (a: Message, b: Message) => Date.parse(a.created_at) - Date.parse(b.created_at),
      } satisfies Live<Message>,
    },
  })
  const marks = useMarks(c.conversation_id)

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex h-[60px] shrink-0 items-center gap-2 border-b border-line pr-4 pl-6 max-lg:gap-1 max-lg:px-2">
        <Button variant="ghost" icon={ArrowLeft} aria-label="Back" onClick={back} className="lg:hidden" />
        <span className="min-w-0 flex-1 truncate text-[16px] font-medium tracking-[-0.02em]">{contactName(c.contact)}</span>
        <Button icon={MessageCircle} onClick={() => navigate(`/inbox/${c.conversation_id}`)}>Open in Inbox</Button>
      </div>
      {messages.isLoading ? <Spinner /> : <Thread conversationId={c.conversation_id} messages={messages.data ?? []} marks={marks} readOnly />}
    </div>
  )
}
