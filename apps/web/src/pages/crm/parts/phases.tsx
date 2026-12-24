// Phases: how far a customer is with us (Leads → Warm → … → Buy product). Every customer always has exactly one.
// The team moves customers; only the owner changes the phases themselves (also guarded in the database, 0012).
import { useEffect, useRef, useState, type RefObject } from 'react'
import { ArrowUp, Check, ChevronDown, Pencil, Plus, Trash2 } from 'lucide-react'
import { useMe, useTeam, can } from '@/lib/auth'
import { queryClient, run, sb, useQ } from '@/lib/data'
import { usePhone } from '@/lib/screen'
import type { Contact, Phase, PhaseCount } from '@/lib/types'
import { compact, cx, fullTime } from '@/lib/util'
import { Button, Input, Menu, MenuItem, Modal, Select, Sheet, SWATCH, type Tone } from '@/ui'
import { burst } from './burst'
import { onEnter, Section } from './shared'
import { ColorDot, Swatch } from './tags'

/** More steps than this no longer read as a bar. */
const MAX_PHASES = 8

export function usePhases(): Phase[] {
  return useQ<Phase[]>(['phases'], () => sb.from('phases').select().order('position').order('created_at')).data ?? []
}

function usePhaseCounts(): PhaseCount[] {
  return useQ<PhaseCount[]>(['contacts+phases', 'counts'], () => sb.rpc('phase_counts')).data ?? []
}

/** Moves a customer. Setting the phase they already have confirms it: the database notes who and when. */
export const setPhase = (contactId: string, phaseId: string) => run(sb.from('contacts').update({ phase_id: phaseId }).eq('id', contactId))

const swatchOf = (p?: Phase) => SWATCH[p?.color as Tone] ?? SWATCH.gray
/** Between one block filling and the next, and how long a block takes. */
const STEP_MS = 70
const FILL_MS = 220

/** The moment after a move: a burst for a step up, more for reaching the last phase, only a glow for a step back. */
export function celebrate(el: Element | null | undefined, phases: Phase[], from: number, to: number, delay = 0, at = 0.5) {
  if (!el || to < 0) return
  const power = to < from ? 'soft' : to === from ? 'small' : to === phases.length - 1 ? 'max' : 'full'
  burst(el, { at, swatch: swatchOf(phases[to]), power, delay })
}

/**
 * Where a customer is, and moving them. A move shows at once (the bar fills while it saves) and is celebrated only when
 * it is really saved; if saving fails, the bar goes back.
 */
function useMove(c: Contact, phases: Phase[]) {
  const [moving, setMoving] = useState<string | null>(null)
  const bar = useRef<HTMLSpanElement>(null)
  useEffect(() => setMoving(null), [c.phase_id, c.phase_at]) // the saved phase has arrived
  const at = phases.findIndex((p) => p.id === (moving ?? c.phase_id))
  async function move(id: string) {
    const to = phases.findIndex((p) => p.id === id)
    if (id === c.phase_id && c.phase_at) return // already there and checked
    const started = performance.now()
    const el = bar.current
    setMoving(id)
    if ((await setPhase(c.id, id)) === undefined) return setMoving(null)
    const filled = Math.max(0, to - at - 1) * STEP_MS + FILL_MS
    celebrate(el, phases, at, to, Math.max(0, filled - (performance.now() - started)), (to + 1) / phases.length)
  }
  return { at, checked: Boolean(moving ?? c.phase_at), bar, move }
}

/** One small block per phase, filled up to where the customer is. Grey while nobody has checked it. */
function Steps({ phases, at, checked, bar, className }: { phases: Phase[]; at: number; checked: boolean; bar?: RefObject<HTMLSpanElement | null>; className?: string }) {
  const fill = checked ? swatchOf(phases[at]) : SWATCH.gray
  // Blocks fill one after another, starting from where the customer was.
  const before = useRef(at)
  const from = before.current
  useEffect(() => { before.current = at }, [at])
  return (
    <span ref={bar} aria-hidden className={cx('flex gap-[3px]', className)}>
      {phases.map((p, i) => (
        <span key={p.id} className="h-1 flex-1 overflow-hidden rounded-full bg-ink/[0.1]">
          <span
            style={{ transitionDuration: `${FILL_MS}ms`, transitionDelay: `${Math.max(0, Math.min(i, at) - from - 1) * STEP_MS}ms` }}
            className={cx('block h-full origin-left rounded-full transition-[transform,background-color] ease-out motion-reduce:transition-none', fill, i > at && 'scale-x-0')}
          />
        </span>
      ))}
    </span>
  )
}

