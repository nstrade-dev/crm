// Tags: plain labels ("iseng") and labels inside a group ("Source · Instagram"), each with a colour from the preset palette.
import { useState, type ReactNode } from 'react'
import { Check, Plus, Trash2 } from 'lucide-react'
import { run, sb, useQ } from '@/lib/data'
import type { Tag, TagGroup } from '@/lib/types'
import { cx } from '@/lib/util'
import { Button, ColorPicker, Confirm, Input, Menu, MenuItem, Pill, Sheet, SWATCH, Toggle, type Tone } from '@/ui'
import { onEnter } from './shared'

export const TAG_TABLES = 'tags+tag_groups'

export function useTagGroups(): TagGroup[] {
  return useQ<TagGroup[]>(['tag_groups'], () => sb.from('tag_groups').select().order('position').order('name')).data ?? []
}

export function useAllTags(): Tag[] {
  return useQ<Tag[]>(['tags'], () => sb.from('tags').select().order('position').order('name')).data ?? []
}

/** Tags and groups together, with lookups. */
export function useTagBook() {
  const tags = useAllTags()
  const groups = useTagGroups()
  const groupOf = (t: Tag) => groups.find((g) => g.id === t.group_id)
  const byId = (id: string) => tags.find((t) => t.id === id)
  /** Plain tags first, then each group's tags, in their order. */
  const sorted = [...tags].sort((a, b) => {
    const ga = groupOf(a)?.position ?? -1
    const gb = groupOf(b)?.position ?? -1
    return ga - gb || (a.group_id ?? '').localeCompare(b.group_id ?? '') || a.position - b.position || a.name.localeCompare(b.name)
  })
  return { tags: sorted, groups, groupOf, byId }
}

/** "Source · Instagram" as a coloured label; plain tags show just their name. */
export function TagPill({ tag, group, onRemove, className }: { tag: Tag; group?: TagGroup; onRemove?: () => void; className?: string }) {
  return (
    <Pill tone={tag.color} onRemove={onRemove} className={className}>
      {group && <span className="opacity-60">{group.name} ·</span>}
      {tag.name}
    </Pill>
  )
}

export function Swatch({ tone, className }: { tone: string; className?: string }) {
  return <span className={cx('inline-block size-2 shrink-0 rounded-full', SWATCH[tone as Tone] ?? SWATCH.gray, className)} />
}

/** The list inside a "pick a tag" menu: grouped, filtered by what was typed. */
export function TagChoices({ query, exclude = [], onPick, canCreate }: { query: string; exclude?: string[]; onPick: (tag: Tag) => void; canCreate?: boolean }) {
  const { tags, groups } = useTagBook()
  const q = query.trim().toLowerCase()
  const fits = (t: Tag) => !exclude.includes(t.id) && (!q || t.name.toLowerCase().includes(q) || (groups.find((g) => g.id === t.group_id)?.name.toLowerCase().includes(q) ?? false))
  const sections: { title?: string; items: Tag[] }[] = [
    { items: tags.filter((t) => !t.group_id && fits(t)) },
    ...groups.map((g) => ({ title: g.name, items: tags.filter((t) => t.group_id === g.id && fits(t)) })),
  ].filter((s) => s.items.length)

  if (!sections.length) return <div className="px-3 py-2 text-[13px] text-muted">{q ? (canCreate ? 'Press Enter to create it' : 'No matching tags') : 'No tags yet'}</div>
  return (
    <>
      {sections.map((s, i) => (
        <div key={s.title ?? 'plain'} className={cx(i > 0 && 'mt-1 border-t border-line pt-1')}>
          {s.title && <div className="px-3 pt-1.5 pb-1 text-[11.5px] text-faint">{s.title}</div>}
          {s.items.map((t) => (
            <MenuItem key={t.id} onClick={() => onPick(t)}>
              <Swatch tone={t.color} />
              {t.name}
            </MenuItem>
          ))}
        </div>
      ))}
    </>
  )
}

// ── Managing tags ─────────────────────────────────────────

