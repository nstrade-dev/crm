// Resolving a chat: the team names the topic first (required), picking a ready-made title or writing one.
// In the thread, each resolved topic ends with a clear line; hovering it (or tapping, on a phone) tells what the topic was.
import { useRef, useState, type ReactNode } from 'react'
import { CircleCheck, Pencil, Plus, Settings2, Trash2 } from 'lucide-react'
import { useTeam } from '@/lib/auth'
import { run, sb, useQ } from '@/lib/data'
import { useTouch } from '@/lib/screen'
import type { ChatMark, Contact, TopicTemplate } from '@/lib/types'
import { cx, fullTime } from '@/lib/util'
import { Button, Input, Modal, Textarea } from '@/ui'
import { celebrate, PhaseChips, setPhase, usePhases } from './phases'
import { onEnter } from './shared'
import { Swatch, useTagBook } from './tags'

export function useTopicTemplates(): TopicTemplate[] {
  return useQ<TopicTemplate[]>(['topic_templates'], () => sb.from('topic_templates').select().order('position').order('title')).data ?? []
}

/**
 * Names the topic and resolves the chat at a message, or renames an already resolved topic (`mark`).
 * Resolving cannot happen without a title, and the customer's phase: already picked when it was set before,
 * a real choice when it is not set.
 */
export function ResolveDialog({ conversationId, messageId, mark, onClose }: {
  conversationId: string; messageId: string; mark?: ChatMark; onClose: () => void
}) {
  const templates = useTopicTemplates()
  const [title, setTitle] = useState(mark?.title ?? '')
  const [note, setNote] = useState(mark?.note ?? '')
  const [managing, setManaging] = useState(false)
  const [busy, setBusy] = useState(false)
  const touch = useTouch() // no keyboard over the ready-made topics until someone wants to type
  const phases = usePhases()
  const chat = useQ<{ contact: Pick<Contact, 'id' | 'phase_id' | 'phase_at'> } | null>(['conversations+contacts', 'phase', conversationId], () =>
    sb.from('conversations').select('id, contact:contacts(id, phase_id, phase_at)').eq('id', conversationId).maybeSingle().overrideTypes<{ contact: Pick<Contact, 'id' | 'phase_id' | 'phase_at'> }, { merge: false }>(), { enabled: !mark })
  const contact = chat.data?.contact
  const chips = useRef<HTMLDivElement>(null)
  const [picked, setPicked] = useState<string | null>(null)
  const phase = picked ?? (contact?.phase_at ? contact.phase_id : null)
  const phaseReady = Boolean(mark) || phases.length === 0 || (chat.isLoading ? false : !contact || phase !== null)
  const ready = title.trim().length > 0 && phaseReady

  async function save() {
    if (!ready || busy) return
    setBusy(true)
    const moved = !mark && contact && picked && (picked !== contact.phase_id || !contact.phase_at) ? picked : null
    if (moved && (await setPhase(contact!.id, moved)) === undefined) return setBusy(false)
    const ok = mark
      ? await run(sb.from('chat_marks').update({ title: title.trim(), note: note.trim() || null }).eq('id', mark.id))
      : await run(sb.from('chat_marks').insert({ conversation_id: conversationId, message_id: messageId, kind: 'close', title: title.trim(), note: note.trim() || null }))
    setBusy(false)
    if (ok === undefined) return
    const place = (id?: string | null) => phases.findIndex((p) => p.id === id)
    if (moved) celebrate(chips.current?.querySelector('[aria-pressed=true]'), phases, place(contact?.phase_at ? contact.phase_id : null), place(moved))
    onClose()
  }

  return (
    <Modal
      title={mark ? 'Edit topic' : 'Resolve chat'}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" icon={mark ? undefined : CircleCheck} busy={busy} disabled={!ready} onClick={save}>{mark ? 'Save' : 'Resolve'}</Button>
        </>
      }
    >
      <p className="-mt-2 text-[13px] text-muted">What was this conversation about? The title marks the end of the topic in the chat, so anyone can scroll back to it.</p>

      {managing ? <TemplateManager templates={templates} onDone={() => setManaging(false)} /> : (
        <div>
          <div className="mb-2 flex items-center text-[12.5px] text-muted">
            Common topics
            <button onClick={() => setManaging(true)} className="ml-auto relative inline-flex items-center gap-1 text-[12px] text-faint before:absolute before:-inset-2.5 hover:text-fg">
              <Settings2 size={12} /> Manage
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {templates.length === 0 && <span className="text-[12.5px] text-faint">No templates yet. Add the topics you see most.</span>}
            {templates.map((t) => {
              const on = title.trim().toLowerCase() === t.title.toLowerCase()
              return (
                <button
                  key={t.id}
                  onClick={() => setTitle(t.title)}
                  aria-pressed={on}
                  className={cx(
                    'inline-flex h-8 items-center rounded-full border px-3 text-[12.5px] transition-colors max-lg:h-10 max-lg:px-4 max-lg:text-[13.5px]',
                    on ? 'border-fg bg-fg text-panel' : 'border-line text-muted hover:border-line-strong hover:text-fg',
                  )}
                >
                  {t.title}
                </button>
              )
            })}
          </div>
        </div>
      )}

      <label className="block">
        <div className="mb-1.5 text-[12.5px] text-muted">Topic title <span className="text-bad">*</span></div>
        <Input autoFocus={!touch} placeholder="e.g. Deposit question" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} onKeyDown={onEnter(save)} />
      </label>
      {!mark && phases.length > 0 && (
        <div ref={chips}>
          <div className="mb-2 text-[12.5px] text-muted">Customer phase <span className="text-bad">*</span></div>
          <PhaseChips phases={phases} value={phase} onChange={setPicked} />
        </div>
      )}
      <label className="block">
        <div className="mb-1.5 text-[12.5px] text-muted">Note <span className="text-faint">(optional)</span></div>
        <Textarea placeholder="How it was solved, what to follow up" value={note} onChange={(e) => setNote(e.target.value)} className="min-h-20" />
      </label>
    </Modal>
  )
}

