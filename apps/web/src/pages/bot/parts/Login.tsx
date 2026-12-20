import { useState } from 'react'
import { CircleCheck } from 'lucide-react'
import { run, runJob, sb } from '@/lib/data'
import { toast } from '@/lib/toast'
import type { ReactionAccount } from '@/lib/types'
import { Button, Field, Input, Modal } from '@/ui'
import { refresh, write } from '../../content/parts/kit'
import { API_HASH, API_ID, accountName, useKeys } from './shared'

/** The api_id / api_hash from my.telegram.org. Saved write-only: nobody can read them back. */
export function KeysModal({ onClose, onSaved }: { onClose: () => void; onSaved?: () => void }) {
  const { ready } = useKeys()
  const [id, setId] = useState('')
  const [hash, setHash] = useState('')
  const [busy, setBusy] = useState(false)
  const valid = /^\d{3,12}$/.test(id.trim()) && /^[a-f0-9]{32}$/i.test(hash.trim())

  async function save() {
    setBusy(true)
    const a = await run(sb.rpc('set_secret', { k: API_ID, v: id.trim() }))
    const b = a !== undefined && (await run(sb.rpc('set_secret', { k: API_HASH, v: hash.trim().toLowerCase() })))
    await refresh('secrets')
    setBusy(false)
    if (b !== undefined && b !== false) {
      // Accounts waiting for the keys start right away.
      await run(sb.from('jobs').insert({ type: 'reaction.sync' }))
      toast('Telegram keys saved', 'ok')
      onSaved?.()
      onClose()
    }
  }

  return (
    <Modal title="Telegram keys" onClose={onClose} footer={<Button variant="primary" busy={busy} disabled={!valid} onClick={save}>Save</Button>}>
      <p className="text-[13.5px] leading-relaxed text-muted">
        From <span className="text-fg">my.telegram.org</span> → API development tools. One pair works for all accounts.
        {ready && ' Keys are saved; paste new ones only to replace them.'}
      </p>
      <Field label="App api_id"><Input autoFocus inputMode="numeric" placeholder={ready ? '••••••' : '1234567'} value={id} onChange={(e) => setId(e.target.value.replace(/\D/g, ''))} /></Field>
      <Field label="App api_hash"><Input type="password" autoComplete="off" placeholder={ready ? '••••••••••••••••' : '32 letters and numbers'} value={hash} onChange={(e) => setHash(e.target.value.trim())} /></Field>
    </Modal>
  )
}

type Step = 'phone' | 'code' | 'password' | 'done'

/**
 * Adds an account, or logs an existing one in again: phone → code from Telegram → cloud password (only if it has one).
 * The Reactor on the VPS talks to Telegram; this window only passes along what you type.
 */
