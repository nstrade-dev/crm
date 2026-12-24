import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { CircleAlert, Plus, RefreshCw, Send, ShieldCheck, Trash2, X } from 'lucide-react'
import { runJob, sb, useQ } from '@/lib/data'
import { toast } from '@/lib/toast'
import type { ReactionAccount, SecurityAction, SecurityChat, SecurityEvent, SecurityRule } from '@/lib/types'
import { cx, shortTime } from '@/lib/util'
import { Avatar, Button, Card, Confirm, Dot, Empty, Field, Input, Modal, Page, Pill, Row, Rows, Segmented, Select, Sheet, Spinner, Stat, Toggle } from '@/ui'
import { refresh, write } from '../content/parts/kit'
import { SecurityGuide } from './parts/Guide'
import { accountName, useAccounts, useReactor } from './parts/shared'

type Tab = 'groups' | 'rules' | 'activity'
const REPORT_TO = 'security.report_to'

const ACTIONS: { value: SecurityAction; label: string }[] = [
  { value: 'delete', label: 'Delete message' },
  { value: 'kick', label: 'Delete + kick' },
  { value: 'ban', label: 'Delete + ban' },
]
const ACTION_TONE = { delete: 'gray', kick: 'amber', ban: 'red' } as const
const DONE: Record<string, { label: string; tone: 'gray' | 'amber' | 'red' | 'blue' }> = {
  deleted: { label: 'Deleted', tone: 'gray' },
  kicked: { label: 'Kicked', tone: 'amber' },
  banned: { label: 'Banned', tone: 'red' },
  reported: { label: 'Reported', tone: 'blue' },
}

const useChats = () => useQ<SecurityChat[]>(['security_chats'], () => sb.from('security_chats').select().order('created_at'))
const useRules = () => useQ<SecurityRule[]>(['security_rules'], () => sb.from('security_rules').select().order('created_at'))
function useReportTo() {
  const { data } = useQ<{ value: unknown } | null>(['settings', REPORT_TO], () => sb.from('settings').select('value').eq('key', REPORT_TO).maybeSingle())
  return typeof data?.value === 'string' ? data.value : ''
}
function useToday() {
  const since = new Date()
  since.setHours(0, 0, 0, 0)
  return useQ<{ id: number }[]>(['security_events', 'today'], () => sb.from('security_events').select('id').eq('status', 'ok').gte('created_at', since.toISOString()).limit(1000))
}

export default function Security() {
  const [tab, setTab] = useState<Tab>(() => (localStorage.getItem('security-tab') as Tab) || 'groups')
  const pick = (t: Tab) => { setTab(t); localStorage.setItem('security-tab', t) }
  const reactor = useReactor()
  const accounts = useAccounts()
  const chats = useChats()
  const rules = useRules()
  const today = useToday()
  const reportTo = useReportTo()
  const [guide, setGuide] = useState<false | 'dashboard' | 'vps'>(false)
  const [reports, setReports] = useState(false)
  const [adding, setAdding] = useState(false)

  const list = accounts.data ?? []
  const ready = (chats.data ?? []).filter((c) => c.enabled && c.status === 'ready').length
  const activeRules = (rules.data ?? []).filter((r) => r.enabled).length

  return (
    <Page
      title="Security"
      tabs={
        <Segmented value={tab} onChange={pick} options={[
          { value: 'groups', label: <>Groups <Count n={chats.data?.length} /></> },
          { value: 'rules', label: <>Rules <Count n={rules.data?.length} /></> },
          { value: 'activity', label: 'Activity' },
        ]} />
      }
      filters={
        <>
          <button title={reactor.online && reactor.host ? `Running on ${reactor.host}` : undefined} onClick={() => setGuide(reactor.online ? 'dashboard' : 'vps')} className="mr-1 flex h-9 shrink-0 items-center gap-2 rounded-full px-3 text-[13px] text-muted transition-colors hover:bg-ink/[0.05] hover:text-fg">
            <Dot tone={reactor.loading ? 'gray' : reactor.online ? 'green' : 'red'} />
            {reactor.online ? 'Reactor online' : 'Reactor offline'}
          </button>
          <Button variant="ghost" icon={Send} onClick={() => setReports(true)}>{reportTo ? `Reports → ${reportTo}` : 'Reports'}</Button>
          <Button variant="outline" icon={CircleAlert} aria-label="How Security works" title="How Security works" onClick={() => setGuide('dashboard')} />
        </>
      }
      actions={tab === 'groups' && <Button variant="primary" icon={Plus} onClick={() => setAdding(true)}>Add group</Button>}
    >
      <NextStep
        steps={[
          [!reactor.online && !reactor.loading, 'The Reactor is not running on your VPS yet, so nothing is guarded.', 'How to start it', () => setGuide('vps')],
          [!accounts.isLoading && !list.some((a) => a.status === 'online'), 'Security uses your Reaction accounts. Log one in first.', 'Go to Reaction', 'reaction'],
          [!chats.isLoading && !chats.data?.length, 'Add a group and pick the account that guards it.', 'Add group', () => { pick('groups'); setAdding(true) }],
          [!rules.isLoading && !rules.data?.length, 'Add the names and words to look for.', 'Add rules', () => pick('rules')],
          [!reportTo, 'Choose the team account that receives a report each time.', 'Set reports', () => setReports(true)],
        ]}
      />

      <div className="mb-6 grid grid-cols-3 gap-4 max-lg:mb-4 max-lg:gap-2">
        <Stat label="Removed today" value={today.data?.length ?? 0} hint={today.data?.length ? <button className="underline hover:text-fg" onClick={() => pick('activity')}>See who</button> : undefined} />
        <Stat label="Groups guarded" value={<>{ready}<span className="text-muted"> / {chats.data?.length ?? 0}</span></>} />
        <Stat label="Rules on" value={activeRules} />
      </div>

      {tab === 'groups' && <Groups chats={chats.data} loading={chats.isLoading} accounts={list} onAdd={() => setAdding(true)} />}
      {tab === 'rules' && <Rules rules={rules.data} loading={rules.isLoading} />}
      {tab === 'activity' && <Activity />}

      {guide && <SecurityGuide start={guide} onClose={() => setGuide(false)} />}
      {reports && <ReportsModal saved={reportTo} onClose={() => setReports(false)} />}
      {adding && <GroupSheet accounts={list} onClose={() => setAdding(false)} />}
    </Page>
  )
}