/** Add, rename, reorder by position and delete the ready-made titles. */
function TemplateManager({ templates, onDone }: { templates: TopicTemplate[]; onDone: () => void }) {
  const [adding, setAdding] = useState('')
  async function add() {
    const title = adding.trim()
    if (!title) return
    setAdding('')
    await run(sb.from('topic_templates').insert({ title, position: templates.length }))
  }
  const rename = (t: TopicTemplate, title: string) => title.trim() && title.trim() !== t.title && run(sb.from('topic_templates').update({ title: title.trim() }).eq('id', t.id))

  return (
    <div className="rounded-2xl border border-line p-3">
      <div className="mb-2 flex items-center text-[12.5px] text-muted">
        Topic templates <span className="ml-1 text-faint">· for the whole team</span>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={onDone}>Done</Button>
      </div>
      <div className="max-h-56 space-y-1.5 overflow-y-auto">
        {templates.map((t) => (
          <div key={t.id} className="group flex items-center gap-1.5">
            <Pencil size={13} className="shrink-0 text-faint" />
            <Input defaultValue={t.title} onBlur={(e) => rename(t, e.target.value)} onKeyDown={onEnter(() => (document.activeElement as HTMLElement)?.blur())} className="!h-9" />
            <Button variant="ghost" size="sm" icon={Trash2} aria-label={`Delete ${t.title}`} onClick={() => run(sb.from('topic_templates').delete().eq('id', t.id))} className="opacity-0 group-hover:opacity-100 focus:opacity-100 touch:opacity-100" />
          </div>
        ))}
        <div className="flex items-center gap-1.5">
          <Plus size={13} className="shrink-0 text-faint" />
          <Input placeholder="New template" value={adding} onChange={(e) => setAdding(e.target.value)} onKeyDown={onEnter(add)} onBlur={add} className="!h-9" />
        </div>
      </div>
    </div>
  )
}

