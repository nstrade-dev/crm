import { useEffect, useMemo, useState, type DragEvent, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, ArrowUpRight, ChevronDown, ChevronRight, Copy, Headset, Home, Link2, MessageSquare, Play, Plus, RotateCcw, Sparkles, Trash2, Undo2, X, type LucideIcon } from 'lucide-react'
import { useTeam } from '@/lib/auth'
import { queryClient, run, sb, useQ } from '@/lib/data'
import { toast } from '@/lib/toast'
import type { ChatMenu, MenuNode } from '@/lib/types'
import { cx } from '@/lib/util'
import { Button, Card, Empty, Field, Input, Modal, Page, Segmented, Select, Spinner, Textarea, Toggle } from '@/ui'
import { ROOT, addChild, blank, canMove, count, duplicateNode, issue, issues, kids, moveNode, navOf, patchNode, pathTo, removeNode, screenOf, shiftNode, toDraft, type Draft, type Where } from './menuTree'
import { onEnter, useBots, useTags } from './shared'

const TYPES: Record<MenuNode['type'], { label: string; icon: LucideIcon; placeholder: string }> = {
  menu: { label: 'Screen', icon: MessageSquare, placeholder: 'Message' },
  link: { label: 'Link', icon: Link2, placeholder: '' },
  ai: { label: 'AI', icon: Sparkles, placeholder: 'Ask me anything' },
  team: { label: 'Team', icon: Headset, placeholder: 'A teammate will reply here shortly' },
}
const TYPE_OPTIONS = (Object.keys(TYPES) as MenuNode['type'][]).map((value) => ({ value, label: TYPES[value].label }))
const START = 'Start'
const nameOf = (n: MenuNode) => (n.id === ROOT ? START : n.label)

