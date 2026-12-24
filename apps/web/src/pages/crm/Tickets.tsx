import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { MessageCircle, Plus } from 'lucide-react'
import { useTeam } from '@/lib/auth'
import { run, sb, useQ } from '@/lib/data'
import type { Profile, Ticket } from '@/lib/types'
import { ago } from '@/lib/util'
import { Avatar, Button, Card, Empty, Field, Input, Modal, Page, Pill, Row, Rows, Segmented, Select, Sheet, Spinner, Textarea } from '@/ui'
import { contactName, RowMenu } from './parts/shared'
import { TICKET_PRIORITY, TICKET_STATUS } from './parts/tickets'

type Status = Ticket['status']
type Priority = Ticket['priority']
const STATUSES = Object.keys(TICKET_STATUS) as Status[]
const PRIORITIES = Object.keys(TICKET_PRIORITY) as Priority[]

export default function Tickets() {
  const [status, setStatus] = useState<Status>('open')
  const [creating, setCreating] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const { team, byId } = useTeam()

  const tickets = useQ<Ticket[]>(['tickets+contacts', 'list', status], () =>
    sb.from('tickets').select('*, contact:contacts(id, name, username)').eq('status', status).order('created_at', { ascending: false }).limit(200))

  return (
    <Page
      title="Tickets"
      tabs={<Segmented value={status} onChange={setStatus} options={STATUSES.map((s) => ({ value: s, label: TICKET_STATUS[s].label }))} />}
      actions={<Button variant="primary" icon={Plus} compact onClick={() => setCreating(true)}>New ticket</Button>}
    >
      {tickets.isLoading ? <Spinner /> : !tickets.data?.length ? <Empty>No tickets</Empty> : (
        <Card>
          <Rows>
            {tickets.data.map((t) => (
              <Row key={t.id} onClick={() => setOpenId(t.id)}>
                <span className="w-12 shrink-0 text-faint tabular-nums max-lg:w-auto max-lg:self-start">#{t.number}</span>
                <div className="contents max-lg:block max-lg:min-w-0 max-lg:flex-1">
                  <span className="min-w-0 flex-1 truncate font-medium max-lg:line-clamp-2 max-lg:whitespace-normal">{t.title}</span>
                  {t.contact && <span className="w-44 shrink-0 truncate text-muted max-lg:mt-0.5 max-lg:block max-lg:w-auto max-lg:text-[12.5px]">{contactName(t.contact)}</span>}
                </div>
                {t.priority !== 'normal' && <Pill tone={TICKET_PRIORITY[t.priority].tone}>{TICKET_PRIORITY[t.priority].label}</Pill>}
                <span className="flex w-7 shrink-0 justify-center max-lg:hidden">{byId(t.assignee_id) && <Avatar name={byId(t.assignee_id)!.name} size={26} />}</span>
                <span className="w-9 shrink-0 text-right text-[12.5px] text-faint tabular-nums max-lg:hidden">{ago(t.created_at)}</span>
                <RowMenu what={`ticket #${t.number}`} onDelete={() => run(sb.from('tickets').delete().eq('id', t.id))} />
              </Row>
            ))}
          </Rows>
        </Card>
      )}

      {creating && <NewTicket team={team} onClose={() => setCreating(false)} />}
      {openId && <TicketSheet key={openId} id={openId} team={team} onClose={() => setOpenId(null)} />}
    </Page>
  )
}

function Assignee({ team, value, onChange }: { team: Profile[]; value: string | null; onChange: (id: string | null) => void }) {
  return (
    <Select value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">Unassigned</option>
      {team.filter((p) => p.active && p.role !== 'creator').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </Select>
  )
}

function PrioritySelect({ value, onChange }: { value: Priority; onChange: (p: Priority) => void }) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value as Priority)}>
      {PRIORITIES.map((p) => <option key={p} value={p}>{TICKET_PRIORITY[p].label}</option>)}
    </Select>
  )
}

function NewTicket({ team, onClose }: { team: Profile[]; onClose: () => void }) {
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [priority, setPriority] = useState<Priority>('normal')
  const [assignee, setAssignee] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function create() {
    setBusy(true)
    const made = await run(sb.from('tickets').insert({ title: title.trim(), description, priority, assignee_id: assignee }).select().single())
    setBusy(false)
    if (made) onClose()
  }

  return (
    <Modal title="New ticket" onClose={onClose} footer={<Button variant="primary" busy={busy} disabled={!title.trim()} onClick={create}>Create</Button>}>
      <Input autoFocus placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} />
      <Textarea placeholder="Description" value={description} onChange={(e) => setDescription(e.target.value)} />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Priority"><PrioritySelect value={priority} onChange={setPriority} /></Field>
        <Field label="Assignee"><Assignee team={team} value={assignee} onChange={setAssignee} /></Field>
      </div>
    </Modal>
  )
}

function TicketSheet({ id, team, onClose }: { id: string; team: Profile[]; onClose: () => void }) {
  const navigate = useNavigate()
  const { data: t } = useQ<Ticket | null>(['tickets+contacts', 'one', id], () => sb.from('tickets').select('*, contact:contacts(id, name, username)').eq('id', id).maybeSingle())
  const save = (patch: Partial<Ticket>) => run(sb.from('tickets').update(patch).eq('id', id))
  const setStatus = (status: Status) => save({ status, resolved_at: status === 'resolved' ? new Date().toISOString() : null })

  return (
    <Sheet
      title={t && <><span className="text-faint tabular-nums">#{t.number}</span> {t.contact && contactName(t.contact)}</>}
      onClose={onClose}
      footer={t?.conversation_id && <Button icon={MessageCircle} onClick={() => navigate(`/inbox/${t.conversation_id}`)}>Open chat</Button>}
    >
      {!t ? <Spinner /> : (
        <>
          <Input aria-label="Title" defaultValue={t.title} onBlur={(e) => e.target.value.trim() && e.target.value !== t.title && save({ title: e.target.value.trim() })} />
          <Textarea placeholder="Description" defaultValue={t.description} onBlur={(e) => e.target.value !== t.description && save({ description: e.target.value })} className="min-h-40" />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Status">
              <Select value={t.status} onChange={(e) => setStatus(e.target.value as Status)}>
                {STATUSES.map((s) => <option key={s} value={s}>{TICKET_STATUS[s].label}</option>)}
              </Select>
            </Field>
            <Field label="Priority"><PrioritySelect value={t.priority} onChange={(priority) => save({ priority })} /></Field>
            <Field label="Assignee" className="col-span-2"><Assignee team={team} value={t.assignee_id} onChange={(assignee_id) => save({ assignee_id })} /></Field>
          </div>
        </>
      )}
    </Sheet>
  )
}
