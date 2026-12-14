import { useState, type FormEvent } from 'react'
import { useMe } from '@/lib/auth'
import { sb } from '@/lib/data'
import { toast } from '@/lib/toast'
import { Button, Card, Field, Input, Page } from '@/ui'
import { write } from './content/parts/kit'

/** Each teammate's own settings: how they appear to others, and their password. */
export default function Account() {
  return (
    <Page title="Account">
      <div className="max-w-[460px] space-y-4">
        <Profile />
        <Password />
      </div>
    </Page>
  )
}

function Profile() {
  const me = useMe()
  const [name, setName] = useState(me.name)
  const [busy, setBusy] = useState(false)
  const changed = name.trim() !== me.name && name.trim().length > 0

  async function save(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    if (await write(sb.from('profiles').update({ name: name.trim() }).eq('id', me.id).select().single(), 'profiles')) toast('Saved', 'ok')
    setBusy(false)
  }

  return (
    <Card className="p-5">
      <form onSubmit={save} className="space-y-3">
        <Field label="Name"><Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Email"><Input value={me.email} readOnly disabled className="opacity-60" /></Field>
        <div className="flex justify-end pt-1"><Button variant="primary" busy={busy} disabled={!changed}>Save</Button></div>
      </form>
    </Card>
  )
}

function Password() {
  const me = useMe()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const ready = current && next.length >= 8 && repeat

  async function change(e: FormEvent) {
    e.preventDefault()
    if (next !== repeat) return setError('The two new passwords do not match')
    if (next === current) return setError('Choose a password different from the current one')
    setBusy(true)
    setError('')
    // Asking for the current password means a session left open on a shared computer cannot be used to lock the owner out.
    const check = await sb.auth.signInWithPassword({ email: me.email, password: current })
    const result = check.error ? null : await sb.auth.updateUser({ password: next })
    setBusy(false)
    if (check.error) return setError('The current password is not right')
    if (result?.error) return setError(result.error.message)
    setCurrent('')
    setNext('')
    setRepeat('')
    toast('Password changed', 'ok')
  }

  return (
    <Card className="p-5">
      <form onSubmit={change} className="space-y-3">
        <Field label="Current password"><Input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} /></Field>
        <Field label="New password"><Input type="password" autoComplete="new-password" minLength={8} placeholder="At least 8 characters" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
        <Field label="Repeat new password"><Input type="password" autoComplete="new-password" value={repeat} onChange={(e) => setRepeat(e.target.value)} /></Field>
        {error && <div className="text-[13px] text-bad">{error}</div>}
        <div className="flex justify-end pt-1"><Button variant="primary" busy={busy} disabled={!ready}>Change password</Button></div>
      </form>
    </Card>
  )
}