export function Chatbot({ tabs }: { tabs: ReactNode }) {
  const bots = useBots().data ?? []
  const menus = useQ<ChatMenu[]>(['menus'], () => sb.from('menus').select())
  const [scope, setScope] = useState('')

  if (menus.isLoading) return <Page title="Automation" tabs={tabs}><Spinner /></Page>
  if (menus.error) return <Page title="Automation" tabs={tabs}><Empty>{menus.error.message}</Empty></Page>

  // One menu can serve every bot; a bot with its own menu uses that instead.
  const picker = bots.length > 1 && (
    <Select aria-label="Bot" value={scope} onChange={(e) => setScope(e.target.value)} className="!h-9 !w-40">
      <option value="">All bots</option>
      {bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
    </Select>
  )
  return <Builder key={scope} tabs={tabs} picker={picker} scope={scope} saved={menus.data?.find((m) => (m.bot_id ?? '') === scope)} />
}

function Builder({ tabs, picker, scope, saved }: { tabs: ReactNode; picker: ReactNode; scope: string; saved?: ChatMenu }) {
  const base = useMemo(() => toDraft(saved), [saved])
  const storeKey = `chatbot-draft:${scope || 'all'}`
  // Unsaved work is kept in the browser, so switching tabs or reloading never loses it.
  const [draft, setDraft] = useState<Draft>(() => {
    try { const kept = localStorage.getItem(storeKey); return kept ? toDraft(JSON.parse(kept)) : base } catch { return base }
  })
  const [past, setPast] = useState<Draft[]>([])
  const [selected, setSelected] = useState(ROOT)
  const [focus, setFocus] = useState<string | null>(null)
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState(false)

  const dirty = JSON.stringify(draft) !== JSON.stringify(base)
  useEffect(() => {
    if (dirty) localStorage.setItem(storeKey, JSON.stringify(draft))
    else localStorage.removeItem(storeKey)
  }, [draft, dirty, storeKey])

  const path = pathTo(draft.tree, selected) ?? [draft.tree]
  const node = path.at(-1)!
  const problems = useMemo(() => issues(draft.tree), [draft.tree])

  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }))
  /** Changes to the shape of the tree can be undone; typing uses the text field's own undo. */
  const reshape = (tree: MenuNode) => {
    if (tree === draft.tree) return
    setPast((p) => [...p.slice(-49), draft])
    set({ tree })
  }
  const edit = (id: string, patch: Partial<MenuNode>) => set({ tree: patchNode(draft.tree, id, patch) })

  const select = (id: string) => { setSelected(id); setFocus(null) }

  function undo() {
    const last = past.at(-1)
    if (!last) return
    setDraft(last)
    setPast(past.slice(0, -1))
  }
  function add(parentId: string) {
    const child = blank()
    reshape(addChild(draft.tree, parentId, child))
    setSelected(parentId)
    setFocus(child.id)
  }
  function remove(id: string) {
    const parent = pathTo(draft.tree, id)?.at(-2)
    if (!parent) return
    // If the screen being looked at goes away with it, step up to what is left.
    if (path.some((n) => n.id === id)) setSelected(parent.id)
    reshape(removeNode(draft.tree, id))
  }
  function duplicate(id: string) {
    const copy = duplicateNode(draft.tree, id)
    reshape(copy.tree)
    setSelected(copy.id)
  }
  function discard() {
    setDraft(base)
    setPast([])
  }
  async function save() {
    setBusy(true)
    const clean = toDraft(draft, true)
    const row = { ...clean, bot_id: scope || null, updated_at: new Date().toISOString() }
    const ok = await run(saved ? sb.from('menus').update(row).eq('id', saved.id).select().single() : sb.from('menus').insert(row).select().single())
    if (ok) {
      await queryClient.invalidateQueries({ queryKey: ['menus'] })
      setDraft(clean)
      setPast([])
      toast('Saved', 'ok')
    }
    setBusy(false)
  }

  return (
    <Page
      flush
      title="Automation"
      tabs={tabs}
      filters={
        <>
          {picker}
          <Button variant="ghost" icon={Undo2} aria-label="Undo" title="Undo" disabled={!past.length} onClick={undo} />
          <Button icon={Play} onClick={() => setPreview(true)}>Preview</Button>
          <label className="flex cursor-pointer items-center gap-2 px-1 text-[13px] text-muted">
            <Toggle on={draft.enabled} onChange={(enabled) => set({ enabled })} />
            Live
          </label>
        </>
      }
      actions={
        <>
          {dirty && <Button variant="ghost" onClick={discard}>Discard</Button>}
          {problems.length ? (
            <Button className="!text-warn" onClick={() => select(problems[0].id)}>{problems.length} to fix</Button>
          ) : (
            <Button variant="primary" busy={busy} disabled={!dirty} onClick={save}>Save</Button>
          )}
        </>
      }
    >
      <div className="flex h-full min-h-0 gap-4 px-8 pb-8 max-lg:px-4 max-lg:pb-4">
        {/* No room for the overview on a phone: the path on top and the arrows beside each button lead everywhere. */}
        <Card className="w-[300px] shrink-0 overflow-y-auto p-2 max-lg:hidden">
          <Tree
            tree={draft.tree}
            selected={node.id}
            bad={new Set(problems.map((p) => p.id))}
            onSelect={select}
            onAdd={add}
            onMove={(id, target, where) => reshape(moveNode(draft.tree, id, target, where))}
          />
        </Card>
        <Card className="min-w-0 flex-1 overflow-y-auto">
          <Editor
            key={node.id}
            draft={draft}
            path={path}
            focus={focus}
            set={set}
            edit={edit}
            onSelect={select}
            onAdd={add}
            onRemove={remove}
            onDuplicate={duplicate}
            onShift={(id, by) => reshape(shiftNode(draft.tree, id, by))}
            onType={(type) => reshape(patchNode(draft.tree, node.id, { type }))}
          />
        </Card>
      </div>
      {preview && <Preview draft={draft} onClose={() => setPreview(false)} />}
    </Page>
  )
}

// ── The tree: every screen at a glance. Click to open, drag to rearrange. ──

interface TreeProps {
  tree: MenuNode
  selected: string
  bad: Set<string>
  onSelect: (id: string) => void
  onAdd: (parentId: string) => void
  onMove: (id: string, targetId: string, where: Where) => void
}