export function LoginModal({ account, onClose }: { account?: ReactionAccount; onClose: () => void }) {
  const [row, setRow] = useState<ReactionAccount | undefined>(account)
  const [step, setStep] = useState<Step>('phone')
  const [label, setLabel] = useState(account?.label ?? '')
  const [phone, setPhone] = useState(account?.phone ?? '')
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const [hint, setHint] = useState('')
  const [via, setVia] = useState<'app' | 'sms'>('app')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const cleanPhone = phone.replace(/[^\d+]/g, '')
  const phoneOk = /^\+?\d{7,15}$/.test(cleanPhone)

  async function attempt(task: () => Promise<void>) {
    setBusy(true)
    setError('')
    try {
      await task()
    } catch (e) {
      setError((e as Error).message)
    }
    setBusy(false)
  }

  const sendCode = () => attempt(async () => {
    const number = cleanPhone.startsWith('+') ? cleanPhone : `+${cleanPhone}`
    let target = row
    if (!target) {
      target = await write<ReactionAccount>(sb.from('reaction_accounts').insert({ label: label.trim(), phone: number }).select().single(), 'reaction_accounts')
      if (!target) return
      setRow(target)
    } else if (target.phone !== number || target.label !== label.trim()) {
      await write(sb.from('reaction_accounts').update({ phone: number, label: label.trim() }).eq('id', target.id), 'reaction_accounts')
    }
    const r = await runJob<{ via: 'app' | 'sms' }>('reaction.login.start', { account_id: target.id }, 60_000)
    setVia(r.via)
    setStep('code')
  })

  const sendSecond = (kind: 'code' | 'password') => attempt(async () => {
    const r = await runJob<{ done?: boolean; password?: boolean; hint?: string }>(
      `reaction.login.${kind}`,
      kind === 'code' ? { account_id: row!.id, code: code.trim() } : { account_id: row!.id, password },
      60_000,
    )
    setPassword('')
    if (r.password) {
      setHint(r.hint ?? '')
      setStep('password')
    } else {
      await refresh('reaction_accounts')
      setStep('done')
    }
  })

  const footer = {
    phone: <Button variant="primary" busy={busy} disabled={!phoneOk} onClick={sendCode}>Send code</Button>,
    code: (
      <>
        <Button variant="ghost" disabled={busy} onClick={() => { setStep('phone'); setCode(''); setError('') }}>Back</Button>
        <Button variant="primary" busy={busy} disabled={code.trim().length < 5} onClick={() => sendSecond('code')}>Log in</Button>
      </>
    ),
    password: <Button variant="primary" busy={busy} disabled={!password} onClick={() => sendSecond('password')}>Log in</Button>,
    done: (
      <>
        {!account && <Button variant="ghost" onClick={() => { setRow(undefined); setLabel(''); setPhone(''); setCode(''); setStep('phone') }}>Add another</Button>}
        <Button variant="primary" onClick={onClose}>Done</Button>
      </>
    ),
  }[step]

  const title = account ? `Log in ${accountName(account)}` : 'Add account'

  return (
    <Modal title={title} onClose={onClose} footer={footer}>
      {step === 'phone' && (
        <>
          {!account && <Field label="Name (only you see it)"><Input autoFocus placeholder="Account 1" value={label} maxLength={40} onChange={(e) => setLabel(e.target.value)} /></Field>}
          <Field label="Phone number">
            <Input autoFocus={Boolean(account)} inputMode="tel" placeholder="+62 812 3456 7890" value={phone} onChange={(e) => setPhone(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && phoneOk && !busy && sendCode()} />
          </Field>
          <p className="text-[12.5px] text-muted">With country code. Telegram sends a login code to this account.</p>
        </>
      )}

      {step === 'code' && (
        <>
          <p className="text-[13.5px] leading-relaxed text-muted">
            {via === 'app'
              ? <>Telegram sent a code to the <span className="text-fg">Telegram app</span> where this account is logged in. Look for a message from "Telegram".</>
              : <>Telegram sent the code by <span className="text-fg">SMS</span> to {cleanPhone}.</>}
          </p>
          <Field label="Code">
            <Input
              autoFocus
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="12345"
              value={code}
              maxLength={8}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
              onKeyDown={(e) => e.key === 'Enter' && code.length >= 5 && !busy && sendSecond('code')}
              className="text-center text-[20px] tracking-[0.4em] tabular-nums"
            />
          </Field>
        </>
      )}

      {step === 'password' && (
        <>
          <p className="text-[13.5px] leading-relaxed text-muted">This account has two-step verification. Type its cloud password.</p>
          <Field label={hint ? `Password (hint: ${hint})` : 'Password'}>
            <Input autoFocus type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && password && !busy && sendSecond('password')} />
          </Field>
        </>
      )}

      {step === 'done' && (
        <div className="flex flex-col items-center gap-3 py-4 text-center">
          <CircleCheck size={36} strokeWidth={1.4} className="text-ok" />
          <div className="text-[15px] font-medium">Connected</div>
          <p className="text-[13.5px] text-muted">It starts reacting to your targets right away. Click the account to pick its reactions.</p>
        </div>
      )}

      {error && <p className="rounded-xl bg-bad/10 px-3.5 py-2.5 text-[13px] text-bad">{error}</p>}
    </Modal>
  )
}
