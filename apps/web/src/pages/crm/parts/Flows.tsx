import { useState, type ReactNode } from 'react'
import { ArrowDown, ArrowUp, Clock, Hand, MessageSquare, Plus, Sparkles, Tag as TagIcon, Ticket as TicketIcon, UserRound, X, Zap, type LucideIcon } from 'lucide-react'
import { useTeam } from '@/lib/auth'
import { run, sb, useQ } from '@/lib/data'
import type { Flow, FlowStep, FlowTrigger } from '@/lib/types'
import { Button, Card, Empty, Field, Input, Page, Row, Rows, Select, Sheet, Spinner, Textarea, Toggle } from '@/ui'
import { RowMenu, useBots, useTags } from './shared'

type Draft = Pick<Flow, 'name' | 'bot_id' | 'enabled' | 'trigger' | 'steps' | 'position'> & { id?: string }
type UrlButton = { text: string; url?: string }

const TRIGGERS: Record<FlowTrigger['type'], { label: string; placeholder?: string }> = {
  command: { label: 'Command', placeholder: 'start' },
  keyword: { label: 'Keyword', placeholder: 'price, harga' },
  first_message: { label: 'First message' },
  any_message: { label: 'Every message' },
}

const STEPS: { type: FlowStep['type']; label: string; icon: LucideIcon; make: () => FlowStep }[] = [
  { type: 'message', label: 'Message', icon: MessageSquare, make: () => ({ type: 'message', text: '' }) },
  { type: 'ai_reply', label: 'AI reply', icon: Sparkles, make: () => ({ type: 'ai_reply' }) },
  { type: 'tag', label: 'Tag', icon: TagIcon, make: () => ({ type: 'tag', tag: '' }) },
  { type: 'assign', label: 'Assign', icon: UserRound, make: () => ({ type: 'assign', profile_id: '' }) },
  { type: 'ticket', label: 'Ticket', icon: TicketIcon, make: () => ({ type: 'ticket', title: '' }) },
  { type: 'handoff', label: 'Hand off', icon: Hand, make: () => ({ type: 'handoff' }) },
  { type: 'wait', label: 'Wait', icon: Clock, make: () => ({ type: 'wait', seconds: 5 }) },
]
const stepInfo = (type: FlowStep['type']) => STEPS.find((s) => s.type === type)!

function triggerSummary(t: FlowTrigger): string {
  if (t.type === 'command') return `/${t.value ?? ''}`
  if (t.type === 'keyword') return `Keyword: ${t.value ?? ''}`
  return TRIGGERS[t.type].label
}

export function Flows({ tabs }: { tabs: ReactNode }) {
  const flows = useQ<Flow[]>(['flows'], () => sb.from('flows').select().order('position').order('created_at'))
  const [editing, setEditing] = useState<Draft | null>(null)
  const blank = (): Draft => ({ name: '', bot_id: null, enabled: true, trigger: { type: 'command', value: 'start' }, steps: [{ type: 'message', text: '' }], position: flows.data?.length ?? 0 })

  return (
    <Page title="Automation" tabs={tabs} actions={<Button variant="primary" icon={Plus} compact onClick={() => setEditing(blank())}>New flow</Button>}>
      {flows.isLoading ? <Spinner /> : !flows.data?.length ? <Empty>No flows</Empty> : (
        <Card>
          <Rows>
            {flows.data.map((f) => (
              <Row key={f.id} onClick={() => setEditing(f)}>
                <Toggle on={f.enabled} onChange={(enabled) => run(sb.from('flows').update({ enabled }).eq('id', f.id))} />
                <div className="contents max-lg:block max-lg:min-w-0 max-lg:flex-1">
                  <div className="min-w-0 flex-1 truncate font-medium">{f.name}</div>
                  <div className="w-56 shrink-0 truncate text-muted max-lg:w-auto max-lg:text-[12.5px]">{triggerSummary(f.trigger)}</div>
                </div>
                <span className="w-16 shrink-0 text-right text-muted tabular-nums">{f.steps.length} {f.steps.length === 1 ? 'step' : 'steps'}</span>
                <RowMenu what={f.name} onDelete={() => run(sb.from('flows').delete().eq('id', f.id))} />
              </Row>
            ))}
          </Rows>
        </Card>
      )}
      {editing && <FlowEditor key={editing.id ?? 'new'} initial={editing} onClose={() => setEditing(null)} />}
    </Page>
  )
}