/** What happened in one topic, worked out from the messages loaded in the thread. */
export type TopicInfo = { startedAt?: string; partial: boolean; messagesIn: number; messagesOut: number; tagIds: string[] }

/** The end of a resolved topic: a clear line with its title. Hover for the details and click to rename; on a phone, tap for both. */
export function TopicLine({ mark, info, onEdit }: { mark: ChatMark; info: TopicInfo; onEdit?: () => void }) {
  const { byId } = useTeam()
  const { byId: tagById } = useTagBook()
  const [hover, setHover] = useState(false)
  const touch = useTouch()
  const [open, setOpen] = useState(false)
  const who = byId(mark.created_by)?.name
  const tags = info.tagIds.map(tagById).filter((t) => t !== undefined)
  const span = info.startedAt ? duration(info.startedAt, mark.created_at) : null

  const facts = (
    <>
      {mark.note && <div className="mt-1 whitespace-pre-wrap text-muted">{mark.note}</div>}
      <div className="mt-3 space-y-1 text-muted">
        <Line label="Resolved">{fullTime(mark.created_at)}{who ? ` · ${who}` : ''}</Line>
        {info.startedAt && <Line label="Started">{info.partial ? 'before ' : ''}{fullTime(info.startedAt)}{span && !info.partial ? ` · ${span}` : ''}</Line>}
        <Line label="Messages">{info.messagesIn} in · {info.messagesOut} out{info.partial ? ' (loaded)' : ''}</Line>
      </div>
      {tags.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-x-2.5 gap-y-1">
          {tags.map((t) => <span key={t.id} className="inline-flex items-center gap-1"><Swatch tone={t.color} />{t.name}</span>)}
        </div>
      )}
    </>
  )

  return (
    <div className="relative flex items-center gap-3 py-4" onMouseEnter={() => setHover(!touch)} onMouseLeave={() => setHover(false)}>
      <span className="h-[2px] flex-1 rounded-full bg-fg/70" />
      <button
        onClick={touch ? () => setOpen(true) : onEdit}
        disabled={!touch && !onEdit}
        className="relative inline-flex h-7 max-w-[70%] before:absolute before:-inset-y-2.5 before:inset-x-0 items-center gap-1.5 rounded-full bg-fg px-3 text-[12px] font-medium text-panel disabled:cursor-default"
      >
        <CircleCheck size={13} className="shrink-0" />
        <span className="truncate">{mark.title || 'Resolved'}</span>
      </button>
      <span className="h-[2px] flex-1 rounded-full bg-fg/70" />

      {hover && (
        <div className="animate-rise pointer-events-none absolute bottom-full left-1/2 z-20 mb-1 w-72 -translate-x-1/2 rounded-2xl border border-line-strong bg-overlay p-4 text-[12.5px] shadow-2xl">
          <div className="text-[13.5px] font-medium">{mark.title || 'No title'}</div>
          {facts}
          {onEdit && <div className="mt-3 text-[11.5px] text-faint">Click the line's title to edit</div>}
        </div>
      )}
      {open && (
        <Modal title={mark.title || 'No title'} onClose={() => setOpen(false)} footer={onEdit && <Button icon={Pencil} onClick={() => { setOpen(false); onEdit() }}>Edit topic</Button>}>
          <div className="-mt-3 text-[14px]">{facts}</div>
        </Modal>
      )}
    </div>
  )
}

function Line({ label, children }: { label: string; children: ReactNode }) {
  return <div className="flex gap-2"><span className="w-16 shrink-0 text-faint">{label}</span><span className="min-w-0 flex-1">{children}</span></div>
}

/** "2 h 15 min", "3 days". */
function duration(from: string, to: string) {
  const min = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 60_000))
  if (min < 60) return `${min} min`
  if (min < 24 * 60) return `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}`
  const days = Math.round(min / (24 * 60))
  return `${days} ${days === 1 ? 'day' : 'days'}`
}
