import { useState } from 'react'
import { Copy } from 'lucide-react'
import { useMe, useTeam } from '@/lib/auth'
import { runJob, sb } from '@/lib/data'
import { toast } from '@/lib/toast'
import type { Profile, Role } from '@/lib/types'
import { Avatar, Button, Card, Field, Input, Modal, Row, Rows, Select, Toggle } from '@/ui'
import { refresh, write } from '../content/parts/kit'

const ROLES: Record<Role, string> = { owner: 'Owner', admin: 'Admin', agent: 'Agent', creator: 'Creator' }
const INVITE_ROLES: Role[] = ['agent', 'creator', 'admin']

export function Team({ inviting, onInviteClose }: { inviting: boolean; onInviteClose: () => void }) {
  const me = useMe()
  const { team } = useTeam()
  const update = (p: Profile, patch: Partial<Profile>) => write(sb.from('profiles').update(patch).eq('id', p.id), 'profiles')

  return (
    <div className="max-w-[920px]">
      <Card>
        <Rows>
          {team.map((p) => {
            // Nobody edits their own access, and only an owner can touch an owner.
            const locked = p.id === me.id || (p.role === 'owner' && me.role !== 'owner')
            const roles = (Object.keys(ROLES) as Role[]).filter((r) => r !== 'owner' || me.role === 'owner' || p.role === 'owner')
            return (
              <Row key={p.id}>
                <Avatar name={p.name || p.email} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{p.name}</div>
                  <div className="truncate text-[12.5px] text-muted">{p.email}</div>
                </div>
                <Select aria-label="Role" disabled={locked} value={p.role} onChange={(e) => update(p, { role: e.target.value as Role })} className="shrink-0 max-lg:!w-28 max-lg:!px-3 disabled:opacity-50 lg:!h-9 lg:!w-36">
                  {roles.map((r) => <option key={r} value={r}>{ROLES[r]}</option>)}
                </Select>
                <Toggle on={p.active} disabled={locked} onChange={(active) => update(p, { active })} />
              </Row>
            )
          })}
        </Rows>
      </Card>
      {inviting && <Invite onClose={onInviteClose} />}
    </div>
  )
}

function Invite({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [role, setRole] = useState<Role>('agent')
  const [busy, setBusy] = useState(false)
  const [password, setPassword] = useState<string | null>(null)

  async function invite() {
    setBusy(true)
    try {
      const result = await runJob<{ password: string }>('team.invite', { email: email.trim(), name: name.trim(), role })
      setPassword(result.password)
      refresh('profiles')
    } catch (e) {
      toast((e as Error).message)
    }
    setBusy(false)
  }

  if (password !== null) {
    return (
      <Modal title={`${name.trim()} is in`} onClose={onClose} footer={<Button variant="primary" onClick={onClose}>Done</Button>}>
        <Field label="Email"><Input readOnly value={email.trim()} /></Field>
        <div>
          <div className="mb-1.5 text-[12.5px] text-muted">Temporary password — shown once</div>
          <div className="flex gap-2">
            <Input readOnly value={password} className="font-mono" onFocus={(e) => e.currentTarget.select()} />
            <Button icon={Copy} aria-label="Copy password" onClick={() => navigator.clipboard.writeText(password).then(() => toast('Copied', 'ok'))} />
          </div>
        </div>
      </Modal>
    )
  }

  return (
    <Modal title="Invite" onClose={onClose} footer={<Button variant="primary" busy={busy} disabled={!name.trim() || !/^\S+@\S+\.\S+$/.test(email.trim())} onClick={invite}>Invite</Button>}>
      <Field label="Name"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="Email"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="Role">
        <Select value={role} onChange={(e) => setRole(e.target.value as Role)}>
          {INVITE_ROLES.map((r) => <option key={r} value={r}>{ROLES[r]}</option>)}
        </Select>
      </Field>
    </Modal>
  )
}