function FlowEditor({ initial, onClose }: { initial: Draft; onClose: () => void }) {
  const bots = useBots().data ?? []
  const [flow, setFlow] = useState<Draft>(initial)
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<Draft>) => setFlow((f) => ({ ...f, ...patch }))
  const setSteps = (steps: FlowStep[]) => set({ steps })

  const patchStep = (i: number, step: FlowStep) => setSteps(flow.steps.map((s, j) => (j === i ? step : s)))
  const move = (i: number, by: number) => {
    const steps = [...flow.steps]
    ;[steps[i], steps[i + by]] = [steps[i + by], steps[i]]
    setSteps(steps)
  }

  async function save() {
    setBusy(true)
    const { id, ...row } = flow
    const saved = await run(id ? sb.from('flows').update(row).eq('id', id).select().single() : sb.from('flows').insert(row).select().single())
    setBusy(false)
    if (saved) onClose()
  }

  const needsValue = flow.trigger.type === 'command' || flow.trigger.type === 'keyword'
  const valid = flow.name.trim() && (!needsValue || flow.trigger.value?.trim())

  return (
    <Sheet title={initial.id ? initial.name : 'New flow'} width={620} onClose={onClose} footer={<Button variant="primary" busy={busy} disabled={!valid} onClick={save}>Save</Button>}>
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-[1fr_180px]">
        <Input autoFocus={!initial.id} placeholder="Name" value={flow.name} onChange={(e) => set({ name: e.target.value })} />
        <Select aria-label="Bot" value={flow.bot_id ?? ''} onChange={(e) => set({ bot_id: e.target.value || null })}>
          <option value="">All bots</option>
          {bots.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </Select>
      </div>

      {/* The sequence: a trigger, then each step, joined by a thin line. */}
      <div className="relative space-y-3 pt-2 before:absolute before:top-6 before:bottom-5 before:left-4 before:w-px before:bg-line-strong">
        <Node icon={Zap} label="When">
          <div className="grid grid-cols-1 gap-2 lg:grid-cols-[170px_1fr]">
            <Select aria-label="Trigger" value={flow.trigger.type} onChange={(e) => set({ trigger: { type: e.target.value as FlowTrigger['type'], value: '' } })}>
              {(Object.keys(TRIGGERS) as FlowTrigger['type'][]).map((t) => <option key={t} value={t}>{TRIGGERS[t].label}</option>)}
            </Select>
            {needsValue && (
              <div className="relative">
                {flow.trigger.type === 'command' && <span className="absolute top-1/2 left-3.5 -translate-y-1/2 text-muted">/</span>}
                <Input
                  placeholder={TRIGGERS[flow.trigger.type].placeholder}
                  value={flow.trigger.value ?? ''}
                  onChange={(e) => set({ trigger: { ...flow.trigger, value: flow.trigger.type === 'command' ? e.target.value.replace(/^\/+|\s/g, '') : e.target.value } })}
                  className={flow.trigger.type === 'command' ? '!pl-6' : undefined}
                />
              </div>
            )}
          </div>
        </Node>

        {flow.steps.map((step, i) => (
          <Node
            key={i}
            icon={stepInfo(step.type).icon}
            label={stepInfo(step.type).label}
            actions={
              <>
                <Button variant="ghost" size="sm" icon={ArrowUp} aria-label="Move up" disabled={i === 0} onClick={() => move(i, -1)} />
                <Button variant="ghost" size="sm" icon={ArrowDown} aria-label="Move down" disabled={i === flow.steps.length - 1} onClick={() => move(i, 1)} />
                <Button variant="ghost" size="sm" icon={X} aria-label="Remove step" onClick={() => setSteps(flow.steps.filter((_, j) => j !== i))} />
              </>
            }
          >
            <StepFields step={step} onChange={(s) => patchStep(i, s)} />
          </Node>
        ))}

        <div className="relative flex flex-wrap items-center gap-1.5 pl-11">
          <span className="absolute top-1/2 left-0 flex size-8 -translate-y-1/2 items-center justify-center rounded-full border border-dashed border-line-strong bg-overlay text-muted">
            <Plus size={14} />
          </span>
          {STEPS.map((s) => <Button key={s.type} size="sm" icon={s.icon} onClick={() => setSteps([...flow.steps, s.make()])}>{s.label}</Button>)}
        </div>
      </div>
    </Sheet>
  )
}