const Count = ({ n }: { n?: number }) => (n ? <span className="ml-1 text-muted tabular-nums">{n}</span> : null)

/** One line that says what to do next, until everything is set up. */
function NextStep({ steps }: { steps: [boolean, string, string, (() => void) | 'reaction'][] }) {
  const navigate = useNavigate()
  const step = steps.find((s) => s[0])
  if (!step) return null
  const [, text, button, go] = step
  return (
    <Card className="mb-5 flex items-center gap-3 px-5 py-3.5">
      <CircleAlert size={17} strokeWidth={1.6} className="shrink-0 text-warn" />
      <span className="min-w-0 flex-1 text-[13.5px]">{text}</span>
      <Button size="sm" onClick={() => (go === 'reaction' ? navigate('/bot/reaction') : go())}>{button}</Button>
    </Card>
  )
}

// ── Groups ────────────────────────────────────────────────────

const TONE = { ready: 'green', checking: 'amber', error: 'red' } as const

function Groups({ chats, loading, accounts, onAdd }: { chats?: SecurityChat[]; loading: boolean; accounts: ReactionAccount[]; onAdd: () => void }) {
  const [openId, setOpenId] = useState<string | null>(null)
  const open = chats?.find((c) => c.id === openId)
  if (loading) return <Spinner />
  if (!chats?.length) return <Empty action={<Button variant="primary" icon={Plus} onClick={onAdd}>Add group</Button>}>No groups guarded yet</Empty>
  const guard = (id: string | null) => accounts.find((a) => a.id === id)

  return (
    <Card>
      <Rows>
        {chats.map((c) => {
          const g = guard(c.guard_id)
          return (
            <Row key={c.id} onClick={() => setOpenId(c.id)}>
              <span className="flex size-[34px] shrink-0 items-center justify-center rounded-full border border-line bg-ink/[0.05] text-muted">
                <ShieldCheck size={16} strokeWidth={1.6} />
              </span>
              <div className="contents max-lg:block max-lg:min-w-0 max-lg:flex-1">
              <div className="min-w-0 flex-[1.4]">
                <div className="truncate font-medium">{c.title || c.chat}</div>
                <div className="truncate text-[12.5px] text-muted">{c.title ? c.chat : ' '}</div>
              </div>
              <div className="min-w-0 flex-1 truncate text-[12.5px] text-muted">
                {g ? <>Guard: <span className="text-fg/90">{accountName(g)}</span>{g.status !== 'online' && ' (offline)'}</> : 'No guard picked'}
              </div>
              <div className="flex w-52 min-w-0 items-center gap-2 text-[12.5px] max-lg:w-auto" title={c.status_detail ?? undefined}>
                <Dot tone={c.enabled ? TONE[c.status] : 'gray'} />
                <span className="truncate text-muted">{!c.enabled ? 'Paused' : c.status === 'ready' ? 'Guarding' : c.status_detail || (c.status === 'checking' ? 'Checking…' : 'Problem')}</span>
              </div>
              </div>
              <Toggle on={c.enabled} onChange={(enabled) => write(sb.from('security_chats').update({ enabled }).eq('id', c.id), 'security_chats')} />
            </Row>
          )
        })}
      </Rows>
      {open && <GroupSheet key={open.id} chat={open} accounts={accounts} onClose={() => setOpenId(null)} />}
    </Card>
  )
}

