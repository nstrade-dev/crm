import { useMemo, useState, type ReactNode } from 'react'
import { CircleAlert, KeyRound, LogIn, Megaphone, Plus, RefreshCw, Send, Trash2, UsersRound } from 'lucide-react'
import { run, runJob, sb } from '@/lib/data'
import { toast } from '@/lib/toast'
import type { ReactionAccount, ReactionEvent, ReactionTarget } from '@/lib/types'
import { ago, cx, shortTime } from '@/lib/util'
import { Avatar, Button, Card, Confirm, Dot, Empty, Field, Input, Page, Pill, Row, Rows, Segmented, Sheet, Spinner, Stat, Textarea, Toggle } from '@/ui'
import { refresh, write } from '../content/parts/kit'
import { Guide } from './parts/Guide'
import { KeysModal, LoginModal } from './parts/Login'
import { accountName, show, STATUS, useAccounts, useEmoji, useEvents, useKeys, useReactor, useSummary, useTargets } from './parts/shared'

type Tab = 'accounts' | 'targets' | 'activity'

export default function Reaction() {
  const [tab, setTab] = useState<Tab>(() => (localStorage.getItem('reaction-tab') as Tab) || 'accounts')
  const pick = (t: Tab) => { setTab(t); localStorage.setItem('reaction-tab', t) }
  const reactor = useReactor()
  const keys = useKeys()
  const accounts = useAccounts()
  const targets = useTargets()
  const summary = useSummary()
  const [guide, setGuide] = useState<false | 'dashboard' | 'vps'>(false)
  const [keysOpen, setKeysOpen] = useState(false)
  const [login, setLogin] = useState<false | 'new' | ReactionAccount>(false)
  const [newTarget, setNewTarget] = useState(false)

  const list = accounts.data ?? []
  const online = list.filter((a) => a.status === 'online').length
  const addAccount = () => (keys.ready ? setLogin('new') : setKeysOpen(true))

  const action = tab === 'accounts'
    ? <Button variant="primary" icon={Plus} onClick={addAccount}>Add account</Button>
    : tab === 'targets' ? <Button variant="primary" icon={Plus} onClick={() => setNewTarget(true)}>Add target</Button> : null

  return (
    <Page
      title="Reaction"
      tabs={
        <Segmented value={tab} onChange={pick} options={[
          { value: 'accounts', label: <>Accounts <Count n={list.length} /></> },
          { value: 'targets', label: <>Targets <Count n={targets.data?.length} /></> },
          { value: 'activity', label: 'Activity' },
        ]} />
      }
      filters={
        <>
          <button title={reactor.online && reactor.host ? `Running on ${reactor.host}` : undefined} onClick={() => setGuide(reactor.online ? 'dashboard' : 'vps')} className="mr-1 flex h-9 shrink-0 items-center gap-2 rounded-full px-3 text-[13px] text-muted transition-colors hover:bg-ink/[0.05] hover:text-fg">
            <Dot tone={reactor.loading ? 'gray' : reactor.online ? 'green' : 'red'} />
            {reactor.online ? 'Reactor online' : 'Reactor offline'}
          </button>
          <Button variant="ghost" icon={KeyRound} onClick={() => setKeysOpen(true)}>Telegram keys</Button>
          <Button variant="outline" icon={CircleAlert} aria-label="How to set it up" title="How to set it up" onClick={() => setGuide('dashboard')} />
        </>
      }
      actions={action}
    >
      <NextStep reactorOnline={reactor.online || reactor.loading} keysReady={keys.ready || keys.loading} hasAccounts={list.length > 0 || accounts.isLoading}
        hasTargets={Boolean(targets.data?.length) || targets.isLoading}
        onGuide={() => setGuide('vps')} onKeys={() => setKeysOpen(true)} onAccount={addAccount} onTarget={() => { pick('targets'); setNewTarget(true) }} />

      <div className="mb-6 grid grid-cols-3 gap-4 max-lg:mb-4 max-lg:gap-2">
        <Stat label="Accounts online" value={<>{online}<span className="text-muted"> / {list.length}</span></>} />
        <Stat label="Reactions today" value={summary.data?.ok ?? 0} />
        <Stat label="Failed today" value={summary.data?.failed ?? 0} hint={summary.data?.failed ? <button className="underline hover:text-fg" onClick={() => pick('activity')}>See why</button> : undefined} />
      </div>

      {tab === 'accounts' && <Accounts accounts={accounts.data} loading={accounts.isLoading} today={summary.data?.accounts ?? {}} onLogin={setLogin} onAdd={addAccount} />}
      {tab === 'targets' && <Targets targets={targets.data} accounts={list} loading={targets.isLoading} onAdd={() => setNewTarget(true)} />}
      {tab === 'activity' && <Activity accounts={list} />}

      {guide && <Guide start={guide} onClose={() => setGuide(false)} />}
      {keysOpen && <KeysModal onClose={() => setKeysOpen(false)} onSaved={() => !list.length && setLogin('new')} />}
      {login && <LoginModal account={login === 'new' ? undefined : login} onClose={() => setLogin(false)} />}
      {newTarget && <TargetSheet accounts={list} onClose={() => setNewTarget(false)} />}
    </Page>
  )
}

