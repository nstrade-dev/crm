import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus, X } from 'lucide-react'
import { run, sb, useQ } from '@/lib/data'
import type { Contact, Followup, FollowupRule } from '@/lib/types'
import { fullTime } from '@/lib/util'
import { Button, Card, Field, Input, Modal, Page, Row, Rows, Segmented, Spinner, Textarea, Toggle } from '@/ui'
import { contactName, RowMenu, Section } from './shared'

type Draft = Pick<FollowupRule, 'name' | 'enabled' | 'after_hours' | 'max_times' | 'instruction' | 'mode'> & { id?: string }
type Scheduled = Followup & { conversation: { id: string; contact: Pick<Contact, 'name' | 'username'> | null } | null }

const MODES = [
  { value: 'suggest' as const, label: 'Suggest' },
  { value: 'auto' as const, label: 'Auto' },
]

export function Followups({ tabs }: { tabs: ReactNode }) {
  const navigate = useNavigate()
  const rules = useQ<FollowupRule[]>(['followup_rules'], () => sb.from('followup_rules').select().order('created_at'))
  const scheduled = useQ<Scheduled[]>(['followups+conversations+contacts', 'scheduled'], () =>
    sb.from('followups').select('*, conversation:conversations(id, contact:contacts(name, username))').eq('status', 'scheduled').order('due_at').limit(100))
  const [editing, setEditing] = useState<Draft | null>(null)
  const blank: Draft = { name: '', enabled: true, after_hours: 24, max_times: 1, instruction: '', mode: 'suggest' }

  return (
    <Page title="Automation" tabs={tabs} actions={<Button variant="primary" icon={Plus} compact onClick={() => setEditing(blank)}>New rule</Button>}>
      {rules.isLoading ? <Spinner /> : (
        <div className="space-y-7">
          <Section title="Rules">
            <Card>
              {!rules.data?.length ? <div className="px-5 py-4 text-muted">No rules</div> : (
                <Rows>
                  {rules.data.map((r) => (
                    <Row key={r.id} onClick={() => setEditing(r)}>
                      <Toggle on={r.enabled} onChange={(enabled) => run(sb.from('followup_rules').update({ enabled }).eq('id', r.id))} />
                      <div className="contents max-lg:block max-lg:min-w-0 max-lg:flex-1">
                        <div className="min-w-0 flex-1 truncate font-medium">{r.name}</div>
                        <div className="shrink-0 text-muted max-lg:text-[12.5px]">After {r.after_hours}h · up to {r.max_times}× · {r.mode === 'auto' ? 'Auto' : 'Suggest'}</div>
                      </div>
                      <RowMenu what={r.name} onDelete={() => run(sb.from('followup_rules').delete().eq('id', r.id))} />
                    </Row>
                  ))}
                </Rows>
              )}
            </Card>
          </Section>

          {scheduled.data && scheduled.data.length > 0 && (
            <Section title="Scheduled">
              <Card>
                <Rows>
                  {scheduled.data.map((f) => (
                    <Row key={f.id} onClick={() => navigate(`/inbox/${f.conversation_id}`)}>
                      <div className="contents max-lg:block max-lg:min-w-0 max-lg:flex-1">
                        <div className="w-48 shrink-0 truncate font-medium max-lg:w-auto">{contactName(f.conversation?.contact)}</div>
                        <div className="min-w-0 flex-1 truncate text-muted">{f.body || 'Written by AI'}</div>
                        <div className="shrink-0 text-muted tabular-nums max-lg:text-[12.5px]">{fullTime(f.due_at)}</div>
                      </div>
                      <span onClick={(e) => e.stopPropagation()}>
                        <Button variant="ghost" size="sm" icon={X} aria-label="Cancel follow-up" onClick={() => run(sb.from('followups').update({ status: 'cancelled' }).eq('id', f.id))} />
                      </span>
                    </Row>
                  ))}
                </Rows>
              </Card>
            </Section>
          )}
        </div>
      )}
      {editing && <RuleForm key={editing.id ?? 'new'} initial={editing} onClose={() => setEditing(null)} />}
    </Page>
  )
}

function RuleForm({ initial, onClose }: { initial: Draft; onClose: () => void }) {
  const [rule, setRule] = useState(initial)
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<Draft>) => setRule((r) => ({ ...r, ...patch }))
  const whole = (value: string, min: number) => Math.max(min, Math.round(Number(value)) || min)

  async function save() {
    setBusy(true)
    const { id, ...row } = { ...rule, name: rule.name.trim() }
    const saved = await run(id ? sb.from('followup_rules').update(row).eq('id', id).select().single() : sb.from('followup_rules').insert(row).select().single())
    setBusy(false)
    if (saved) onClose()
  }

  return (
    <Modal title={initial.id ? 'Follow-up rule' : 'New rule'} onClose={onClose} footer={<Button variant="primary" busy={busy} disabled={!rule.name.trim()} onClick={save}>Save</Button>}>
      <Input autoFocus={!initial.id} placeholder="Name" value={rule.name} onChange={(e) => set({ name: e.target.value })} />
      <div className="grid grid-cols-3 items-end gap-3 max-lg:grid-cols-2">
        <Field label="Hours of silence"><Input type="number" min={1} value={rule.after_hours} onChange={(e) => set({ after_hours: whole(e.target.value, 1) })} /></Field>
        <Field label="Max times"><Input type="number" min={1} value={rule.max_times} onChange={(e) => set({ max_times: whole(e.target.value, 1) })} /></Field>
        <Segmented value={rule.mode} onChange={(mode) => set({ mode })} options={MODES} />
      </div>
      <Textarea placeholder="Instruction for the AI" value={rule.instruction} onChange={(e) => set({ instruction: e.target.value })} />
    </Modal>
  )
}
