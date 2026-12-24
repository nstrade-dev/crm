// Pieces shared by the Calendar's day view and the Daily report: filters for one day's chats, and its numbers.
import { useState } from 'react'
import { useTeam } from '@/lib/auth'
import type { DayChat, DayReport } from '@/lib/types'
import { Segmented, Select } from '@/ui'
import { useTagBook } from './tags'

export type ChatState = 'all' | 'new' | 'continued' | 'closed'
const STATES: { value: ChatState; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'new', label: 'New' },
  { value: 'continued', label: 'Continued' },
  { value: 'closed', label: 'Closed' },
]

/** Teammates who replied that day, or the one the chat is assigned to. */
export const handledBy = (c: DayChat) => new Set([...c.agents, ...(c.assignee_id ? [c.assignee_id] : [])])

export function useDayFilters() {
  const [state, setState] = useState<ChatState>('all')
  const [agent, setAgent] = useState('')
  const [tag, setTag] = useState('')
  const apply = (chats: DayChat[]) =>
    chats.filter((c) => {
      if (state === 'new' && !(c.new_topic && c.messages_in > 0)) return false
      if (state === 'continued' && (c.new_topic || c.messages_in === 0)) return false
      if (state === 'closed' && !c.closed) return false
      if (agent === 'none' && handledBy(c).size > 0) return false
      if (agent && agent !== 'none' && !handledBy(c).has(agent)) return false
      if (tag && !c.tags.includes(tag)) return false
      return true
    })
  return { state, setState, agent, setAgent, tag, setTag, apply, active: state !== 'all' || Boolean(agent || tag) }
}

export function DayFilterBar({ filters: f }: { filters: ReturnType<typeof useDayFilters> }) {
  const { team } = useTeam()
  const { tags, groupOf } = useTagBook()
  return (
    <div className="flex flex-wrap items-center gap-2 max-lg:[&>div]:w-full max-lg:[&>div>button]:flex-1">
      <Segmented value={f.state} onChange={f.setState} options={STATES} />
      <Select aria-label="Teammate" value={f.agent} onChange={(e) => f.setAgent(e.target.value)} className="max-lg:!w-auto max-lg:min-w-0 max-lg:flex-1 lg:!h-9 lg:!w-40">
        <option value="">Everyone</option>
        <option value="none">Not handled</option>
        {team.filter((p) => p.role !== 'creator').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </Select>
      <Select aria-label="Tag" value={f.tag} onChange={(e) => f.setTag(e.target.value)} className="max-lg:!w-auto max-lg:min-w-0 max-lg:flex-1 lg:!h-9 lg:!w-40">
        <option value="">All tags</option>
        {tags.map((t) => <option key={t.id} value={t.id}>{groupOf(t) ? `${groupOf(t)!.name} · ${t.name}` : t.name}</option>)}
      </Select>
    </div>
  )
}

/** The headline numbers of one day. */
export function dayNumbers(r: DayReport) {
  const inbound = r.chats.filter((c) => c.messages_in > 0)
  return {
    chats: inbound.length,
    fresh: inbound.filter((c) => c.new_topic).length,
    continued: inbound.filter((c) => !c.new_topic).length,
    closed: r.chats.filter((c) => c.closed).length,
    tickets: r.tickets,
    messages: r.chats.reduce((n, c) => n + c.messages_in, 0),
  }
}

/** "09:12" in the team's time zone. */
export function timeIn(at: string | null, tz: string) {
  return at ? new Intl.DateTimeFormat([], { timeZone: tz, hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(at)) : ''
}