const Count = ({ n }: { n?: number }) => (n ? <span className="ml-1 text-muted tabular-nums">{n}</span> : null)

/** One line that says what to do next, until everything is set up. */
function NextStep({ reactorOnline, keysReady, hasAccounts, hasTargets, onGuide, onKeys, onAccount, onTarget }: {
  reactorOnline: boolean; keysReady: boolean; hasAccounts: boolean; hasTargets: boolean
  onGuide: () => void; onKeys: () => void; onAccount: () => void; onTarget: () => void
}) {
  const step: [string, string, () => void] | null =
    !reactorOnline ? ['The Reactor is not running on your VPS yet, so accounts cannot connect.', 'How to start it', onGuide]
      : !keysReady ? ['First, add your Telegram app keys from my.telegram.org.', 'Add keys', onKeys]
        : !hasAccounts ? ['Next, log in your first Telegram account.', 'Add account', onAccount]
          : !hasTargets ? ['Last step: tell the accounts which channel or group to react in.', 'Add target', onTarget]
            : null
  if (!step) return null
  return (
    <Card className="mb-5 flex items-center gap-3 px-5 py-3.5">
      <CircleAlert size={17} strokeWidth={1.6} className="shrink-0 text-warn" />
      <span className="min-w-0 flex-1 text-[13.5px]">{step[0]}</span>
      <Button size="sm" onClick={step[2]}>{step[1]}</Button>
    </Card>
  )
}

// ── Accounts ──────────────────────────────────────────────────