function ColorDot({ value, onChange }: { value: string; onChange: (tone: Tone) => void }) {
  return (
    <Menu align="left" trigger={
      <button type="button" aria-label="Colour" className="flex size-9 shrink-0 items-center justify-center rounded-xl hover:bg-ink/[0.06]">
        <span className={cx('size-3.5 rounded-full', SWATCH[value as Tone] ?? SWATCH.gray)} />
      </button>
    }>
      {(close) => <div className="w-[136px] p-1"><ColorPicker value={value} onChange={(t) => { onChange(t); close() }} /></div>}
    </Menu>
  )
}

function TagRow({ tag, onDelete }: { tag: Tag; onDelete: () => void }) {
  const rename = (name: string) => name.trim() && name.trim() !== tag.name && run(sb.from('tags').update({ name: name.trim() }).eq('id', tag.id))
  return (
    <div className="group flex items-center gap-1.5">
      <ColorDot value={tag.color} onChange={(color) => run(sb.from('tags').update({ color }).eq('id', tag.id))} />
      <Input defaultValue={tag.name} onBlur={(e) => rename(e.target.value)} onKeyDown={onEnter(() => (document.activeElement as HTMLElement)?.blur())} className="!h-9" />
      <Button variant="ghost" size="sm" icon={Trash2} aria-label={`Delete ${tag.name}`} onClick={onDelete} className="opacity-0 group-hover:opacity-100 focus:opacity-100" />
    </div>
  )
}

function AddTag({ group, count }: { group?: TagGroup; count: number }) {
  const [name, setName] = useState('')
  async function add() {
    const label = name.trim()
    if (!label) return
    setName('')
    await run(sb.from('tags').insert({ name: label, group_id: group?.id ?? null, color: group?.color ?? 'gray', position: count }))
  }
  return (
    <div className="flex items-center gap-1.5">
      <span className="flex size-9 shrink-0 items-center justify-center text-faint"><Plus size={15} /></span>
      <Input placeholder={group ? `Add to ${group.name}` : 'New tag'} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={onEnter(add)} onBlur={add} className="!h-9" />
      <span className="w-7.5 shrink-0" />
    </div>
  )
}

function Setting({ label, hint, on, onChange }: { label: string; hint: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className="flex cursor-pointer items-start justify-between gap-4 py-1">
      <span>
        <span className="block text-[13px]">{label}</span>
        <span className="block text-[12px] text-muted">{hint}</span>
      </span>
      <Toggle on={on} onChange={onChange} />
    </label>
  )
}

function Block({ children }: { children: ReactNode }) {
  return <section className="space-y-1.5 rounded-3xl border border-line p-4">{children}</section>
}

/** Every tag and group, in a side panel: rename, recolour, regroup, delete. */
export function TagsSheet({ onClose }: { onClose: () => void }) {
  const { tags, groups } = useTagBook()
  const [removing, setRemoving] = useState<{ table: 'tags' | 'tag_groups'; id: string; name: string } | null>(null)
  const [groupName, setGroupName] = useState('')
  const update = (g: TagGroup, patch: Partial<TagGroup>) => run(sb.from('tag_groups').update(patch).eq('id', g.id))

  async function addGroup() {
    const name = groupName.trim()
    if (!name) return
    setGroupName('')
    await run(sb.from('tag_groups').insert({ name, position: groups.length }))
  }
  const plain = tags.filter((t) => !t.group_id)

  return (
    <Sheet title="Tags" onClose={onClose} width={520}>
      <p className="text-[13px] text-muted">
        A group holds related tags, like <span className="text-fg">Source</span> → Instagram, TikTok. Reports and the Calendar can count any of them.
      </p>

      <Block>
        <div className="mb-1 text-[13px] font-medium">Plain tags</div>
        {plain.map((t) => <TagRow key={t.id} tag={t} onDelete={() => setRemoving({ table: 'tags', id: t.id, name: t.name })} />)}
        <AddTag count={plain.length} />
      </Block>

      {groups.map((g) => {
        const own = tags.filter((t) => t.group_id === g.id)
        return (
          <Block key={g.id}>
            <div className="group flex items-center gap-1.5">
              <ColorDot value={g.color} onChange={(color) => update(g, { color })} />
              <Input
                defaultValue={g.name}
                onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== g.name && update(g, { name: e.target.value.trim() })}
                className="!h-9 font-medium"
              />
              <Button variant="ghost" size="sm" icon={Trash2} aria-label={`Delete ${g.name}`} onClick={() => setRemoving({ table: 'tag_groups', id: g.id, name: `${g.name} and its tags` })} className="opacity-0 group-hover:opacity-100 focus:opacity-100" />
            </div>
            <div className="space-y-1.5 pl-3">
              {own.map((t) => <TagRow key={t.id} tag={t} onDelete={() => setRemoving({ table: 'tags', id: t.id, name: t.name })} />)}
              <AddTag group={g} count={own.length} />
              <div className="space-y-1 border-t border-line pt-2.5 pl-1">
                <Setting label="One per customer" hint="Picking another replaces it, like a customer's source." on={g.single} onChange={(single) => update(g, { single })} />
                <Setting label="Mark on messages" hint="Offered when right-clicking a message; counted on the day it was marked." on={g.on_messages} onChange={(on_messages) => update(g, { on_messages })} />
              </div>
            </div>
          </Block>
        )
      })}

      <div className="flex items-center gap-1.5">
        <Input placeholder="New group, e.g. Source" value={groupName} onChange={(e) => setGroupName(e.target.value)} onKeyDown={onEnter(addGroup)} />
        <Button icon={Plus} onClick={addGroup}>Add group</Button>
      </div>

      {removing && (
        <Confirm title={`Delete ${removing.name}?`} onClose={() => setRemoving(null)} onConfirm={async () => { await run(sb.from(removing.table).delete().eq('id', removing.id)) }} />
      )}
    </Sheet>
  )
}

