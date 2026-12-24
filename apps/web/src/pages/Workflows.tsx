import { useState } from 'react'
import { Ellipsis, Pencil, Play, Plus, Trash2 } from 'lucide-react'
import { queueJob, sb, useQ } from '@/lib/data'
import { toast } from '@/lib/toast'
import type { Bot, Workflow } from '@/lib/types'
import { ago } from '@/lib/util'
import { Button, Card, Confirm, Empty, Field, Input, Menu, MenuItem, Modal, Page, Pill, Row, Rows, Select, Spinner, Textarea, Toggle } from '@/ui'
import { CRON_LABEL, Labeled, scheduleLabel, write } from './content/parts/kit'

type FieldType = 'chat' | 'text' | 'number' | 'lines'
interface KindField { key: string; label: string; type: FieldType; placeholder?: string; initial?: string }
interface Kind { label: string; fields: KindField[]; schedules?: string[]; runnable?: boolean }

/** Every workflow type the engine ships. Adding one later is a new entry here plus its engine plugin. */
const KINDS: Record<string, Kind> = {
  relay: {
    label: 'Relay',
    fields: [
      { key: 'source_chat_id', label: 'From chat', type: 'chat', placeholder: '-1001234567890' },
      { key: 'target_chat_id', label: 'To chat', type: 'chat', placeholder: '-1001234567890' },
    ],
  },
  reaction: {
    label: 'Reaction',
    fields: [
      { key: 'chat_id', label: 'Chat', type: 'chat', placeholder: '-1001234567890' },
      { key: 'emoji', label: 'Emoji', type: 'text', initial: '🔥' },
    ],
  },
  news: {
    label: 'News',
    schedules: ['0 * * * *', '0 */3 * * *', '0 9 * * *'],
    runnable: true,
    fields: [
      { key: 'feeds', label: 'Feeds', type: 'lines', placeholder: 'One feed URL per line' },
      { key: 'target_chat_id', label: 'Post to chat', type: 'chat', placeholder: '@channel' },
      { key: 'language', label: 'Language', type: 'text', initial: 'English' },
      { key: 'max_per_run', label: 'Posts per run', type: 'number', initial: '3' },
    ],
  },
}

const toForm = (field: KindField, value: unknown): string =>
  value == null ? field.initial ?? '' : Array.isArray(value) ? value.join('\n') : String(value)

function fromForm(field: KindField, text: string): unknown {
  const value = text.trim()
  if (field.type === 'lines') return value.split('\n').map((l) => l.trim()).filter(Boolean)
  if (field.type === 'number') return Number(value) || 0
  // Telegram chat ids are numbers; public channels can also be addressed as @name.
  if (field.type === 'chat' && /^-?\d+$/.test(value)) return Number(value)
  return value
}

