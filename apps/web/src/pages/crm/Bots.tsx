import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { can, useMe } from '@/lib/auth'
import { queueJob, run, sb } from '@/lib/data'
import type { AiMode, Bot } from '@/lib/types'
import { Button, Card, Dot, Empty, Field, Input, Modal, Page, Segmented, Sheet, Spinner, Textarea, Toggle } from '@/ui'
import { RowMenu, useBots } from './parts/shared'

const STATUS_TONE = { online: 'green', error: 'red', offline: 'gray' } as const
const AI_MODES: { value: AiMode; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'suggest', label: 'Suggest' },
  { value: 'auto', label: 'Auto' },
]

const saveToken = (botId: string, token: string) => run(sb.rpc('set_secret', { k: `bot:${botId}`, v: token }))

async function removeBot(bot: Bot) {
  await saveToken(bot.id, '')
  await run(sb.from('bots').delete().eq('id', bot.id))
}

export default function Bots() {
  const admin = can.admin(useMe().role)
  const bots = useBots()
  const [adding, setAdding] = useState(false)
  const [openId, setOpenId] = useState<string | null>(null)
  const open = bots.data?.find((b) => b.id === openId)
  const add = admin && <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>Add bot</Button>

  return (
    <Page title="Bots" actions={bots.data?.length ? add : null}>
      {bots.isLoading ? <Spinner /> : !bots.data?.length ? <Empty action={add}>No bot connected</Empty> : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-4">
          {bots.data.map((b) => (
            <Card key={b.id} onClick={admin ? () => setOpenId(b.id) : undefined} className="p-5">
              <div className="flex items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[16px] font-medium tracking-[-0.02em]">{b.name}</div>
                  <div className="truncate text-muted">{b.username ? `@${b.username}` : ' '}</div>
                </div>
                {admin && <RowMenu what={b.name} onDelete={() => removeBot(b)} />}
              </div>
              <div className="mt-6 flex items-center gap-2">
                <Dot tone={b.enabled ? STATUS_TONE[b.status] : 'gray'} />
                <span className="min-w-0 flex-1 truncate text-[13px] text-muted">
                  {!b.enabled ? 'Paused' : b.status === 'error' ? b.status_detail || 'Error' : b.status === 'online' ? 'Online' : 'Offline'}
                </span>
                <Toggle on={b.enabled} disabled={!admin} onChange={(enabled) => run(sb.from('bots').update({ enabled }).eq('id', b.id))} />
              </div>
            </Card>
          ))}
        </div>
      )}
      {adding && <AddBot onClose={() => setAdding(false)} />}
      {open && <BotSheet key={open.id} bot={open} onClose={() => setOpenId(null)} />}
    </Page>
  )
}

function AddBot({ onClose }: { onClose: () => void }) {
  const [name, setName] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)

  async function add() {
    setBusy(true)
    const bot = await run<Bot>(sb.from('bots').insert({ name: name.trim() }).select().single())
    if (bot) {
      await saveToken(bot.id, token.trim())
      await queueJob('bot.sync', { bot_id: bot.id })
      onClose()
    }
    setBusy(false)
  }

  return (
    <Modal title="Add bot" onClose={onClose} footer={<Button variant="primary" busy={busy} disabled={!name.trim() || !token.trim()} onClick={add}>Add</Button>}>
      <Input autoFocus placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} />
      <Input type="password" autoComplete="off" placeholder="Token from @BotFather" value={token} onChange={(e) => setToken(e.target.value)} />
    </Modal>
  )
}

function BotSheet({ bot, onClose }: { bot: Bot; onClose: () => void }) {
  const [draft, setDraft] = useState({ name: bot.name, about: bot.about, description: bot.description, commands: bot.commands, ai_mode: bot.ai_mode })
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const set = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }))
  const setCommand = (i: number, patch: Partial<Bot['commands'][number]>) => set({ commands: draft.commands.map((c, j) => (j === i ? { ...c, ...patch } : c)) })

  async function save() {
    setBusy(true)
    const commands = draft.commands.filter((c) => c.command && c.description)
    const saved = await run(sb.from('bots').update({ ...draft, name: draft.name.trim(), commands }).eq('id', bot.id).select().single())
    if (saved) {
      if (token.trim()) await saveToken(bot.id, token.trim())
      await queueJob('bot.sync', { bot_id: bot.id })
      onClose()
    }
    setBusy(false)
  }

  return (
    <Sheet title={bot.name} onClose={onClose} footer={<Button variant="primary" busy={busy} disabled={!draft.name.trim()} onClick={save}>Save</Button>}>
      <Field label="Name"><Input value={draft.name} maxLength={64} onChange={(e) => set({ name: e.target.value })} /></Field>
      <Field label="About"><Input value={draft.about} maxLength={120} onChange={(e) => set({ about: e.target.value })} /></Field>
      <Field label="Description"><Textarea value={draft.description} maxLength={512} onChange={(e) => set({ description: e.target.value })} /></Field>

      <div>
        <div className="mb-1.5 text-[12.5px] text-muted">AI replies</div>
        <Segmented value={draft.ai_mode} onChange={(ai_mode) => set({ ai_mode })} options={AI_MODES} />
      </div>

      <div>
        <div className="mb-1.5 text-[12.5px] text-muted">Commands</div>
        <div className="space-y-2">
          {draft.commands.map((c, i) => (
            <div key={i} className="grid grid-cols-[130px_1fr_auto] gap-2">
              <div className="relative">
                <span className="absolute top-1/2 left-3.5 -translate-y-1/2 text-muted">/</span>
                <Input aria-label="Command" placeholder="start" value={c.command} maxLength={32} onChange={(e) => setCommand(i, { command: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '') })} className="!pl-6" />
              </div>
              <Input aria-label="Description" placeholder="Description" value={c.description} maxLength={256} onChange={(e) => setCommand(i, { description: e.target.value })} />
              <Button variant="ghost" icon={X} aria-label="Remove command" onClick={() => set({ commands: draft.commands.filter((_, j) => j !== i) })} />
            </div>
          ))}
          <Button variant="ghost" size="sm" icon={Plus} onClick={() => set({ commands: [...draft.commands, { command: '', description: '' }] })}>Command</Button>
        </div>
      </div>

      <Field label="Replace token"><Input type="password" autoComplete="off" placeholder="New token" value={token} onChange={(e) => setToken(e.target.value)} /></Field>
    </Sheet>
  )
}