function Accounts({ accounts, loading, today, onLogin, onAdd }: {
  accounts?: ReactionAccount[]; loading: boolean; today: Record<string, { ok: number; failed: number }>
  onLogin: (a: ReactionAccount) => void; onAdd: () => void
}) {
  const [openId, setOpenId] = useState<string | null>(null)
  const open = accounts?.find((a) => a.id === openId)
  if (loading) return <Spinner />
  if (!accounts?.length) return <Empty action={<Button variant="primary" icon={Plus} onClick={onAdd}>Add account</Button>}>No accounts yet</Empty>

  return (
    <Card>
      <Rows>
        {accounts.map((a) => {
          const s = STATUS[a.status]
          const needsLogin = a.status === 'login' || a.status === 'logged_out'
          return (
            <Row key={a.id} onClick={() => setOpenId(a.id)}>
              <Avatar name={accountName(a)} size={34} />
              <div className="contents max-lg:block max-lg:min-w-0 max-lg:flex-1">
              <div className="min-w-0 flex-[1.2]">
                <div className="truncate font-medium">{accountName(a)}</div>
                <div className="truncate text-[12.5px] text-muted">{[a.username && `@${a.username}`, a.phone].filter(Boolean).join(' · ')}</div>
              </div>
              <div className="flex min-w-0 flex-1 items-center gap-0.5 text-[17px] max-lg:hidden" title="Picks one at random">
                {a.reactions.length ? a.reactions.slice(0, 8).map((r) => <span key={r}>{show(r)}</span>) : <span className="text-[12.5px] text-bad">No reactions picked</span>}
                {a.reactions.length > 8 && <span className="ml-1 text-[12.5px] text-muted">+{a.reactions.length - 8}</span>}
              </div>
              <div className="w-20 text-right text-[12.5px] text-muted tabular-nums max-lg:hidden" title={a.last_reaction_at ? `Last reaction ${ago(a.last_reaction_at)} ago` : undefined}>
                {today[a.id]?.ok ?? 0} today
              </div>
              <div className="flex w-36 min-w-0 items-center gap-2 text-[12.5px] max-lg:w-auto" title={a.status_detail ?? undefined}>
                <Dot tone={a.enabled || needsLogin ? s.tone : 'gray'} />
                <span className="truncate text-muted">{!a.enabled && !needsLogin ? 'Paused' : a.status === 'error' && a.status_detail ? a.status_detail : s.text}<span className="lg:hidden"> · {today[a.id]?.ok ?? 0} today</span></span>
              </div>
              </div>
              <div className="flex w-[76px] justify-end">
                {needsLogin
                  ? <Button size="sm" icon={LogIn} onClick={(e) => { e.stopPropagation(); onLogin(a) }}>Log in</Button>
                  : <Toggle on={a.enabled} onChange={(enabled) => write(sb.from('reaction_accounts').update({ enabled }).eq('id', a.id), 'reaction_accounts')} />}
              </div>
            </Row>
          )
        })}
      </Rows>
      {open && <AccountSheet key={open.id} account={open} all={accounts} onLogin={() => { setOpenId(null); onLogin(open) }} onClose={() => setOpenId(null)} />}
    </Card>
  )
}

