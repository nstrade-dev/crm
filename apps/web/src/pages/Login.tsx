import { useState, type FormEvent, type ReactNode } from 'react'
import { BRAND } from '@/lib/brand'
import { sb } from '@/lib/data'
import { Button, Input } from '@/ui'

function Stage({ children }: { children: ReactNode }) {
  return (
    <div className="backdrop-grid flex h-full items-center justify-center p-6">
      <div className="w-full max-w-[380px] rounded-[28px] border border-line-strong bg-frame/90 p-8 shadow-2xl">
        <div className="mb-7 flex size-[46px] items-center justify-center rounded-[14px] border border-line-strong bg-ink/[0.06] font-serif text-[25px] leading-none italic">{BRAND.mark}</div>
        {children}
      </div>
    </div>
  )
}

export function Notice({ children }: { children: ReactNode }) {
  return <Stage><div className="leading-relaxed text-muted [&_code]:text-fg">{children}</div></Stage>
}

export function Login() {
  const [mode, setMode] = useState<'in' | 'up'>('in')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    setError('')
    const { error } = mode === 'in'
      ? await sb.auth.signInWithPassword({ email, password })
      : await sb.auth.signUp({ email, password, options: { data: { name } } })
    if (error) setError(error.message)
    setBusy(false)
  }

  return (
    <Stage>
      <form onSubmit={submit} className="space-y-3">
        <h1 className="mb-5 text-[21px] font-medium tracking-[-0.03em]">{mode === 'in' ? 'Sign in' : 'Create account'}</h1>
        {mode === 'up' && <Input placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required />}
        <Input type="email" placeholder="Email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} required />
        <Input type="password" placeholder="Password" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} required />
        {error && <div className="text-[13px] text-bad">{error}</div>}
        <Button variant="primary" busy={busy} className="!mt-5 w-full">{mode === 'in' ? 'Sign in' : 'Create account'}</Button>
        <button type="button" onClick={() => setMode(mode === 'in' ? 'up' : 'in')} className="block w-full pt-2 text-center text-[13px] text-muted hover:text-fg">
          {mode === 'in' ? 'Create account' : 'Sign in instead'}
        </button>
      </form>
    </Stage>
  )
}
