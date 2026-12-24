import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Cake, MoreHorizontal, Plus, Trash2 } from 'lucide-react'
import { useTeam } from '@/lib/auth'
import { run, sb, unwrap, useQ } from '@/lib/data'
import { useTouch } from '@/lib/screen'
import type { Bot, Contact, ContactNote, Folder, Tag } from '@/lib/types'
import { toast } from '@/lib/toast'
import { birthdayInfo, cx, fullTime } from '@/lib/util'
import { Button, Confirm, Input, Menu, MenuItem, Select } from '@/ui'
import { TagChoices, TagPill, useTagBook } from './tags'

export const CONTACT_TABLES = 'contacts+contact_tags+tags+tag_groups'

export function contactName(c?: Pick<Contact, 'name' | 'username'> | null): string {
  return c?.name || (c?.username ? `@${c.username}` : 'Unknown')
}

/** Strip characters that would break a PostgREST `or(...)` filter. */
export const safeTerm = (term: string) => term.trim().replace(/[%,()\\]/g, '')

export { useAllTags as useTags } from './tags'
export const useFolders = () => useQ<Folder[]>(['folders'], () => sb.from('folders').select().order('position').order('name')).data ?? []
export const useBots = () => useQ<Bot[]>(['bots'], () => sb.from('bots').select().order('created_at'))

/** A quiet heading with content underneath, used in side panels. */
export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section>
      <div className="mb-2 flex h-7 items-center justify-between">
        <h3 className="text-[12.5px] text-muted">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  )
}

/** "⋯" with a single Delete inside, guarded by a confirmation. */
export function RowMenu({ what, onDelete, children }: { what: string; onDelete: () => void | Promise<unknown>; children?: (close: () => void) => ReactNode }) {
  const [confirm, setConfirm] = useState(false)
  // The wrapper keeps clicks (including those inside the confirmation) from reaching a clickable row underneath.
  return (
    <span className="inline-flex" onClick={(e) => e.stopPropagation()}>
      <Menu trigger={<Button variant="ghost" size="sm" icon={MoreHorizontal} aria-label="More" />}>
        {(close) => (
          <>
            {children?.(close)}
            <MenuItem icon={Trash2} danger onClick={() => { close(); setConfirm(true) }}>Delete</MenuItem>
          </>
        )}
      </Menu>
      {confirm && <Confirm title={`Delete ${what}?`} onClose={() => setConfirm(false)} onConfirm={async () => { await onDelete() }} />}
    </span>
  )
}

/** Runs `onEnter` when Enter is pressed (without Shift). */
export const onEnter = (fn: () => void) => (e: KeyboardEvent) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault()
    fn()
  }
}

/**
 * Keeps a local draft and saves it shortly after the last keystroke,
 * on blur (call `flush`), and when the editor closes.
 */
export function useAutosave<T>(initial: T, save: (value: T) => unknown, delay = 800) {
  const [value, setValue] = useState(initial)
  const saved = useRef(JSON.stringify(initial))
  const latest = useRef(value)
  const saver = useRef(save)
  latest.current = value
  saver.current = save

  const flush = useRef(() => {
    const json = JSON.stringify(latest.current)
    if (json === saved.current) return
    saved.current = json
    saver.current(latest.current)
  }).current

  useEffect(() => {
    const timer = setTimeout(flush, delay)
    return () => clearTimeout(timer)
  }, [value, delay, flush])
  useEffect(() => flush, [flush])

  return [value, setValue, flush] as const
}

/** The tags on a contact: remove with ×, add from the grouped list or type a new one. */
export function TagEditor({ contact }: { contact: Contact }) {
  const { tags, groupOf } = useTagBook()
  const touch = useTouch()
  const [name, setName] = useState('')
  const mine = (contact.tags ?? []).map((t) => tags.find((x) => x.id === t.id) ?? t)

  const attach = (tagId: string) => run(sb.from('contact_tags').insert({ contact_id: contact.id, tag_id: tagId }))
  async function create(close: () => void) {
    const label = name.trim()
    if (!label) return
    const existing = tags.find((t) => !t.group_id && t.name.toLowerCase() === label.toLowerCase())
    const tag = existing ?? (await run<Tag>(sb.from('tags').insert({ name: label }).select().single()))
    if (tag && !mine.some((m) => m.id === tag.id)) await attach(tag.id)
    setName('')
    close()
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {mine.map((t) => (
        <TagPill key={t.id} tag={t} group={groupOf(t)} onRemove={() => run(sb.from('contact_tags').delete().eq('contact_id', contact.id).eq('tag_id', t.id))} />
      ))}
      <Menu align="left" trigger={<Button variant="ghost" size="sm" icon={Plus} aria-label="Add tag" />}>
        {(close) => (
          <div className="w-56 max-lg:w-full">
            <Input autoFocus={!touch} placeholder="Find or create a tag" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={onEnter(() => create(close))} className="mb-1 !h-9" />
            <TagChoices canCreate query={name} exclude={mine.map((m) => m.id)} onPick={(t) => { attach(t.id); setName(''); close() }} />
          </div>
        )}
      </Menu>
    </div>
  )
}