function Node({ icon: Icon, label, actions, children }: { icon: LucideIcon; label: string; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="relative pl-11">
      <span className="absolute top-2.5 left-0 flex size-8 items-center justify-center rounded-full border border-line-strong bg-overlay">
        <Icon size={14} strokeWidth={1.7} />
      </span>
      <div className="rounded-2xl border border-line bg-ink/[0.025] p-3">
        <div className="flex h-7 items-center justify-between pl-1">
          <span className="text-[13px] font-medium">{label}</span>
          <div className="flex">{actions}</div>
        </div>
        {children && <div className="mt-2 empty:hidden">{children}</div>}
      </div>
    </div>
  )
}

function StepFields({ step, onChange }: { step: FlowStep; onChange: (s: FlowStep) => void }) {
  const { team } = useTeam()
  const tags = useTags()

  switch (step.type) {
    case 'message': {
      const buttons: UrlButton[] = (step.buttons ?? []).flat()
      const setButtons = (next: UrlButton[]) => onChange({ ...step, buttons: next.length ? next.map((b) => [b]) : undefined })
      return (
        <div className="space-y-2">
          <Textarea placeholder="Hi {name}" value={step.text} onChange={(e) => onChange({ ...step, text: e.target.value })} className="!min-h-20" />
          {buttons.map((b, i) => (
            <div key={i} className="grid grid-cols-[1fr_1.4fr_auto] gap-2">
              <Input placeholder="Button" value={b.text} onChange={(e) => setButtons(buttons.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
              <Input placeholder="https://" value={b.url ?? ''} onChange={(e) => setButtons(buttons.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)))} />
              <Button variant="ghost" icon={X} aria-label="Remove button" onClick={() => setButtons(buttons.filter((_, j) => j !== i))} />
            </div>
          ))}
          <Button variant="ghost" size="sm" icon={Plus} onClick={() => setButtons([...buttons, { text: '', url: '' }])}>Link button</Button>
        </div>
      )
    }
    case 'tag':
      return (
        <>
          <Input placeholder="Tag" list="flow-tags" value={step.tag} onChange={(e) => onChange({ ...step, tag: e.target.value })} />
          <datalist id="flow-tags">{tags.map((t) => <option key={t.id} value={t.name} />)}</datalist>
        </>
      )
    case 'assign':
      return (
        <Select aria-label="Teammate" value={step.profile_id} onChange={(e) => onChange({ ...step, profile_id: e.target.value })}>
          <option value="" disabled>Teammate</option>
          {team.filter((p) => p.active && p.role !== 'creator').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      )
    case 'ticket':
      return <Input placeholder="Ticket title" value={step.title} onChange={(e) => onChange({ ...step, title: e.target.value })} />
    case 'wait':
      return (
        <Field label="Seconds">
          <Input type="number" min={1} max={60} value={step.seconds} onChange={(e) => onChange({ ...step, seconds: Math.max(1, Math.min(60, Number(e.target.value) || 1)) })} className="!w-28" />
        </Field>
      )
    default:
      return null
  }
}