function PhaseChoices({ phases, current, onPick }: { phases: Phase[]; current?: string; onPick: (id: string) => void }) {
  return (
    <>
      {phases.map((p) => (
        <MenuItem key={p.id} active={p.id === current} onClick={() => onPick(p.id)}>
          <Swatch tone={p.color} />
          {p.name}
          {p.id === current && <Check size={14} strokeWidth={2} className="ml-auto" />}
        </MenuItem>
      ))}
    </>
  )
}

/** In the contacts list: the phase and its bar. Click to move the customer; on a phone it only shows, so scrolling never changes it. */
export function PhaseCell({ contact: c, phases }: { contact: Contact; phases: Phase[] }) {
  const phone = usePhone()
  const { at, checked, bar, move } = useMove(c, phases)
  if (at < 0) return null
  const face = (
    <>
      <span className={cx('block truncate text-left text-[13px] max-lg:text-[12.5px]', !checked && 'text-muted')}>{phases[at].name}</span>
      <Steps phases={phases} at={at} checked={checked} bar={bar} className="mt-1.5 max-lg:mt-0 max-lg:w-24" />
    </>
  )
  if (phone) return <div className="mt-1.5 flex items-center gap-2.5">{face}</div>
  return (
    <span onClick={(e) => e.stopPropagation()}>
      <Menu align="left" trigger={
        <button aria-label={`Phase of ${c.name || c.username || 'this customer'}: ${phases[at].name}`} title={checked ? undefined : 'Started here on their own. Nobody has checked it yet.'} className="-mx-2.5 w-44 rounded-xl px-2.5 py-1.5 transition-colors hover:bg-ink/[0.06]">
          {face}
        </button>
      }>
        {(close) => <PhaseChoices phases={phases} current={phases[at].id} onPick={(id) => { close(); move(id) }} />}
      </Menu>
    </span>
  )
}

/** The phase in a customer's profile and beside the chat. Give it the customer's id as `key`. */
export function PhaseSection({ contact: c }: { contact: Contact }) {
  const phases = usePhases()
  const { byId } = useTeam()
  const { at, checked, bar, move } = useMove(c, phases)
  if (at < 0) return null
  const who = byId(c.phase_by)?.name.split(' ')[0]
  return (
    <Section
      title="Phase"
      action={checked
        ? <span className="text-[12px] text-faint">{[who, fullTime(c.phase_at)].filter(Boolean).join(' · ')}</span>
        : <Button size="sm" variant="ghost" icon={Check} className="-mr-2" onClick={() => move(phases[at].id)}>Confirm</Button>}
    >
      <Menu full align="left" className="w-full" trigger={
        <button aria-label={`Phase: ${phases[at].name}`} className="w-full rounded-xl border border-line bg-ink/[0.03] px-3.5 pt-2.5 pb-3 text-left transition-colors hover:border-line-strong">
          <span className="flex items-center gap-2">
            <Swatch tone={checked ? phases[at].color : 'gray'} />
            <span className="min-w-0 flex-1 truncate font-medium">{phases[at].name}</span>
            <span className="text-[12px] text-faint tabular-nums">{at + 1} of {phases.length}</span>
            <ChevronDown size={14} className="text-muted" />
          </span>
          <Steps phases={phases} at={at} checked={checked} bar={bar} className="mt-2.5" />
        </button>
      }>
        {(close) => <PhaseChoices phases={phases} current={phases[at].id} onPick={(id) => { close(); move(id) }} />}
      </Menu>
      {!checked && <div className="mt-1.5 text-[12px] text-faint">Not checked yet. Confirm it or pick another.</div>}
    </Section>
  )
}