function GroupSheet({ chat, accounts, onClose }: { chat?: SecurityChat; accounts: ReactionAccount[]; onClose: () => void }) {
  const [input, setInput] = useState(chat?.chat ?? '')
  const [guardId, setGuardId] = useState(chat?.guard_id ?? accounts.find((a) => a.status === 'online')?.id ?? '')
  const [busy, setBusy] = useState<'' | 'save' | 'check'>('')
  const [confirm, setConfirm] = useState(false)
  const guard = accounts.find((a) => a.id === guardId)

  async function save() {
    setBusy('save')
    const changed = !chat || chat.chat !== input.trim() || chat.guard_id !== guardId
    const patch = { chat: input.trim(), guard_id: guardId || null, ...(changed ? { status: 'checking', status_detail: null, ...(chat?.chat !== input.trim() ? { chat_id: null, title: '' } : {}) } : {}) }
    const ok = chat
      ? await write(sb.from('security_chats').update(patch).eq('id', chat.id).select('id'), 'security_chats')
      : await write(sb.from('security_chats').insert(patch).select('id'), 'security_chats')
    setBusy('')
    if (ok) onClose()
  }

  async function check() {
    if (!chat) return
    setBusy('check')
    try {
      await runJob('reaction.security.check', { chat_id: chat.id }, 60_000)
      await refresh('security_chats')
    } catch (e) {
      toast((e as Error).message)
    }
    setBusy('')
  }

  return (
    <Sheet title={chat ? chat.title || chat.chat : 'Add group'} onClose={onClose} width={500} footer={
      <>
        {chat && <Button variant="danger" icon={Trash2} className="mr-auto" onClick={() => setConfirm(true)}>Remove</Button>}
        <Button variant="primary" busy={busy === 'save'} disabled={!input.trim() || !guardId} onClick={save}>{chat ? 'Save' : 'Add'}</Button>
      </>
    }>
      {chat && (
        <div className="flex items-center gap-2.5 rounded-2xl border border-line px-4 py-3 text-[13px]">
          <Dot tone={TONE[chat.status]} />
          <span className="min-w-0 flex-1">{chat.status === 'ready' ? `Guarding ${chat.title || 'this group'}` : chat.status_detail || 'Checking…'}</span>
          <Button size="sm" variant="ghost" icon={RefreshCw} busy={busy === 'check'} onClick={check}>Check</Button>
        </div>
      )}

      <Field label="Group">
        <Input autoFocus={!chat} placeholder="@group, t.me/group, invite link or -100…" value={input} onChange={(e) => setInput(e.target.value)} />
      </Field>

      <Field label="Guard account">
        <Select value={guardId} onChange={(e) => setGuardId(e.target.value)}>
          <option value="" disabled>Pick an account</option>
          {accounts.map((a) => <option key={a.id} value={a.id}>{accountName(a)}{a.status === 'online' ? '' : ' (offline)'}</option>)}
        </Select>
      </Field>
      <p className="-mt-2 text-[12.5px] leading-relaxed text-muted">
        {guard ? accountName(guard) : 'This account'} must be an <span className="text-fg">admin</span> of the group with <span className="text-fg">Delete messages</span> and <span className="text-fg">Ban users</span> switched on. It also sends the reports.
        {!accounts.length && ' Log in an account under Bot → Reaction first.'}
      </p>

      {confirm && <Confirm title="Stop guarding this group?" action="Remove" onConfirm={async () => { await write(sb.from('security_chats').delete().eq('id', chat!.id), 'security_chats'); onClose() }} onClose={() => setConfirm(false)} />}
    </Sheet>
  )
}

// ── Rules ─────────────────────────────────────────────────────

const SUGGEST: Record<SecurityRule['kind'], string[]> = {
  name: ['admin', 'support', 'customer service'],
  word: ['t.me/', 'wa.me/', 'bit.ly', 'airdrop', 'judi', 'slot gacor'],
}

