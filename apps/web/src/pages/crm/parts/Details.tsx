import { useState } from 'react'
import { X } from 'lucide-react'
import { run, runJob, sb, useQ } from '@/lib/data'
import { toast } from '@/lib/toast'
import type { Contact, Conversation, Followup, Ticket } from '@/lib/types'
import { fullTime } from '@/lib/util'
import { Avatar, Button, Input, Pill } from '@/ui'
import { PhaseSection } from './phases'
import { BirthdayInput, contactName, FolderSelect, Notes, onEnter, Section, TagEditor } from './shared'
import { TICKET_STATUS } from './tickets'

/** The details as a column beside the chat, on screens with room for it. */
export function DetailsPanel(props: { conversation: Conversation; contact: Contact }) {
  return <aside className="w-[320px] shrink-0 overflow-y-auto border-l border-line px-5 py-6"><Details {...props} /></aside>
}

/** Everything the team knows about the customer. */
export function Details({ conversation, contact }: { conversation: Conversation; contact: Contact }) {
  return (
    <div className="space-y-6">
      <div className="flex items-center gap-3">
        <Avatar name={contactName(contact)} size={44} />
        <div className="min-w-0">
          <div className="truncate text-[15px] font-medium">{contactName(contact)}</div>
          {contact.username && <div className="truncate text-[13px] text-muted">@{contact.username}</div>}
        </div>
      </div>

      <PhaseSection key={contact.id} contact={contact} />
      <Section title="Tags"><TagEditor contact={contact} /></Section>
      <Section title="Folder"><FolderSelect contact={contact} /></Section>
      <Section title="Birthday"><BirthdayInput key={contact.id} contact={contact} /></Section>
      <Summary conversation={conversation} />
      <FollowUps conversationId={conversation.id} />
      <ContactTickets contactId={contact.id} conversationId={conversation.id} />
      <Section title="Notes"><Notes contactId={contact.id} /></Section>
    </div>
  )
}

function Summary({ conversation: c }: { conversation: Conversation }) {
  const [busy, setBusy] = useState(false)
  async function summarize() {
    setBusy(true)
    try {
      await runJob('crm.summarize', { conversation_id: c.id })
    } catch (e) {
      toast((e as Error).message)
    }
    setBusy(false)
  }
  return (
    <Section title="Summary" action={<Button size="sm" variant="ghost" busy={busy} onClick={summarize}>{c.summary ? 'Refresh' : 'Summarize'}</Button>}>
      {c.summary && <div className="leading-relaxed whitespace-pre-wrap text-fg/90">{c.summary}</div>}
    </Section>
  )
}

function FollowUps({ conversationId }: { conversationId: string }) {
  const [due, setDue] = useState('')
  const [body, setBody] = useState('')
  const scheduled = useQ<Followup[]>(['followups', conversationId], () =>
    sb.from('followups').select().eq('conversation_id', conversationId).eq('status', 'scheduled').order('due_at'))

  async function add() {
    if (!due) return
    const ok = await run(sb.from('followups').insert({ conversation_id: conversationId, due_at: new Date(due).toISOString(), body: body.trim() }).select().single())
    if (ok) {
      setDue('')
      setBody('')
    }
  }

  return (
    <Section title="Follow-up">
      <div className="space-y-2">
        {scheduled.data?.map((f) => (
          <div key={f.id} className="flex items-center gap-2 rounded-2xl bg-ink/[0.04] py-2 pr-1.5 pl-3.5">
            <div className="min-w-0 flex-1">
              <div>{fullTime(f.due_at)}</div>
              <div className="truncate text-[12.5px] text-muted">{f.body || 'Written by AI'}</div>
            </div>
            <Button size="sm" variant="ghost" icon={X} aria-label="Cancel follow-up" onClick={() => run(sb.from('followups').update({ status: 'cancelled' }).eq('id', f.id))} />
          </div>
        ))}
        <Input type="datetime-local" aria-label="When" value={due} onChange={(e) => setDue(e.target.value)} className="[color-scheme:dark]" />
        {due && (
          <div className="flex gap-2">
            <Input placeholder="Message, or empty for AI" value={body} onChange={(e) => setBody(e.target.value)} onKeyDown={onEnter(add)} />
            <Button onClick={add}>Add</Button>
          </div>
        )}
      </div>
    </Section>
  )
}

function ContactTickets({ contactId, conversationId }: { contactId: string; conversationId: string }) {
  const [title, setTitle] = useState('')
  const tickets = useQ<Ticket[]>(['tickets', 'contact', contactId], () => sb.from('tickets').select().eq('contact_id', contactId).order('created_at', { ascending: false }).limit(20))

  async function add() {
    const text = title.trim()
    if (!text) return
    setTitle('')
    await run(sb.from('tickets').insert({ title: text, contact_id: contactId, conversation_id: conversationId }))
  }

  return (
    <Section title="Tickets">
      <div className="space-y-2">
        <Input placeholder="New ticket" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={onEnter(add)} />
        {tickets.data?.map((t) => (
          <div key={t.id} className="flex items-center gap-2 px-1">
            <span className="text-faint tabular-nums">#{t.number}</span>
            <span className="min-w-0 flex-1 truncate">{t.title}</span>
            <Pill tone={TICKET_STATUS[t.status].tone}>{TICKET_STATUS[t.status].label}</Pill>
          </div>
        ))}
      </div>
    </Section>
  )
}
