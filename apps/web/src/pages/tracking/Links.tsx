import { useMemo, useState } from 'react'
import { Copy, Plus } from 'lucide-react'
import { can, useMe } from '@/lib/auth'
import { run, runJob, sb, useEngine, useQ } from '@/lib/data'
import { toast } from '@/lib/toast'
import type { ChatMenu, LinkStats, MenuNode, TrackingLink } from '@/lib/types'
import { compact, copyText, cx, slugify } from '@/lib/util'
import { Button, Card, Dot, Empty, Field, Input, Page, Pill, Row, Rows, Segmented, Select, Sheet, Spinner, Textarea, Toggle } from '@/ui'
import { RowMenu, useBots } from '../crm/parts/shared'

export const linkUrl = (slug: string) => `${location.origin}/l/${slug}`

// Meta's standard events that fit "someone opened a chat". Custom names would need custom conversions in Meta.
const EVENTS = [
  { value: 'Contact', label: 'Contact' },
  { value: 'Lead', label: 'Lead' },
  { value: 'ViewContent', label: 'ViewContent' },
  { value: 'CompleteRegistration', label: 'CompleteRegistration' },
  { value: 'Subscribe', label: 'Subscribe' },
  { value: '', label: 'Don’t send' },
]

type Draft = Omit<TrackingLink, 'id' | 'created_at'> & { id?: string }
const blank: Draft = { slug: '', name: '', target: 'business', bot_id: null, message: '', screen_id: null, meta_event: 'Contact', enabled: true, pixel_id: null, test_code: null }
const tokenKey = (linkId: string) => `meta.capi_token:${linkId}`

function useSetting(key: string) {
  return useQ<{ value: unknown } | null>(['settings', key], () => sb.from('settings').select('value').eq('key', key).maybeSingle()).data?.value
}

export default function Links() {
  const me = useMe()
  const links = useQ<TrackingLink[]>(['links'], () => sb.from('links').select().order('created_at', { ascending: false }))
  const stats = useQ<LinkStats>(['link_clicks+conversations', 'stats', 30], () => sb.rpc('link_stats', { days: 30 }), { refetchInterval: 60_000, meta: { live: {} } })
  const business = useSetting('tracking.business_username')
  const [editing, setEditing] = useState<Draft | null>(null)

  const missingBusiness = !business && links.data?.some((l) => l.target === 'business')

  return (
    <Page title="Links" actions={<Button variant="primary" icon={Plus} onClick={() => setEditing(blank)}>New link</Button>}>
      {missingBusiness && (
        <div className="mb-4 rounded-2xl border border-line-strong px-4 py-3 text-[13.5px] text-muted">
          Business links need your Telegram Business username. {can.admin(me.role) ? 'Add it in Tracking → Setup.' : 'Ask an admin to add it in Setup.'}
        </div>
      )}
      {links.isLoading ? <Spinner /> : !links.data?.length ? (
        <Empty action={<Button icon={Plus} onClick={() => setEditing(blank)}>New link</Button>}>
          Make a link for a website button, an ad or your bio. It opens a Telegram chat and counts every click.
        </Empty>
      ) : (
        <Card>
          <div className="flex items-center gap-4 border-b border-line px-5 py-2.5 text-[12px] text-faint">
            <span className="min-w-0 flex-1">Last 30 days</span>
            <span className="w-16 text-right">Clicks</span>
            <span className="w-16 text-right">Chats</span>
            <span className="w-[76px]" />
          </div>
          <Rows>
            {links.data.map((l) => {
              const s = stats.data?.links?.[l.id]
              return (
                <Row key={l.id} onClick={() => setEditing(l)} className={cx(!l.enabled && 'opacity-50')}>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-medium">{l.name}</span>
                      <Pill>{l.target === 'bot' ? 'Bot' : 'Business'}</Pill>
                      {l.pixel_id && <Pill>Own pixel</Pill>}
                      {!l.enabled && <Pill>Off</Pill>}
                    </div>
                    <div className="mt-0.5 truncate text-[12.5px] text-muted">/l/{l.slug}</div>
                  </div>
                  <span className="w-16 text-right tabular-nums">{compact(s?.clicks ?? 0)}</span>
                  <span className="w-16 text-right tabular-nums">{compact(s?.chats ?? 0)}</span>
                  <span className="flex w-[76px] justify-end" onClick={(e) => e.stopPropagation()}>
                    <Button variant="ghost" size="sm" icon={Copy} aria-label="Copy link" onClick={() => copyText(linkUrl(l.slug)).then(() => toast('Link copied', 'ok'))} />
                    <RowMenu what={l.name} onDelete={() => run(sb.from('links').delete().eq('id', l.id))} />
                  </span>
                </Row>
              )
            })}
          </Rows>
        </Card>
      )}
      {editing && <LinkForm key={editing.id ?? 'new'} initial={editing} taken={(links.data ?? []).filter((l) => l.id !== editing.id).map((l) => l.slug)} onClose={() => setEditing(null)} />}
    </Page>
  )
}

