import { useEffect, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { Search } from 'lucide-react'
import { useMe } from '@/lib/auth'
import { run, sb, useQ } from '@/lib/data'
import type { Conversation } from '@/lib/types'
import { cx, shortTime } from '@/lib/util'
import { Avatar, Button, Empty, Segmented, Spinner } from '@/ui'
import { Chat } from './parts/Chat'
import { Details } from './parts/Details'
import { CONTACT_TABLES, contactName, safeTerm, useBots } from './parts/shared'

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

function listConversations(tab: Tab, me: string) {
  const q = sb.from('conversations').select(SELECT).order('last_message_at', { ascending: false }).limit(100)
  if (tab === 'closed') return q.eq('status', 'closed')
  if (tab === 'mine') return q.neq('status', 'closed').eq('assignee_id', me)
  return q.neq('status', 'closed')
}

export default function Inbox() {
  const { id } = useParams()
  const navigate = useNavigate()
  const me = useMe()
  const [tab, setTab] = useState<Tab>('open')
  const [search, setSearch] = useState('')
  const [details, setDetails] = useState(true)
  const term = safeTerm(search)

  const bots = useBots()
  const list = useQ<Conversation[]>([TABLES, 'list', tab, term], () => (term.length > 1 ? searchConversations(term) : listConversations(tab, me.id)))
  const current = useQ<Conversation | null>([TABLES, 'one', id], () => sb.from('conversations').select(SELECT).eq('id', id!).maybeSingle(), { enabled: Boolean(id) })
  const conversation = id ? current.data ?? null : null

  // Opening a conversation (or receiving a message while it is open) marks it as read.
  const unread = conversation?.unread ?? 0
  useEffect(() => {
    if (id && unread > 0) run(sb.from('conversations').update({ unread: 0 }).eq('id', id))
  }, [id, unread])

  const manyBots = (bots.data?.length ?? 0) > 1

  return (
    <div className="flex h-full min-w-0">
      <div className="flex w-[340px] shrink-0 flex-col border-r border-line">
        <header className="flex h-[76px] shrink-0 items-center justify-between pr-4 pl-6">
          <h1 className="text-[21px] font-medium tracking-[-0.03em]">Inbox</h1>
          <Segmented value={tab} onChange={setTab} options={TABS} />
        </header>
        <label className="mx-4 mb-2 flex h-10 shrink-0 items-center gap-2.5 rounded-xl border border-line bg-ink/[0.03] px-3.5 text-muted focus-within:border-line-strong">
          <Search size={15} strokeWidth={1.8} />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" className="h-full min-w-0 flex-1 bg-transparent text-fg" />
        </label>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          {list.isLoading ? <Spinner /> : list.data?.map((c) => (
            <button
              key={c.id}
              onClick={() => navigate(`/inbox/${c.id}`)}
              className={cx('flex h-[68px] w-full items-center gap-3 rounded-2xl px-3 text-left transition-colors', c.id === id ? 'bg-ink/[0.07]' : 'hover:bg-ink/[0.035]')}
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
          {list.data?.length === 0 && <div className="px-3 py-10 text-center text-muted">No conversations</div>}
        </div>
      </div>

      {conversation ? (
        <>
          <Chat key={conversation.id} conversation={conversation} details={details} onToggleDetails={() => setDetails((d) => !d)} />
          {details && conversation.contact && <Details conversation={conversation} contact={conversation.contact} />}
        </>
      ) : (
        <div className="min-w-0 flex-1">
          {id && current.isLoading ? <Spinner /> : bots.data?.length === 0 ? (
            <Empty action={<Button variant="primary" onClick={() => navigate('/bots')}>Connect a Telegram bot</Button>}>No bot connected</Empty>
          ) : (
            <Empty>Select a conversation</Empty>
          )}
        </div>
      )}
    </div>
  )
}