function Tree(props: TreeProps) {
  const [closed, setClosed] = useState<Set<string>>(new Set())
  const [dragging, setDragging] = useState<string | null>(null)
  const [over, setOver] = useState<{ id: string; where: Where } | null>(null)
  const toggle = (id: string) => setClosed((s) => { const next = new Set(s); if (!next.delete(id)) next.add(id); return next })

  function spot(e: DragEvent, n: MenuNode): Where {
    const box = e.currentTarget.getBoundingClientRect()
    const y = (e.clientY - box.top) / box.height
    if (n.id === ROOT) return 'inside'
    if (n.type === 'menu') return y < 0.3 ? 'before' : y > 0.7 ? 'after' : 'inside'
    return y < 0.5 ? 'before' : 'after'
  }

  const branch = (n: MenuNode, depth: number): ReactNode => {
    const children = kids(n)
    const open = !closed.has(n.id)
    const Icon = n.id === ROOT ? Home : TYPES[n.type].icon
    const drop = over?.id === n.id ? over.where : null
    return (
      <div key={n.id}>
        <div
          draggable={n.id !== ROOT}
          onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; setDragging(n.id) }}
          onDragEnd={() => { setDragging(null); setOver(null) }}
          onDragOver={(e) => {
            if (!dragging) return
            const where = spot(e, n)
            if (!canMove(props.tree, dragging, n.id, where)) return setOver(null)
            e.preventDefault()
            if (over?.id !== n.id || over.where !== where) setOver({ id: n.id, where })
          }}
          onDrop={(e) => {
            e.preventDefault()
            if (dragging && over) props.onMove(dragging, over.id, over.where)
            setDragging(null)
            setOver(null)
          }}
          onClick={() => props.onSelect(n.id)}
          style={{ paddingLeft: 6 + depth * 18 }}
          className={cx(
            'group relative flex h-9 cursor-pointer items-center gap-1.5 rounded-xl pr-1 text-[13.5px] transition-colors',
            props.selected === n.id ? 'bg-ink/[0.08]' : 'hover:bg-ink/[0.04]',
            drop === 'inside' && 'ring-1 ring-line-strong ring-inset',
            dragging === n.id && 'opacity-40',
          )}
        >
          {drop && drop !== 'inside' && <span className={cx('pointer-events-none absolute right-1 left-1 h-0.5 rounded-full bg-fg', drop === 'before' ? '-top-px' : '-bottom-px')} />}
          <button
            aria-label={open ? 'Collapse' : 'Expand'}
            onClick={(e) => { e.stopPropagation(); toggle(n.id) }}
            className={cx('flex size-5 shrink-0 items-center justify-center rounded-md text-faint hover:text-fg', !children.length && 'invisible')}
          >
            {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
          </button>
          <Icon size={14} strokeWidth={1.7} className="shrink-0 text-muted" />
          <span className={cx('min-w-0 flex-1 truncate', !nameOf(n) && 'text-faint')}>{nameOf(n) || 'Untitled'}</span>
          {props.bad.has(n.id) && <span className="size-1.5 shrink-0 rounded-full bg-warn" />}
          {n.type === 'menu' && (
            <Button variant="ghost" size="sm" icon={Plus} aria-label="Add button" title="Add button" className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={(e) => { e.stopPropagation(); props.onAdd(n.id) }} />
          )}
        </div>
        {open && children.map((c) => branch(c, depth + 1))}
      </div>
    )
  }
  return <>{branch(props.tree, 0)}</>
}

// ── The editor: one screen, laid out the way the customer will see it. ──

interface EditorProps {
  draft: Draft
  path: MenuNode[]
  focus: string | null
  set: (patch: Partial<Draft>) => void
  edit: (id: string, patch: Partial<MenuNode>) => void
  onSelect: (id: string) => void
  onAdd: (parentId: string) => void
  onRemove: (id: string) => void
  onDuplicate: (id: string) => void
  onShift: (id: string, by: -1 | 1) => void
  onType: (type: MenuNode['type']) => void
}