/** Every screen of a chatbot menu, named by its path ("Main menu › Products › Pricing"). */
function screensOf(menu: ChatMenu | undefined): { id: string; label: string }[] {
  if (!menu) return []
  const out: { id: string; label: string }[] = []
  const walk = (node: MenuNode, trail: string[]) => {
    for (const child of node.children ?? []) {
      if (child.type === 'link') continue
      const path = [...trail, child.label || 'Untitled']
      out.push({ id: child.id, label: path.join(' › ') })
      walk(child, path)
    }
  }
  walk(menu.tree, [])
  return out
}

function LinkForm({ initial, taken, onClose }: { initial: Draft; taken: string[]; onClose: () => void }) {
  const [d, setD] = useState<Draft>(initial)
  const [slugTouched, setSlugTouched] = useState(Boolean(initial.id))
  const [busy, setBusy] = useState(false)
  const [ownPixel, setOwnPixel] = useState(Boolean(initial.pixel_id))
  const [token, setToken] = useState('')
  const [testing, setTesting] = useState(false)
  const admin = can.admin(useMe().role)
  const { online } = useEngine()
  const secrets = useQ<string[]>(['secrets', 'keys'], () => sb.rpc('secret_keys'), { enabled: admin })
  const hasToken = Boolean(initial.id && secrets.data?.includes(tokenKey(initial.id)))
  const bots = useBots().data ?? []
  const menus = useQ<ChatMenu[]>(['menus'], () => sb.from('menus').select()).data ?? []
  const set = (patch: Partial<Draft>) => setD((v) => ({ ...v, ...patch }))

  // The menu this link's chats will see: the bot's own menu, else the one shared by every bot.
  const menu = useMemo(() => {
    const botId = d.bot_id ?? bots[0]?.id
    return menus.find((m) => m.bot_id === botId) ?? menus.find((m) => m.bot_id === null) ?? menus[0]
  }, [menus, bots, d.bot_id])
  const screens = screensOf(menu)

  const slugError = d.slug.length > 0 && d.slug.length < 2 ? 'At least 2 characters' : taken.includes(d.slug) ? 'Another link already uses this' : ''
  const pixelId = (d.pixel_id ?? '').replace(/\D/g, '')
  const pixelReady = !ownPixel || (pixelId && (hasToken || token.trim()))
  const ready = d.name.trim() && d.slug.length >= 2 && !slugError && (d.target === 'bot' || d.message.trim()) && pixelReady

  async function save() {
    setBusy(true)
    const row = {
      ...d,
      name: d.name.trim(),
      message: d.target === 'business' ? d.message.trim() : '',
      bot_id: d.target === 'bot' ? d.bot_id : null,
      pixel_id: ownPixel ? pixelId : null,
      test_code: ownPixel ? (d.test_code ?? '').trim() || null : null,
    }
    delete row.id
    const saved = await run<TrackingLink>(initial.id ? sb.from('links').update(row).eq('id', initial.id).select().single() : sb.from('links').insert(row).select().single())
    // The token is stored apart from the link, where nobody can read it back. Switching back to the default pixel removes it.
    if (saved && admin && (token.trim() || (!ownPixel && hasToken))) {
      await run(sb.rpc('set_secret', { k: tokenKey(saved.id), v: ownPixel ? token.trim() : '' }))
    }
    setBusy(false)
    if (!saved) return
    if (!initial.id) await copyText(linkUrl(row.slug)).then(() => toast('Saved. Link copied', 'ok'), () => toast('Saved', 'ok'))
    onClose()
  }

  return (
    <Sheet
      title={initial.id ? 'Link' : 'New link'}
      onClose={onClose}
      footer={
        <div className="flex w-full items-center gap-3">
          <label className="flex items-center gap-2.5 text-[13.5px] text-muted"><Toggle on={d.enabled} onChange={(enabled) => set({ enabled })} />Active</label>
          <Button variant="primary" className="ml-auto" busy={busy} disabled={!ready} onClick={save}>Save</Button>
        </div>
      }
    >
      <div className="space-y-4">
        <Field label="Name">
          <Input
            autoFocus={!initial.id}
            placeholder="Website · Join button"
            value={d.name}
            onChange={(e) => set({ name: e.target.value, ...(slugTouched ? {} : { slug: slugify(e.target.value).slice(0, 40) }) })}
          />
        </Field>

        <Field label="Link">
          <div className="flex items-center gap-2">
            <span className="shrink-0 text-[13.5px] text-muted">{location.host}/l/</span>
            <Input
              value={d.slug}
              placeholder="join"
              onChange={(e) => { setSlugTouched(true); set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '').slice(0, 40) }) }}
            />
            <Button icon={Copy} aria-label="Copy link" disabled={!d.slug} onClick={() => copyText(linkUrl(d.slug)).then(() => toast('Link copied', 'ok'))} />
          </div>
          {slugError && <div className="mt-1.5 text-[12.5px] text-bad">{slugError}</div>}
        </Field>

        <Field label="Opens">
          <Segmented value={d.target} onChange={(target) => set({ target })} options={[{ value: 'business', label: 'Business account' }, { value: 'bot', label: 'Bot' }]} />
          <p className="mt-2 text-[12.5px] text-muted">
            {d.target === 'business'
              ? 'A chat with your Business account, with your message already typed. They only tap Send. No Start button.'
              : 'A chat with your bot. Telegram shows a Start button first; after that the bot opens the screen you choose.'}
          </p>
        </Field>

        {d.target === 'business' && (
          <Field label="Message waiting in their box">
            <Textarea placeholder="Hi, I want to join" value={d.message} maxLength={500} onChange={(e) => set({ message: e.target.value })} className="min-h-24" />
            <p className="mt-1.5 text-[12.5px] text-muted">Keep it unique per link: that is how the chat is matched back to this link.</p>
          </Field>
        )}

        {d.target === 'bot' && bots.length > 1 && (
          <Field label="Bot">
            <Select value={d.bot_id ?? ''} onChange={(e) => set({ bot_id: e.target.value || null, screen_id: null })}>
              <option value="">{bots[0].name}</option>
              {bots.slice(1).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </Select>
          </Field>
        )}

        <Field label="First screen">
          <Select value={d.screen_id ?? ''} onChange={(e) => set({ screen_id: e.target.value || null })}>
            <option value="">Main menu</option>
            {screens.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            {d.screen_id && !screens.some((s) => s.id === d.screen_id) && <option value={d.screen_id}>A screen that was deleted (opens Main menu)</option>}
          </Select>
          {!menu?.enabled && <p className="mt-1.5 text-[12.5px] text-muted">Your chatbot is off, so the chat simply starts with the team.</p>}
        </Field>

        <div className="space-y-4 border-t border-line pt-4">
          <Field label="Meta event on click">
            <Select value={d.meta_event} onChange={(e) => set({ meta_event: e.target.value })}>
              {EVENTS.map((ev) => <option key={ev.value} value={ev.value}>{ev.label}</option>)}
            </Select>
          </Field>

          {d.meta_event && (
            <Field label="Meta pixel">
              <Segmented
                value={ownPixel ? 'own' : 'default'}
                onChange={(v) => admin && setOwnPixel(v === 'own')}
                options={[{ value: 'default', label: 'Default pixel' }, { value: 'own', label: 'Own pixel' }]}
              />
              <p className="mt-2 text-[12.5px] text-muted">
                {ownPixel ? 'Clicks from this link go only to the pixel below.' : 'Uses the pixel from Tracking → Setup.'}
                {!admin && ' Only admins can change this.'}
              </p>
            </Field>
          )}

          {d.meta_event && ownPixel && admin && (
            <>
              <Field label="Pixel ID">
                <Input value={d.pixel_id ?? ''} placeholder="123456789012345" inputMode="numeric" onChange={(e) => set({ pixel_id: e.target.value.replace(/\D/g, '') })} />
              </Field>
              <Field label="Conversions API token">
                <Input type="password" autoComplete="off" placeholder={hasToken ? '••••••••••••••••' : 'From Events Manager → Settings'} value={token} onChange={(e) => setToken(e.target.value)} />
                <p className="mt-1.5 flex items-center gap-2 text-[12.5px] text-muted">
                  <Dot tone={hasToken ? 'green' : 'gray'} />{hasToken ? 'Saved. Type a new one to replace it.' : 'Saved with the link. It can never be read back.'}
                </p>
              </Field>
              <Field label="Test event code">
                <Input value={d.test_code ?? ''} placeholder="Optional, e.g. TEST12345" onChange={(e) => set({ test_code: e.target.value })} />
              </Field>
              {initial.id && (
                <Button
                  busy={testing}
                  disabled={!online || !hasToken || !initial.pixel_id}
                  onClick={async () => {
                    setTesting(true)
                    try {
                      const r = await runJob<{ test_code: boolean }>('meta.test', { link_id: initial.id }, 40_000)
                      toast(r.test_code ? 'Sent. Check Events Manager → Test events' : 'Meta accepted the test event', 'ok')
                    } catch (e) {
                      toast((e as Error).message)
                    }
                    setTesting(false)
                  }}
                >
                  Send test event
                </Button>
              )}
            </>
          )}
          {d.meta_event && ownPixel && !admin && <p className="text-[12.5px] text-muted">Pixel {initial.pixel_id}</p>}
        </div>
      </div>
    </Sheet>
  )
}