// ── Choosing which tags a view counts ─────────────────────

/**
 * The tags a view (Calendar, Daily report) shows, remembered on this device.
 * Until someone picks, it shows the tags offered on messages (NDA, Interest …).
 */
export function useShownTags(scope: string): [string[], (ids: string[]) => void] {
  const { tags, groups } = useTagBook()
  const key = `shown-tags:${scope}`
  const [saved, setSaved] = useState<string[] | null>(() => {
    try {
      const raw = localStorage.getItem(key)
      return raw ? (JSON.parse(raw) as string[]) : null
    } catch {
      return null
    }
  })
  const fallback = tags.filter((t) => groups.find((g) => g.id === t.group_id)?.on_messages).map((t) => t.id)
  const value = (saved ?? fallback).filter((id) => tags.length === 0 || tags.some((t) => t.id === id))
  const set = (ids: string[]) => {
    setSaved(ids)
    try {
      localStorage.setItem(key, JSON.stringify(ids))
    } catch {
      // Private browsing: the choice lasts until the page is closed.
    }
  }
  return [value, set]
}

/** A button listing every tag with a tick, to choose which ones a view counts. */
export function TagFilter({ value, onChange, onManage, label }: { value: string[]; onChange: (ids: string[]) => void; onManage?: () => void; label: string }) {
  const { tags, groups } = useTagBook()
  const toggle = (id: string) => onChange(value.includes(id) ? value.filter((v) => v !== id) : [...value, id])
  const sections = [
    { title: undefined as string | undefined, items: tags.filter((t) => !t.group_id) },
    ...groups.map((g) => ({ title: g.name, items: tags.filter((t) => t.group_id === g.id) })),
  ].filter((s) => s.items.length)

  return (
    <Menu trigger={<Button>{label}{value.length > 0 && <span className="text-muted tabular-nums">{value.length}</span>}</Button>}>
      {() => (
        <div className="w-60">
          {!sections.length && <div className="px-3 py-2 text-[13px] text-muted">No tags yet</div>}
          {sections.map((s, i) => (
            <div key={s.title ?? 'plain'} className={cx(i > 0 && 'mt-1 border-t border-line pt-1')}>
              {s.title && <div className="px-3 pt-1.5 pb-1 text-[11.5px] text-faint">{s.title}</div>}
              {s.items.map((t) => (
                <MenuItem key={t.id} onClick={() => toggle(t.id)}>
                  <Swatch tone={t.color} />
                  <span className="flex-1">{t.name}</span>
                  <Check size={14} strokeWidth={2} className={cx(!value.includes(t.id) && 'invisible')} />
                </MenuItem>
              ))}
            </div>
          ))}
          {onManage && (
            <div className="mt-1 border-t border-line pt-1">
              <MenuItem onClick={onManage}>Manage tags…</MenuItem>
            </div>
          )}
        </div>
      )}
    </Menu>
  )
}
