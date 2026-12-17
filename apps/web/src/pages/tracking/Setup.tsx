import { useEffect, useState } from 'react'
import { runJob, sb, useEngine, useQ } from '@/lib/data'
import { toast } from '@/lib/toast'
import type { LinkStats } from '@/lib/types'
import { Button, Card, Dot, Field, Input, Page } from '@/ui'
import { write } from '../content/parts/kit'

const CAPI_TOKEN = 'meta.capi_token'

function useSetting(key: string): [string, (v: string) => Promise<void>] {
  const row = useQ<{ value: unknown } | null>(['settings', key], () => sb.from('settings').select('value').eq('key', key).maybeSingle())
  const value = typeof row.data?.value === 'string' ? row.data.value : ''
  const save = async (v: string) => {
    await write(sb.from('settings').upsert({ key, value: v, updated_at: new Date().toISOString() }).select('key'), 'settings')
  }
  return [value, save]
}

/** One text setting with its own Save button. */
function SettingField({ label, k, placeholder, clean = (v) => v.trim(), hint }: { label: string; k: string; placeholder: string; clean?: (v: string) => string; hint?: string }) {
  const [saved, save] = useSetting(k)
  const [value, setValue] = useState(saved)
  const [busy, setBusy] = useState(false)
  useEffect(() => setValue(saved), [saved])
  const changed = clean(value) !== saved

  return (
    <Field label={label}>
      <div className="flex gap-2">
        <Input value={value} placeholder={placeholder} onChange={(e) => setValue(e.target.value)} />
        <Button busy={busy} disabled={!changed} onClick={async () => { setBusy(true); await save(clean(value)); setBusy(false); toast('Saved', 'ok') }}>Save</Button>
      </div>
      {hint && <p className="mt-1.5 text-[12.5px] text-muted">{hint}</p>}
    </Field>
  )
}

export default function Setup() {
  const secrets = useQ<string[]>(['secrets', 'keys'], () => sb.rpc('secret_keys'))
  const stats = useQ<LinkStats>(['link_clicks+conversations', 'stats', 30], () => sb.rpc('link_stats', { days: 30 }), { refetchInterval: 60_000, meta: { live: {} } })
  const { online } = useEngine()
  const hasToken = Boolean(secrets.data?.includes(CAPI_TOKEN))
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState<'' | 'token' | 'test'>('')

  async function saveToken(v: string) {
    setBusy('token')
    if (await write(sb.rpc('set_secret', { k: CAPI_TOKEN, v }), 'secrets')) toast(v ? 'Token saved' : 'Token removed', 'ok')
    setToken('')
    setBusy('')
  }

  async function test() {
    setBusy('test')
    try {
      const r = await runJob<{ test_code: boolean }>('meta.test', {}, 40_000)
      toast(r.test_code ? 'Sent. Check Events Manager → Test events' : 'Meta accepted the test event', 'ok')
    } catch (e) {
      toast((e as Error).message)
    }
    setBusy('')
  }

  return (
    <Page title="Setup">
      <div className="max-w-[560px] space-y-4">
        <Card className="space-y-4 p-5">
          <h2 className="font-medium">Telegram Business account</h2>
          <SettingField
            label="Username"
            k="tracking.business_username"
            placeholder="yourshop"
            clean={(v) => v.trim().replace(/^(https?:\/\/)?(t\.me\/)?@?/i, '').replace(/\/.*$/, '')}
            hint="Business links open a chat with this account. It needs Telegram Premium with your bot connected under Telegram Business → Chatbots."
          />
        </Card>

        <Card className="space-y-4 p-5">
          <div>
            <h2 className="font-medium">Default Meta pixel</h2>
            <p className="mt-1 text-[12.5px] text-muted">Every link reports here, unless you give a link its own pixel.</p>
          </div>
          <SettingField label="Pixel ID" k="tracking.pixel_id" placeholder="123456789012345" clean={(v) => v.replace(/\D/g, '')} />

          <Field label="Conversions API token">
            <div className="flex gap-2">
              <Input type="password" autoComplete="off" placeholder={hasToken ? '••••••••••••••••' : 'From Events Manager → Settings'} value={token} onChange={(e) => setToken(e.target.value)} />
              <Button busy={busy === 'token'} disabled={!token.trim()} onClick={() => saveToken(token.trim())}>Save</Button>
            </div>
            <p className="mt-1.5 flex items-center gap-2 text-[12.5px] text-muted">
              <Dot tone={hasToken ? 'green' : 'gray'} />
              {hasToken ? 'Saved. It can be replaced, never read back.' : 'Not set'}
              {hasToken && <button className="ml-auto underline hover:text-fg" onClick={() => saveToken('')}>Remove</button>}
            </p>
          </Field>

          <SettingField label="Test event code" k="tracking.test_code" placeholder="TEST12345" hint="Optional. While set, Meta shows events under Test events instead of counting them. Clear it when you go live." />

          <div className="flex items-center gap-3 border-t border-line pt-4">
            <Button busy={busy === 'test'} disabled={!online || !hasToken} onClick={test}>Send test event</Button>
            {!online && <span className="text-[12.5px] text-muted">The engine is offline</span>}
          </div>
          {stats.data?.meta_error && (
            <p className="text-[12.5px] text-bad">Last error from Meta: {stats.data.meta_error}</p>
          )}
        </Card>
      </div>
    </Page>
  )
}