/** Phases as buttons, for the resolve dialog. */
export function PhaseChips({ phases, value, onChange }: { phases: Phase[]; value: string | null; onChange: (id: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {phases.map((p) => (
        <button
          key={p.id}
          aria-pressed={p.id === value}
          onClick={() => onChange(p.id)}
          className={cx(
            'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-[12.5px] transition-colors max-lg:h-10 max-lg:px-4 max-lg:text-[13.5px]',
            p.id === value ? 'border-fg bg-fg text-panel' : 'border-line text-muted hover:border-line-strong hover:text-fg',
          )}
        >
          <Swatch tone={p.color} />
          {p.name}
        </button>
      ))}
    </div>
  )
}

/** What the contacts list is narrowed to: a phase's id, the customers nobody has checked, or everyone (''). */
export const UNCHECKED = 'unchecked'

/** Above the contacts list: every phase with its number of customers. Click one to see only those. */
export function PhaseStrip({ value, onChange, onManage }: { value: string; onChange: (v: string) => void; onManage: () => void }) {
  const phases = usePhases()
  const counts = usePhaseCounts()
  const me = useMe()
  if (!phases.length) return null
  const of = (id: string) => counts.find((c) => c.phase_id === id)?.contacts ?? 0
  const unchecked = counts.reduce((n, c) => n + c.unchecked, 0)
  const pick = (v: string) => onChange(v === value ? '' : v)
  return (
    <div className="mb-4">
      <div className="max-lg:no-scrollbar flex gap-2 max-lg:-mx-4 max-lg:overflow-x-auto max-lg:px-4">
        {phases.map((p) => (
          <button
            key={p.id}
            aria-pressed={value === p.id}
            onClick={() => pick(p.id)}
            className={cx(
              'min-w-0 flex-1 rounded-2xl border px-4 pt-3 pb-3.5 text-left transition-colors max-lg:min-w-[112px] max-lg:shrink-0 max-lg:px-3.5',
              value === p.id ? 'border-line-strong bg-ink/[0.07]' : 'border-line bg-ink/[0.015] hover:border-line-strong',
            )}
          >
            <span className="block truncate text-[12.5px] text-muted">{p.name}</span>
            <span className="mt-0.5 block text-[22px] font-medium tracking-[-0.03em]">{compact(of(p.id))}</span>
            <span className={cx('mt-2 block h-1 rounded-full', SWATCH[p.color as Tone] ?? SWATCH.gray)} />
          </button>
        ))}
      </div>
      <div className="mt-2 flex min-h-7 items-center gap-3 px-1 text-[12.5px] text-muted">
        {(unchecked > 0 || value === UNCHECKED) && (
          <button aria-pressed={value === UNCHECKED} onClick={() => pick(UNCHECKED)} className="relative underline-offset-4 before:absolute before:-inset-2 hover:text-fg hover:underline">
            {value === UNCHECKED ? 'Show everyone' : `${compact(unchecked)} not checked yet`}
          </button>
        )}
        {can.owner(me.role) && (
          <button onClick={onManage} className="relative ml-auto inline-flex items-center gap-1.5 before:absolute before:-inset-2 hover:text-fg">
            <Pencil size={12} /> Edit phases
          </button>
        )}
      </div>
    </div>
  )
}

/** The owner's editor: add, rename, recolour, reorder and remove phases. Customers keep their phase through all of it. */
export function PhasesSheet({ onClose }: { onClose: () => void }) {
  const phases = usePhases()
  const counts = usePhaseCounts()
  const [name, setName] = useState('')
  const [removing, setRemoving] = useState<Phase | null>(null)
  const refresh = () => queryClient.invalidateQueries({ predicate: (q) => /phases|contacts/.test(String(q.queryKey[0])) })
  const save = async (p: Phase, patch: Partial<Phase>) => { await run(sb.from('phases').update(patch).eq('id', p.id)); refresh() }

  async function add() {
    const label = name.trim()
    if (!label) return
    if (await run(sb.from('phases').insert({ name: label, position: Math.max(-1, ...phases.map((p) => p.position)) + 1 })) === undefined) return
    setName('')
    refresh()
  }
  /** Swaps with the phase above; all positions are saved in one go. */
  async function moveUp(i: number) {
    const order = [...phases]
    ;[order[i - 1], order[i]] = [order[i], order[i - 1]]
    await run(sb.from('phases').upsert(order.map((p, position) => ({ id: p.id, name: p.name, color: p.color, position }))))
    refresh()
  }

  return (
    <Sheet title="Phases" onClose={onClose}>
      <p className="text-[13px] text-muted">
        The steps a customer goes through, in order. Every customer is always in one of them, and new customers start in the first. Changes apply to the whole team.
      </p>
      <div className="space-y-1.5">
        {phases.map((p, i) => (
          <div key={p.id} className="flex items-center gap-1.5">
            <ColorDot value={p.color} onChange={(color) => save(p, { color })} />
            <Input
              key={p.name}
              aria-label={`Name of phase ${i + 1}`}
              defaultValue={p.name}
              maxLength={40}
              onBlur={(e) => {
                const next = e.target.value.trim()
                if (!next) e.target.value = p.name
                else if (next !== p.name) save(p, { name: next })
              }}
              onKeyDown={onEnter(() => (document.activeElement as HTMLElement)?.blur())}
            />
            <span title="Customers in this phase" className="w-10 shrink-0 text-right text-[12.5px] text-faint tabular-nums">{compact(counts.find((c) => c.phase_id === p.id)?.contacts ?? 0)}</span>
            <Button variant="ghost" size="sm" icon={ArrowUp} aria-label={`Move ${p.name} up`} disabled={i === 0} onClick={() => moveUp(i)} />
            <Button variant="ghost" size="sm" icon={Trash2} aria-label={`Remove ${p.name}`} disabled={phases.length < 2} onClick={() => setRemoving(p)} />
          </div>
        ))}
      </div>
      {phases.length < MAX_PHASES ? (
        <div className="flex items-center gap-2">
          <Input placeholder="New phase" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} onKeyDown={onEnter(add)} />
          <Button icon={Plus} onClick={add}>Add</Button>
        </div>
      ) : <div className="text-[12.5px] text-faint">{MAX_PHASES} phases is the most. Remove one to add another.</div>}
      {removing && (
        <RemovePhase
          phase={removing}
          others={phases.filter((p) => p.id !== removing.id)}
          customers={counts.find((c) => c.phase_id === removing.id)?.contacts ?? 0}
          onClose={() => setRemoving(null)}
          onDone={refresh}
        />
      )}
    </Sheet>
  )
}