function Editor({ draft, path, focus, set, edit, onSelect, onAdd, onRemove, onDuplicate, onShift, onType }: EditorProps) {
  const { team } = useTeam()
  const tags = useTags()
  const node = path.at(-1)!
  const parent = path.at(-2)
  const isRoot = node.id === ROOT
  const index = parent ? parent.children.findIndex((c) => c.id === node.id) : 0
  const problem = issue(node)
  const nav = navOf(draft, path)
  const patch = (p: Partial<MenuNode>) => edit(node.id, p)

  return (
    <div className="mx-auto w-full max-w-[460px] space-y-4 px-6 py-6 max-lg:px-4 max-lg:py-4">
      <div className="flex min-h-8 items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-1 gap-y-0.5 text-[13px]">
          {path.map((n, i) => (
            <span key={n.id} className="flex min-w-0 items-center gap-1">
              {i > 0 && <ChevronRight size={12} className="shrink-0 text-faint" />}
              <button onClick={() => onSelect(n.id)} className={cx('max-w-40 truncate', i === path.length - 1 ? 'font-medium' : 'text-muted hover:text-fg')}>{nameOf(n) || 'Untitled'}</button>
            </span>
          ))}
        </div>
        {!isRoot && (
          <div className="flex shrink-0">
            <Button variant="ghost" size="sm" icon={ArrowUp} aria-label="Move up" title="Move up" disabled={index === 0} onClick={() => onShift(node.id, -1)} />
            <Button variant="ghost" size="sm" icon={ArrowDown} aria-label="Move down" title="Move down" disabled={index === parent!.children.length - 1} onClick={() => onShift(node.id, 1)} />
            <Button variant="ghost" size="sm" icon={Copy} aria-label="Duplicate" title="Duplicate" onClick={() => onDuplicate(node.id)} />
            <Button variant="ghost" size="sm" icon={Trash2} aria-label="Delete" title={count(node) ? `Delete with its ${count(node)} buttons` : 'Delete'} onClick={() => onRemove(node.id)} />
          </div>
        )}
      </div>

      {!isRoot && (
        <>
          <Input placeholder="Button" maxLength={48} autoFocus={focus === node.id} value={node.label} onChange={(e) => patch({ label: e.target.value })} />
          <Segmented value={node.type} onChange={onType} options={TYPE_OPTIONS} />
        </>
      )}

      {node.type === 'link' ? (
        <Input placeholder="https://" value={node.url} onChange={(e) => patch({ url: e.target.value })} />
      ) : (
        <Textarea
          placeholder={isRoot ? 'Hi {name}' : TYPES[node.type].placeholder}
          maxLength={4000}
          value={node.text}
          onChange={(e) => patch({ text: e.target.value })}
          className="!min-h-28 !rounded-[20px] !rounded-bl-md"
        />
      )}

      {problem && <div className="text-[12.5px] text-warn">{problem}</div>}

      {/* The buttons under the message. Type a name, press Enter for the next one, › to open what it leads to. */}
      {node.type === 'menu' && (
        <div className="space-y-1.5">
          {node.children.map((c) => {
            const Icon = TYPES[c.type].icon
            return (
              <div key={c.id} className={cx('group flex h-10 items-center gap-1 rounded-xl bg-ink/[0.07] pr-1 pl-3 max-lg:h-12', issue(c) && 'ring-1 ring-warn/40 ring-inset')}>
                <Icon size={14} strokeWidth={1.7} className="shrink-0 text-muted" />
                <input
                  aria-label="Button name"
                  placeholder="Button"
                  maxLength={48}
                  autoFocus={focus === c.id}
                  value={c.label}
                  onChange={(e) => edit(c.id, { label: e.target.value })}
                  onKeyDown={onEnter(() => onAdd(node.id))}
                  className="min-w-0 flex-1 bg-transparent text-center text-[13.5px] font-medium outline-none"
                />
                <Button variant="ghost" size="sm" icon={X} aria-label="Delete button" title="Delete" className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 touch:opacity-100" onClick={() => onRemove(c.id)} />
                <Button variant="ghost" size="sm" icon={ChevronRight} aria-label="Open" title="Open" onClick={() => onSelect(c.id)} />
              </div>
            )
          })}
          <button onClick={() => onAdd(node.id)} className="flex h-10 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed max-lg:h-12 border-line-strong text-[13px] text-muted transition-colors hover:bg-ink/[0.04] hover:text-fg">
            <Plus size={14} />
            Button
          </button>
        </div>
      )}
      {node.type !== 'link' && nav.length > 0 && (
        <div className="flex gap-1.5">
          {nav.map((b) => <span key={b.label} className="flex h-10 min-w-0 flex-1 items-center justify-center truncate rounded-xl bg-ink/[0.03] px-3 text-[13px] text-faint">{b.label}</span>)}
        </div>
      )}

      {node.type !== 'link' && !isRoot && (
        <div className="grid grid-cols-2 gap-3 pt-2">
          <Field label="Tag the customer">
            <Input list="menu-tags" value={node.tag} onChange={(e) => patch({ tag: e.target.value })} />
            <datalist id="menu-tags">{tags.map((t) => <option key={t.id} value={t.name} />)}</datalist>
          </Field>
          {node.type === 'team' && (
            <Field label="Assign to">
              <Select value={node.assignee_id} onChange={(e) => patch({ assignee_id: e.target.value })}>
                <option value="">Anyone</option>
                {team.filter((p) => p.active && p.role !== 'creator').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </Field>
          )}
        </div>
      )}

      {isRoot && (
        <div className="grid grid-cols-2 gap-3 border-t border-line pt-5">
          <Field label="When a customer types instead" className="col-span-2">
            <Select value={draft.fallback} onChange={(e) => set({ fallback: e.target.value as Draft['fallback'] })}>
              <option value="menu">Show this menu again</option>
              <option value="ai">The AI answers</option>
              <option value="team">Send to the team</option>
            </Select>
          </Field>
          <Field label="Back button">
            <Input maxLength={24} value={draft.back_label} onChange={(e) => set({ back_label: e.target.value })} />
          </Field>
          <Field label="Main menu button">
            <Input maxLength={24} value={draft.home_label} onChange={(e) => set({ home_label: e.target.value })} />
          </Field>
          <Field label="Start over after quiet hours" className="col-span-2">
            <Input type="number" min={0} max={720} value={draft.resume_hours} onChange={(e) => set({ resume_hours: Math.max(0, Math.min(720, Math.round(Number(e.target.value)) || 0)) })} className="!w-28" />
          </Field>
        </div>
      )}
    </div>
  )
}

// ── Preview: tap through the menu the way a customer would. ──

function Preview({ draft, onClose }: { draft: Draft; onClose: () => void }) {
  const [at, setAt] = useState(ROOT)
  const path = pathTo(draft.tree, at) ?? [draft.tree]
  const node = path.at(-1)!
  const screen = screenOf(draft, path)
  const button = 'flex h-9 min-w-0 flex-1 items-center justify-center gap-1 rounded-xl bg-ink/[0.08] px-3 text-[13px] font-medium transition-colors hover:bg-ink/[0.13]'

  return (
    <Modal title="Preview" onClose={onClose} footer={<Button variant="ghost" icon={RotateCcw} disabled={at === ROOT} onClick={() => setAt(ROOT)}>Restart</Button>}>
      <div className="mx-auto flex min-h-[380px] w-[330px] max-w-full flex-col justify-end gap-1.5 rounded-[26px] border border-line bg-ink/[0.02] p-4">
        <div className="max-w-[92%] self-start rounded-[18px] rounded-bl-md bg-ink/[0.08] px-3.5 py-2.5 whitespace-pre-wrap break-words">{screen.text}</div>
        {screen.rows.map((row, i) => (
          <div key={i} className="flex gap-1.5">
            {row.map((b) =>
              b.url ? (
                <a key={b.label} href={b.url} target="_blank" rel="noreferrer" className={button}><span className="truncate">{b.label}</span><ArrowUpRight size={12} className="shrink-0 text-muted" /></a>
              ) : (
                <button key={b.label + b.to} onClick={() => setAt(b.to!)} className={button}><span className="truncate">{b.label}</span></button>
              ),
            )}
          </div>
        ))}
        {(node.type === 'ai' || node.type === 'team') && (
          <div className="pt-2 text-center text-[12px] text-faint">{node.type === 'ai' ? 'The AI answers from here' : 'The team takes over from here'}</div>
        )}
      </div>
    </Modal>
  )
}