/** Tap emoji to add or remove them. The chosen ones show first, in the order they were picked. */
function EmojiPicker({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const all = useEmoji()
  const toggle = (e: string) => onChange(value.includes(e) ? value.filter((x) => x !== e) : [...value, e])
  return (
    <div>
      <div className="flex min-h-[46px] flex-wrap items-center gap-1 rounded-2xl border border-line bg-ink/[0.03] p-1.5">
        {value.map((e) => (
          <button key={e} title="Remove" onClick={() => toggle(e)} className="flex size-[34px] items-center justify-center rounded-xl bg-ink/[0.08] text-[19px] transition-colors hover:bg-bad/15">
            {show(e)}
          </button>
        ))}
        {!value.length && <span className="px-2 text-[13px] text-muted">Tap emoji below</span>}
      </div>
      <div className="mt-2 grid grid-cols-[repeat(auto-fill,minmax(36px,1fr))] gap-0.5">
        {all.map((e) => (
          <button
            key={e}
            onClick={() => toggle(e)}
            className={cx('flex h-9 items-center justify-center rounded-xl text-[19px] transition-colors', value.includes(e) ? 'bg-ink/[0.12] ring-1 ring-line-strong' : 'hover:bg-ink/[0.06]')}
          >
            {show(e)}
          </button>
        ))}
      </div>
    </div>
  )
}

function AccountSheet({ account, all, onLogin, onClose }: { account: ReactionAccount; all: ReactionAccount[]; onLogin: () => void; onClose: () => void }) {
  const [label, setLabel] = useState(account.label)
  const [reactions, setReactions] = useState(account.reactions)
  const [proxy, setProxy] = useState(account.proxy)
  const [busy, setBusy] = useState(false)
  const [confirm, setConfirm] = useState<false | 'delete' | 'all'>(false)
  const s = STATUS[account.status]

  async function save() {
    setBusy(true)
    const ok = await write(sb.from('reaction_accounts').update({ label: label.trim(), reactions, proxy: proxy.trim() }).eq('id', account.id).select('id'), 'reaction_accounts')
    setBusy(false)
    if (ok) onClose()
  }

  async function useForAll() {
    await write(sb.from('reaction_accounts').update({ reactions }).in('id', all.map((a) => a.id)).select('id'), 'reaction_accounts')
    toast(`Reactions set for all ${all.length} accounts`, 'ok')
  }

  async function remove() {
    // Row first: the Reactor then logs the account out of Telegram before its session is wiped.
    await write(sb.from('reaction_accounts').delete().eq('id', account.id), 'reaction_accounts')
    await run(sb.rpc('set_secret', { k: `reaction:${account.id}`, v: '' }))
    onClose()
  }

  return (
    <Sheet title={accountName(account)} onClose={onClose} width={520} footer={
      <>
        <Button variant="danger" icon={Trash2} className="mr-auto" onClick={() => setConfirm('delete')}>Remove</Button>
        <Button variant="primary" busy={busy} disabled={!reactions.length} onClick={save}>Save</Button>
      </>
    }>
      <div className="flex items-center gap-2.5 rounded-2xl border border-line px-4 py-3 text-[13px]">
        <Dot tone={s.tone} />
        <div className="min-w-0 flex-1">
          <div>{s.text}{account.username ? ` as @${account.username}` : ''}</div>
          {account.status_detail && <div className="text-[12.5px] text-muted">{account.status_detail}</div>}
        </div>
        {account.status !== 'online' && account.status !== 'connecting' && <Button size="sm" icon={LogIn} onClick={onLogin}>{account.status === 'login' ? 'Log in' : 'Log in again'}</Button>}
      </div>

      <Field label="Name (only you see it)"><Input value={label} maxLength={40} placeholder={account.name || 'Account'} onChange={(e) => setLabel(e.target.value)} /></Field>

      <div>
        <div className="mb-1.5 flex items-baseline justify-between">
          <span className="text-[12.5px] text-muted">Reactions · picks one at random for every post</span>
          {all.length > 1 && <button disabled={!reactions.length} onClick={() => setConfirm('all')} className="text-[12.5px] text-muted underline hover:text-fg disabled:opacity-40">Use for all accounts</button>}
        </div>
        <EmojiPicker value={reactions} onChange={setReactions} />
      </div>

      <details className="group rounded-2xl border border-line px-4 py-3">
        <summary className="cursor-pointer text-[13px] text-muted select-none group-open:mb-3">Advanced</summary>
        <div className="space-y-3">
          <Field label="Phone"><Input value={account.phone} disabled /></Field>
          <Field label="Proxy (optional)">
            <Input placeholder="socks5://user:password@host:port" value={proxy} onChange={(e) => setProxy(e.target.value)} />
          </Field>
          <p className="text-[12.5px] text-muted">Gives this account its own internet address, so many accounts don't all come from your VPS.</p>
        </div>
      </details>

      {confirm === 'delete' && <Confirm title={`Remove ${accountName(account)}?`} action="Remove" onConfirm={remove} onClose={() => setConfirm(false)} />}
      {confirm === 'all' && (
        <Confirm title={`Give all ${all.length} accounts these reactions?`} action="Apply to all" onConfirm={useForAll} onClose={() => setConfirm(false)} />
      )}
    </Sheet>
  )
}

// ── Targets ───────────────────────────────────────────────────

const TARGET_TONE = { ready: 'green', checking: 'amber', error: 'red' } as const

function targetLabel(t: ReactionTarget) {
  return t.title || t.chat || (t.from_users.length ? 'Any group' : 'Target')
}

function Targets({ targets, accounts, loading, onAdd }: { targets?: ReactionTarget[]; accounts: ReactionAccount[]; loading: boolean; onAdd: () => void }) {
  const [openId, setOpenId] = useState<string | null>(null)
  const open = targets?.find((t) => t.id === openId)
  if (loading) return <Spinner />
  if (!targets?.length) return <Empty action={<Button variant="primary" icon={Plus} onClick={onAdd}>Add target</Button>}>No targets yet</Empty>

  return (
    <Card>
      <Rows>
        {targets.map((t) => (
          <Row key={t.id} onClick={() => setOpenId(t.id)}>
            <span className="flex size-[34px] shrink-0 items-center justify-center rounded-full border border-line bg-ink/[0.05] text-muted">
              {t.chat ? <Megaphone size={16} strokeWidth={1.6} /> : <UsersRound size={16} strokeWidth={1.6} />}
            </span>
            <div className="contents max-lg:block max-lg:min-w-0 max-lg:flex-1">
            <div className="min-w-0 flex-[1.4]">
              <div className="truncate font-medium">{targetLabel(t)}</div>
              <div className="truncate text-[12.5px] text-muted">
                {[t.title && t.chat, t.from_users.length ? `only from ${t.from_users.join(', ')}` : 'every post'].filter(Boolean).join(' · ')}
              </div>
            </div>
            <div className="min-w-0 flex-1 truncate text-[12.5px] text-muted">
              {t.accounts.length ? `${t.accounts.length} account${t.accounts.length > 1 ? 's' : ''}` : `All accounts`}
              {' · '}{t.delay_min}–{t.delay_max}s{t.chance < 100 ? ` · ${t.chance}%` : ''}
            </div>
            <div className="flex w-40 min-w-0 items-center gap-2 text-[12.5px] max-lg:w-auto" title={t.status_detail ?? undefined}>
              <Dot tone={t.enabled ? TARGET_TONE[t.status] : 'gray'} />
              <span className="truncate text-muted">{!t.enabled ? 'Paused' : t.status === 'ready' ? 'Ready' : t.status_detail || (t.status === 'checking' ? 'Checking…' : 'Problem')}</span>
            </div>
            </div>
            <Toggle on={t.enabled} onChange={(enabled) => write(sb.from('reaction_targets').update({ enabled }).eq('id', t.id), 'reaction_targets')} />
          </Row>
        ))}
      </Rows>
      {open && <TargetSheet key={open.id} target={open} accounts={accounts} onClose={() => setOpenId(null)} />}
    </Card>
  )
}

function Num({ value, onChange, min, max, suffix }: { value: number; onChange: (n: number) => void; min: number; max: number; suffix: string }) {
  return (
    <div className="relative">
      <Input type="number" min={min} max={max} value={value} onChange={(e) => onChange(Math.max(min, Math.min(max, Number(e.target.value) || 0)))} className="!pr-9 tabular-nums" />
      <span className="pointer-events-none absolute top-1/2 right-3.5 -translate-y-1/2 text-[12.5px] text-muted">{suffix}</span>
    </div>
  )
}

function TargetSheet({ target, accounts, onClose }: { target?: ReactionTarget; accounts: ReactionAccount[]; onClose: () => void }) {
  const [chat, setChat] = useState(target?.chat ?? '')
  const [from, setFrom] = useState((target?.from_users ?? []).join('\n'))
  const [chosen, setChosen] = useState<string[]>(target?.accounts ?? [])
  const [some, setSome] = useState(Boolean(target?.accounts.length))
  const [delayMin, setDelayMin] = useState(target?.delay_min ?? 5)
  const [delayMax, setDelayMax] = useState(target?.delay_max ?? 90)
  const [chance, setChance] = useState(target?.chance ?? 100)
  const [busy, setBusy] = useState<'' | 'save' | 'join' | 'test' | 'check'>('')
  const [confirm, setConfirm] = useState(false)

  const fromUsers = useMemo(() => from.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean), [from])
  const valid = (chat.trim() || fromUsers.length) && delayMax >= delayMin && (!some || chosen.length)
  const reacting = some ? chosen.length : accounts.length

  async function save() {
    setBusy('save')
    const patch = {
      chat: chat.trim(),
      from_users: fromUsers,
      accounts: some ? chosen : [],
      delay_min: delayMin,
      delay_max: delayMax,
      chance,
      // A new chat must be looked up again by the Reactor.
      ...(!target || target.chat !== chat.trim() ? { status: 'checking', status_detail: null, chat_id: null, title: '' } : {}),
    }
    const ok = target
      ? await write(sb.from('reaction_targets').update(patch).eq('id', target.id).select('id'), 'reaction_targets')
      : await write(sb.from('reaction_targets').insert(patch).select('id'), 'reaction_targets')
    setBusy('')
    if (ok) onClose()
  }

  async function job(kind: 'join' | 'test' | 'check') {
    if (!target) return
    setBusy(kind)
    try {
      const r = await runJob<{ accounts?: number; minutes?: number; title?: string }>(`reaction.target.${kind}`, { target_id: target.id }, 60_000)
      if (kind === 'join') toast(`${r.accounts} account${r.accounts === 1 ? '' : 's'} joining, about ${r.minutes} min. Watch Activity.`, 'ok')
      if (kind === 'test') toast(r.accounts ? `${r.accounts} account${r.accounts === 1 ? '' : 's'} will react within 12 seconds` : 'No account could react. Check that they are online and have reactions.', r.accounts ? 'ok' : 'bad')
      if (kind === 'check') await refresh('reaction_targets')
    } catch (e) {
      toast((e as Error).message)
    }
    setBusy('')
  }

  async function remove() {
    await write(sb.from('reaction_targets').delete().eq('id', target!.id), 'reaction_targets')
    onClose()
  }

  return (
    <Sheet title={target ? targetLabel(target) : 'Add target'} onClose={onClose} width={520} footer={
      <>
        {target && <Button variant="danger" icon={Trash2} className="mr-auto" onClick={() => setConfirm(true)}>Remove</Button>}
        <Button variant="primary" busy={busy === 'save'} disabled={!valid} onClick={save}>{target ? 'Save' : 'Add'}</Button>
      </>
    }>
      {target && (
        <div className="rounded-2xl border border-line px-4 py-3">
          <div className="flex items-center gap-2.5 text-[13px]">
            <Dot tone={TARGET_TONE[target.status]} />
            <span className="min-w-0 flex-1">{target.status === 'ready' ? (target.title ? `Found: ${target.title}` : 'Ready') : target.status_detail || 'Checking…'}</span>
            <Button size="sm" variant="ghost" icon={RefreshCw} busy={busy === 'check'} onClick={() => job('check')}>Check</Button>
          </div>
          {target.chat && (
            <div className="mt-3 flex gap-2 border-t border-line pt-3">
              <Button size="sm" icon={UsersRound} busy={busy === 'join'} onClick={() => job('join')}>Join with accounts</Button>
              <Button size="sm" icon={Send} busy={busy === 'test'} disabled={target.status !== 'ready'} onClick={() => job('test')}>React to latest post</Button>
            </div>
          )}
        </div>
      )}

      <Field label="Channel or group">
        <Input autoFocus={!target} placeholder="@channel, t.me/channel, invite link or -100…" value={chat} onChange={(e) => setChat(e.target.value)} />
      </Field>

      <Field label="Only posts from (optional)">
        <Textarea rows={2} className="!min-h-0" placeholder={'@username or user ID, one per line'} value={from} onChange={(e) => setFrom(e.target.value)} />
      </Field>
      <p className="-mt-2 text-[12.5px] text-muted">
        {fromUsers.length
          ? chat.trim() ? 'Reacts only when one of these people posts in this chat.' : 'Reacts when one of these people posts in any group the accounts are in.'
          : 'Empty: reacts to every new post in the chat.'}
      </p>

      <div>
        <div className="mb-1.5 text-[12.5px] text-muted">Which accounts react</div>
        <Segmented value={some ? 'some' : 'all'} onChange={(v) => setSome(v === 'some')} options={[{ value: 'all', label: `All (${accounts.length})` }, { value: 'some', label: 'Choose' }]} />
        {some && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {accounts.map((a) => {
              const on = chosen.includes(a.id)
              return (
                <button key={a.id} onClick={() => setChosen(on ? chosen.filter((x) => x !== a.id) : [...chosen, a.id])}
                  className={cx('h-8 rounded-full border px-3 text-[13px] transition-colors', on ? 'border-line-strong bg-ink/[0.1]' : 'border-line text-muted hover:text-fg')}>
                  {accountName(a)}
                </button>
              )
            })}
            {!accounts.length && <span className="text-[13px] text-muted">Add accounts first.</span>}
          </div>
        )}
      </div>

      <div>
        <div className="mb-1.5 text-[12.5px] text-muted">React after</div>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2">
          <Num value={delayMin} onChange={setDelayMin} min={0} max={3600} suffix="sec" />
          <span className="text-muted">to</span>
          <Num value={delayMax} onChange={setDelayMax} min={0} max={3600} suffix="sec" />
        </div>
        {delayMax < delayMin && <p className="mt-1.5 text-[12.5px] text-bad">The second number must be the bigger one.</p>}
      </div>

      <div>
        <div className="mb-1.5 flex items-baseline justify-between text-[12.5px] text-muted">
          <span>Share of accounts that react to each post</span>
          <span className="text-fg tabular-nums">{chance}%</span>
        </div>
        <input type="range" min={10} max={100} step={5} value={chance} onChange={(e) => setChance(Number(e.target.value))} className="w-full accent-[var(--color-fg)]" />
        <p className="mt-1 text-[12.5px] text-muted">
          About {Math.round((reacting * chance) / 100)} of {reacting} account{reacting === 1 ? '' : 's'} per post, each at a random moment in that time.
        </p>
      </div>

      {confirm && <Confirm title="Remove this target?" action="Remove" onConfirm={remove} onClose={() => setConfirm(false)} />}
    </Sheet>
  )
}