/** Removing a phase asks where its customers go, so nobody is left without one. */
function RemovePhase({ phase, others, customers, onClose, onDone }: { phase: Phase; others: Phase[]; customers: number; onClose: () => void; onDone: () => void }) {
  // By default one step back: moving forward would claim progress that did not happen.
  const [to, setTo] = useState((others.findLast((p) => p.position < phase.position) ?? others[0]).id)
  const [busy, setBusy] = useState(false)
  async function remove() {
    setBusy(true)
    const ok = await run(sb.rpc('delete_phase', { p_id: phase.id, p_move_to: to }))
    setBusy(false)
    if (ok === undefined) return
    onDone()
    onClose()
  }
  return (
    <Modal title={`Remove ${phase.name}?`} onClose={onClose} footer={
      <>
        <Button variant="ghost" onClick={onClose}>Cancel</Button>
        <Button variant="danger" busy={busy} onClick={remove}>{customers ? 'Move and remove' : 'Remove'}</Button>
      </>
    }>
      <label className="block">
        <div className="mb-1.5 text-[13px] text-muted">
          {customers ? `Move its ${customers} ${customers === 1 ? 'customer' : 'customers'} to` : 'No customers are in it now. Anyone added meanwhile goes to'}
        </div>
        <Select value={to} onChange={(e) => setTo(e.target.value)}>
          {others.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      </label>
    </Modal>
  )
}