function Rules({ rules, loading }: { rules?: SecurityRule[]; loading: boolean }) {
  const [kind, setKind] = useState<SecurityRule['kind']>('word')
  const [pattern, setPattern] = useState('')
  const [action, setAction] = useState<SecurityAction>('delete')
  const [busy, setBusy] = useState(false)
  const all = rules ?? []
  const exists = (k: SecurityRule['kind'], p: string) => all.some((r) => r.kind === k && r.pattern.trim().toLowerCase() === p.trim().toLowerCase())

  async function add(p = pattern, k = kind, a: SecurityAction = action) {
    if (!p.trim() || exists(k, p)) return
    setBusy(true)
    const ok = await write(sb.from('security_rules').insert({ kind: k, pattern: p.trim(), action: a }).select('id'), 'security_rules')
    setBusy(false)
    if (ok && p === pattern) setPattern('')
  }

  if (loading) return <Spinner />
  const suggestions = SUGGEST[kind].filter((s) => !exists(kind, s))

  return (
    <div className="space-y-5">
      <Card className="p-5">
        <div className="flex items-center gap-2">
          <Segmented value={kind} onChange={(k) => { setKind(k); setAction(k === 'name' ? 'ban' : 'delete') }} options={[{ value: 'word', label: 'Word' }, { value: 'name', label: 'Name' }]} />
          <Input
            value={pattern}
            onChange={(e) => setPattern(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && !busy && add()}
            placeholder={kind === 'word' ? 'A word, phrase or link, e.g. airdrop or t.me/' : 'Part of a name, e.g. NS Trade Admin'}
            className="flex-1"
          />
          <Select value={action} onChange={(e) => setAction(e.target.value as SecurityAction)} className="!w-44">
            {ACTIONS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
          </Select>
          <Button variant="primary" icon={Plus} busy={busy} disabled={!pattern.trim() || exists(kind, pattern)} onClick={() => add()}>Add</Button>
        </div>
        <p className="mt-2.5 text-[12.5px] text-muted">
          {kind === 'word'
            ? 'Checks every message, including edited ones. Whole words only ("scam" won\'t hit "scampi"); anything with a dot or slash matches anywhere.'
            : 'Checks the name and username of whoever posts or joins. Catches tricks like "N.S Trade Adm1n" and look-alike letters. Admins are never touched.'}
        </p>
        {suggestions.length > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[12.5px] text-faint">Ideas</span>
            {suggestions.map((s) => (
              <button key={s} onClick={() => add(s, kind, kind === 'name' ? 'ban' : 'delete')} className="h-7 rounded-full border border-dashed border-line px-2.5 text-[12.5px] text-muted transition-colors hover:border-line-strong hover:text-fg">
                + {s}
              </button>
            ))}
          </div>
        )}
      </Card>

      {!all.length ? <Empty>No rules yet</Empty> : (
        <div className="grid grid-cols-2 gap-4">
          <RuleList title="Names" rules={all.filter((r) => r.kind === 'name')} empty="No name rules" />
          <RuleList title="Words" rules={all.filter((r) => r.kind === 'word')} empty="No word rules" />
        </div>
      )}
    </div>
  )
}

function RuleList({ title, rules, empty }: { title: string; rules: SecurityRule[]; empty: string }) {
  return (
    <Card>
      <div className="flex h-12 items-center px-5 text-[13px] text-muted">{title} <span className="ml-1.5 tabular-nums">{rules.length || ''}</span></div>
      {!rules.length ? <div className="px-5 pb-5 text-[13px] text-faint">{empty}</div> : (
        <Rows className="border-t border-line">
          {rules.map((r) => (
            <Row key={r.id} className="!min-h-[50px] !gap-2.5">
              <span className={cx('min-w-0 flex-1 truncate font-medium', !r.enabled && 'text-muted line-through')}>{r.pattern}</span>
              <select
                aria-label="What happens"
                value={r.action}
                onChange={(e) => write(sb.from('security_rules').update({ action: e.target.value }).eq('id', r.id), 'security_rules')}
                className={cx('h-[26px] cursor-pointer rounded-full border-0 px-2.5 text-[12.5px] font-medium', { gray: 'bg-ink/[0.08] text-fg/90', amber: 'bg-warn/[0.13] text-warn', red: 'bg-bad/[0.13] text-bad' }[ACTION_TONE[r.action]])}
              >
                {ACTIONS.map((a) => <option key={a.value} value={a.value}>{a.label}</option>)}
              </select>
              <Toggle on={r.enabled} onChange={(enabled) => write(sb.from('security_rules').update({ enabled }).eq('id', r.id), 'security_rules')} />
              <Button variant="ghost" size="sm" icon={X} aria-label="Remove rule" onClick={() => write(sb.from('security_rules').delete().eq('id', r.id), 'security_rules')} />
            </Row>
          ))}
        </Rows>
      )}
    </Card>
  )
}

// ── Activity ──────────────────────────────────────────────────

function Activity() {
  const [problems, setProblems] = useState(false)
  const events = useQ<SecurityEvent[]>(['security_events', problems], () => {
    const q = sb.from('security_events').select().order('created_at', { ascending: false }).limit(150)
    return problems ? q.eq('status', 'failed') : q
  })
  return (
    <div className="space-y-3">
      <Segmented value={problems ? 'problems' : 'all'} onChange={(v) => setProblems(v === 'problems')} options={[{ value: 'all', label: 'Everything' }, { value: 'problems', label: 'Problems' }]} />
      {events.isLoading ? <Spinner /> : !events.data?.length ? <Empty>{problems ? 'No problems' : 'Nothing caught yet.'}</Empty> : (
        <Card>
          <Rows>
            {events.data.map((e) => (
              <Row key={e.id} className="!items-start !py-3.5">
                <Avatar name={e.user_name || e.username || '?'} size={32} />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[13.5px]">
                    <span className="font-medium">{e.user_name || 'No name'}</span>
                    {e.username && <span className="text-muted"> @{e.username}</span>}
                    <span className="text-muted"> in </span>{e.chat_title || 'a group'}
                  </div>
                  <div className="truncate text-[12.5px] text-muted">
                    {e.rule_kind === 'name' ? 'Name contains' : 'Message contains'} "{e.pattern}"{e.preview ? ` · “${e.preview}”` : ''}
                  </div>
                  {e.detail && <div className="mt-0.5 truncate text-[12.5px] text-bad/90">{e.detail}</div>}
                </div>
                <div className="flex shrink-0 flex-wrap justify-end gap-1">
                  {e.actions.map((a) => <Pill key={a} tone={DONE[a]?.tone ?? 'gray'}>{DONE[a]?.label ?? a}</Pill>)}
                  {e.status === 'failed' && <Pill tone="red">Failed</Pill>}
                </div>
                <span className="w-14 shrink-0 pt-1 text-right text-[12.5px] text-muted tabular-nums" title={new Date(e.created_at).toLocaleString()}>{shortTime(e.created_at)}</span>
              </Row>
            ))}
          </Rows>
        </Card>
      )}
    </div>
  )
}

// ── Reports ───────────────────────────────────────────────────

function ReportsModal({ saved, onClose }: { saved: string; onClose: () => void }) {
  const [value, setValue] = useState(saved)
  const [busy, setBusy] = useState<'' | 'save' | 'test'>('')
  const clean = (v: string) => {
    const t = v.trim().replace(/^https?:\/\/t\.me\//i, '')
    return /^-?\d+$/.test(t) || !t ? t : `@${t.replace(/^@/, '')}`
  }
  const changed = clean(value) !== saved

  async function save() {
    setBusy('save')
    await write(sb.from('settings').upsert({ key: REPORT_TO, value: clean(value), updated_at: new Date().toISOString() }).select('key'), 'settings')
    setValue(clean(value))
    setBusy('')
    toast('Saved', 'ok')
  }

  async function test() {
    setBusy('test')
    try {
      const r = await runJob<{ from: string }>('reaction.security.test', {}, 60_000)
      toast(`Test sent from ${r.from}. Check Telegram.`, 'ok')
    } catch (e) {
      toast((e as Error).message)
    }
    setBusy('')
  }

  return (
    <Modal title="Reports" onClose={onClose} footer={
      <>
        <Button busy={busy === 'test'} disabled={!saved || changed} onClick={test}>Send test</Button>
        <Button variant="primary" busy={busy === 'save'} disabled={!changed} onClick={save}>Save</Button>
      </>
    }>
      <p className="text-[13.5px] leading-relaxed text-muted">Each time the guard removes something, it sends a short message to this Telegram account: who, where, which rule, and what was done.</p>
      <Field label="Team account">
        <Input autoFocus placeholder="@username" value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && changed && save()} />
      </Field>
      <p className="text-[12.5px] text-muted">A @username works best. Leave empty to turn reports off.</p>
    </Modal>
  )
}