// ── Activity ──────────────────────────────────────────────────

function Activity({ accounts }: { accounts: ReactionAccount[] }) {
  const [problems, setProblems] = useState(false)
  const events = useEvents(problems)
  const name = (id: string | null) => {
    const a = accounts.find((x) => x.id === id)
    return a ? accountName(a) : 'Removed account'
  }

  return (
    <div className="space-y-3">
      <Segmented value={problems ? 'problems' : 'all'} onChange={(v) => setProblems(v === 'problems')} options={[{ value: 'all', label: 'Everything' }, { value: 'problems', label: 'Problems' }]} />
      {events.isLoading ? <Spinner /> : !events.data?.length ? <Empty>{problems ? 'No problems' : 'Nothing yet. Reactions show up here as they happen.'}</Empty> : (
        <Card>
          <Rows>
            {events.data.map((e) => <EventRow key={e.id} event={e} who={name(e.account_id)} />)}
          </Rows>
        </Card>
      )}
    </div>
  )
}

function EventRow({ event: e, who }: { event: ReactionEvent; who: string }) {
  const where = e.chat_title || (e.chat_id ? String(e.chat_id) : 'a chat')
  const what: ReactNode = e.kind === 'join'
    ? <>{e.status === 'ok' ? (e.detail === 'Already a member' ? 'is already in' : 'joined') : 'could not join'} <span className="text-fg">{where}</span></>
    : <>{e.status === 'ok' ? 'reacted in' : e.status === 'skipped' ? 'skipped a post in' : 'could not react in'} <span className="text-fg">{where}</span></>
  return (
    <Row className="!min-h-[52px]">
      <span className="flex w-8 shrink-0 justify-center text-[19px]">{e.kind === 'join' ? <UsersRound size={16} strokeWidth={1.6} className="text-muted" /> : e.emoji ? show(e.emoji) : '·'}</span>
      <div className="min-w-0 flex-1">
        <div className="truncate text-[13.5px]"><span className="font-medium">{who}</span> <span className="text-muted">{what}</span></div>
        {e.status !== 'ok' && e.detail && <div className="truncate text-[12.5px] text-muted">{e.detail}</div>}
      </div>
      {e.status !== 'ok' && <Pill tone={e.status === 'failed' ? 'red' : 'amber'}>{e.status === 'failed' ? 'Failed' : 'Skipped'}</Pill>}
      <span className="w-14 text-right text-[12.5px] text-muted tabular-nums" title={new Date(e.created_at).toLocaleString()}>{shortTime(e.created_at)}</span>
    </Row>
  )
}