export function FolderSelect({ contact }: { contact: Contact }) {
  const folders = useFolders()
  return (
    <Select value={contact.folder_id ?? ''} onChange={(e) => run(sb.from('contacts').update({ folder_id: e.target.value || null }).eq('id', contact.id))}>
      <option value="">No folder</option>
      {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
    </Select>
  )
}

/** A customer's birthday. Saves as soon as a whole date is in, or when leaving the field (that is also how it is cleared).
 * Give it the customer's id as `key`, so one customer's date never shows (or saves) on the next. */
export function BirthdayInput({ contact: c }: { contact: Contact }) {
  const now = new Date()
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  const saved = useRef(c.birthday ?? '')
  const possible = (v: string) => v >= '1900-01-01' && v <= today
  const save = (v: string) => {
    if (v === saved.current) return
    saved.current = v
    run(sb.from('contacts').update({ birthday: v || null }).eq('id', c.id))
  }
  return (
    <Input
      type="date"
      aria-label="Birthday"
      min="1900-01-01"
      max={today}
      defaultValue={c.birthday ?? ''}
      // While typing a year, "0019" is not a date yet, and a half-typed date reads as empty: both wait.
      onChange={(e) => possible(e.target.value) && save(e.target.value)}
      onBlur={(e) => {
        const v = e.target.value
        if (!e.target.validity.badInput && (v === '' || possible(v))) return save(v)
        toast('That birthday is not a possible date')
        e.target.value = saved.current
      }}
    />
  )
}

/** "12 Mar", standing out from a week before. */
export function Birthday({ date, className }: { date: string; className?: string }) {
  const { day, inDays, age } = birthdayInfo(date)
  const when = inDays === 0 ? 'Today' : inDays === 1 ? 'Tomorrow' : day
  return (
    <span title={`Birthday ${day} · ${age} years old`} className={cx('inline-flex items-center gap-1.5 text-[12.5px] whitespace-nowrap', inDays <= 7 ? 'text-warn' : 'text-muted', className)}>
      <Cake size={13} strokeWidth={1.7} className="shrink-0" />{when}
    </span>
  )
}

/** Internal notes about a customer. Never sent to them. */
export function Notes({ contactId }: { contactId: string }) {
  const { byId } = useTeam()
  const [body, setBody] = useState('')
  const notes = useQ<ContactNote[]>(['contact_notes', contactId], () => sb.from('contact_notes').select().eq('contact_id', contactId).order('created_at', { ascending: false }))

  async function add() {
    const text = body.trim()
    if (!text) return
    setBody('')
    await run(sb.from('contact_notes').insert({ contact_id: contactId, body: text }))
  }

  return (
    <div className="space-y-2.5">
      <Input placeholder="Add a note" value={body} onChange={(e) => setBody(e.target.value)} onKeyDown={onEnter(add)} />
      {notes.data?.map((n) => (
        <div key={n.id} className="group rounded-2xl bg-ink/[0.04] px-3.5 py-2.5">
          <div className="whitespace-pre-wrap break-words">{n.body}</div>
          <div className="mt-1 flex items-center gap-1.5 text-[12px] text-faint">
            {byId(n.author_id)?.name ?? 'Unknown'} · {fullTime(n.created_at)}
            <button className="relative ml-auto opacity-0 transition-opacity group-hover:opacity-100 before:absolute before:-inset-3 hover:text-fg touch:opacity-100" aria-label="Delete note" onClick={() => run(sb.from('contact_notes').delete().eq('id', n.id))}>
              <Trash2 size={13} />
            </button>
          </div>
        </div>
      ))}
    </div>
  )
}

/** The newest conversation with a contact, for "Open chat". */
export async function latestConversationId(contactId: string): Promise<string | undefined> {
  const rows = await unwrap<{ id: string }[]>(sb.from('conversations').select('id').eq('contact_id', contactId).order('last_message_at', { ascending: false }).limit(1))
  return rows[0]?.id
}