export default function Workflows() {
  const [editing, setEditing] = useState<Workflow | 'new' | null>(null)
  const [removing, setRemoving] = useState<Workflow | null>(null)
  const workflows = useQ<Workflow[]>(['workflows'], () => sb.from('workflows').select().order('created_at'))

  async function runNow(w: Workflow) {
    await queueJob('workflow.run', { workflow_id: w.id })
    toast('Started', 'ok')
  }

  return (
    <Page title="Workflows" actions={<Button variant="primary" icon={Plus} onClick={() => setEditing('new')}>New</Button>}>
      {workflows.isLoading ? <Spinner /> : !workflows.data?.length ? (
        <Empty action={<Button icon={Plus} onClick={() => setEditing('new')}>New workflow</Button>}>No workflows yet</Empty>
      ) : (
        <Card>
          <Rows>
            {workflows.data.map((w) => (
              <Row key={w.id} onClick={() => setEditing(w)} className="first:rounded-t-3xl last:rounded-b-3xl">
                <span className="w-56 shrink-0 truncate font-medium max-lg:w-auto max-lg:min-w-0 max-lg:flex-1">{w.name}</span>
                <Pill>{KINDS[w.kind]?.label ?? w.kind}</Pill>
                {KINDS[w.kind]?.schedules && <span className="text-[12.5px] whitespace-nowrap text-muted max-lg:hidden">{scheduleLabel(w.schedule)}</span>}
                <span title={w.last_result ?? undefined} className="min-w-0 flex-1 truncate text-right text-[12.5px] text-muted max-lg:hidden">
                  {[w.last_run_at && ago(w.last_run_at), w.last_result].filter(Boolean).join(' · ')}
                </span>
                {KINDS[w.kind]?.runnable && <Button size="sm" icon={Play} compact onClick={(e) => { e.stopPropagation(); runNow(w) }}>Run now</Button>}
                <Toggle on={w.enabled} onChange={(enabled) => write(sb.from('workflows').update({ enabled }).eq('id', w.id), 'workflows')} />
                <Menu trigger={<Button variant="ghost" size="sm" icon={Ellipsis} />}>
                  {(close) => (
                    <>
                      <MenuItem icon={Pencil} onClick={() => { close(); setEditing(w) }}>Edit</MenuItem>
                      <MenuItem icon={Trash2} danger onClick={() => { close(); setRemoving(w) }}>Delete</MenuItem>
                    </>
                  )}
                </Menu>
              </Row>
            ))}
          </Rows>
        </Card>
      )}

      {editing && <WorkflowModal workflow={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {removing && (
        <Confirm
          title={`Delete ${removing.name}?`}
          onClose={() => setRemoving(null)}
          onConfirm={async () => { await write(sb.from('workflows').delete().eq('id', removing.id), 'workflows') }}
        />
      )}
    </Page>
  )
}

function WorkflowModal({ workflow, onClose }: { workflow: Workflow | null; onClose: () => void }) {
  const bots = useQ<Pick<Bot, 'id' | 'name'>[]>(['bots', 'names'], () => sb.from('bots').select('id, name').order('name'))
  const [kindKey, setKindKey] = useState(workflow?.kind ?? 'relay')
  const kind: Kind = KINDS[kindKey] ?? { label: kindKey, fields: [] }
  const [name, setName] = useState(workflow?.name ?? '')
  const [botId, setBotId] = useState(workflow?.bot_id ?? '')
  const [schedule, setSchedule] = useState(workflow?.schedule ?? '')
  const [form, setForm] = useState<Record<string, string>>(() => Object.fromEntries(kind.fields.map((f) => [f.key, toForm(f, workflow?.config[f.key])])))
  const [busy, setBusy] = useState(false)

  const scheduleOptions = kind.schedules && [...new Set([...kind.schedules, ...(schedule ? [schedule] : [])])]
  const value = (f: KindField) => form[f.key] ?? f.initial ?? ''
  const complete = Boolean(name.trim() && botId) && kind.fields.every((f) => value(f).trim())

  async function save() {
    setBusy(true)
    const values = {
      kind: kindKey,
      name: name.trim(),
      bot_id: botId,
      schedule: kind.schedules ? schedule || kind.schedules[0] : null,
      // Keep anything the engine stores alongside (e.g. which news links were already posted).
      config: { ...workflow?.config, ...Object.fromEntries(kind.fields.map((f) => [f.key, fromForm(f, value(f))])) },
    }
    await write(workflow ? sb.from('workflows').update(values).eq('id', workflow.id) : sb.from('workflows').insert(values), 'workflows')
    onClose()
  }

  return (
    <Modal title={workflow ? workflow.name : 'New workflow'} onClose={onClose} footer={<Button variant="primary" busy={busy} disabled={!complete} onClick={save}>Save</Button>}>
      {!workflow && (
        <Labeled label="Type">
          <div className="flex gap-2">
            {Object.entries(KINDS).map(([key, k]) => (
              <Button key={key} variant={key === kindKey ? 'primary' : 'outline'} onClick={() => setKindKey(key)}>{k.label}</Button>
            ))}
          </div>
        </Labeled>
      )}
      <div className="grid grid-cols-2 gap-4">
        <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Bot">
          <Select value={botId} onChange={(e) => setBotId(e.target.value)}>
            <option value="" disabled>{bots.data?.length === 0 ? 'No bots yet' : 'Choose'}</option>
            {bots.data?.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
        </Field>
      </div>
      {kind.fields.map((f) => (
        <Field key={f.key} label={f.label}>
          {f.type === 'lines' ? (
            <Textarea placeholder={f.placeholder} value={value(f)} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} className="font-mono text-[12.5px]" />
          ) : (
            <Input type={f.type === 'number' ? 'number' : 'text'} min={1} placeholder={f.placeholder} value={value(f)} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })} />
          )}
        </Field>
      ))}
      {scheduleOptions && (
        <Field label="Schedule">
          <Select value={schedule || scheduleOptions[0]} onChange={(e) => setSchedule(e.target.value)}>
            {scheduleOptions.map((cron) => <option key={cron} value={cron}>{CRON_LABEL[cron] ?? cron}</option>)}
          </Select>
        </Field>
      )}
    </Modal>
  )
}
