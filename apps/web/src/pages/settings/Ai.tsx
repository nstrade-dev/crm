import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { runJob, sb, useEngine, useQ } from '@/lib/data'
import type { AiRoute, Backend } from '@/lib/types'
import { cx } from '@/lib/util'
import { Button, Card, Dot, Input, Row, Rows, Select, Spinner } from '@/ui'
import { AutoInput, Heading, write } from '../content/parts/kit'

const BACKENDS: Record<Backend, string> = { claude_code: 'Claude Code', opencode: 'OpenCode', antigravity: 'Antigravity', openrouter: 'OpenRouter' }
const BACKEND_KEYS = Object.keys(BACKENDS) as Backend[]
const OPENROUTER_KEY = 'openrouter_api_key'

async function fetchOpenRouterModels(): Promise<string[]> {
  const res = await fetch('https://openrouter.ai/api/v1/models')
  if (!res.ok) throw new Error('Could not load the OpenRouter model list')
  const json = (await res.json()) as { data: { id: string }[] }
  return json.data.map((m) => m.id).sort()
}

export function Ai() {
  const { engine, online } = useEngine()
  const routes = useQ<AiRoute[]>(['ai_routes'], () => sb.from('ai_routes').select().order('position'))
  const secrets = useQ<string[]>(['secrets', 'keys'], () => sb.rpc('secret_keys'))
  const openrouter = useQuery({ queryKey: ['openrouter-models'], queryFn: fetchOpenRouterModels, staleTime: Infinity })

  const keySet = Boolean(secrets.data?.includes(OPENROUTER_KEY))
  const models = (b: Backend) => (b === 'openrouter' ? openrouter.data ?? [] : engine?.backends[b]?.models ?? [])
  // Only claim something is missing when the engine has actually told us so.
  const missing = (b: Backend) => (b === 'openrouter' ? !keySet && engine?.backends.openrouter?.installed === false : engine?.backends[b]?.installed === false)
  const backendLabel = (b: Backend) => BACKENDS[b] + (missing(b) ? (b === 'openrouter' ? ' — no key' : ' — not installed') : '')
  // When a feature moves to another backend, start from a model already in use there.
  const defaultModel = (b: Backend) => routes.data?.find((r) => r.backend === b && r.model)?.model ?? (b === 'openrouter' ? '' : models(b)[0] ?? '')
  const installed = BACKEND_KEYS.filter((b) => engine?.backends[b]?.installed)
  const areas = [...new Set(routes.data?.map((r) => r.area))]

  if (routes.isLoading) return <Spinner />

  return (
    <div className="max-w-[920px] space-y-8">
      <div className="flex items-center gap-2.5 text-[13px]">
        <Dot tone={online ? 'green' : 'red'} />
        <span>{online ? engine?.host || 'Engine online' : 'Engine offline'}</span>
        {online && <span className="text-muted">{installed.map((b) => BACKENDS[b]).join(' · ')}</span>}
      </div>

      {areas.map((area) => (
        <section key={area}>
          <Heading>{area}</Heading>
          <Card>
            <Rows>
              {routes.data!.filter((r) => r.area === area).map((route) => (
                <RouteRow key={route.service} route={route} backendLabel={backendLabel} defaultModel={defaultModel} />
              ))}
            </Rows>
          </Card>
        </section>
      ))}

      <section>
        <Heading>Keys</Heading>
        <Card><KeyRow set={keySet} /></Card>
      </section>

      {BACKEND_KEYS.map((b) => (
        <datalist key={b} id={`models-${b}`}>
          {models(b).map((m) => <option key={m} value={m} />)}
        </datalist>
      ))}
    </div>
  )
}

function RouteRow({ route, backendLabel, defaultModel }: { route: AiRoute; backendLabel: (b: Backend) => string; defaultModel: (b: Backend) => string }) {
  const [test, setTest] = useState<{ state: 'busy' | 'ok' | 'bad'; text?: string } | null>(null)
  const save = (patch: Partial<AiRoute>) => write(sb.from('ai_routes').update({ ...patch, updated_at: new Date().toISOString() }).eq('service', route.service), 'ai_routes')

  async function runTest() {
    setTest({ state: 'busy' })
    try {
      const result = await runJob<{ text: string; ms: number }>('ai.test', { service: route.service }, 180_000)
      setTest({ state: 'ok', text: `${(result.ms / 1000).toFixed(1)}s` })
    } catch (e) {
      setTest({ state: 'bad', text: (e as Error).message })
    }
  }

  return (
    <Row className="max-lg:flex-wrap max-lg:gap-2 max-lg:py-3.5">
      <span className="w-40 shrink-0 font-medium max-lg:w-full">{route.label}</span>
      <Select aria-label="Backend" value={route.backend} onChange={(e) => save({ backend: e.target.value as Backend, model: defaultModel(e.target.value as Backend) })} className="max-lg:!w-full lg:!h-9 lg:!w-52 lg:shrink-0">
        {BACKEND_KEYS.map((b) => <option key={b} value={b}>{backendLabel(b)}</option>)}
      </Select>
      <AutoInput aria-label="Model" placeholder="Model" list={`models-${route.backend}`} value={route.model} onSave={(model) => save({ model: model.trim() })} className="min-w-0 flex-1 lg:!h-9" />
      <Button size="sm" busy={test?.state === 'busy'} onClick={runTest}>Test</Button>
      <span title={test?.text} className={cx('w-24 shrink-0 truncate text-[12.5px] tabular-nums max-lg:w-full max-lg:whitespace-normal max-lg:empty:hidden', test?.state === 'bad' ? 'text-bad' : 'text-ok')}>{test?.text}</span>
    </Row>
  )
}

function KeyRow({ set }: { set: boolean }) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    await write(sb.rpc('set_secret', { k: OPENROUTER_KEY, v: value.trim() }), 'secrets')
    setValue('')
    setBusy(false)
  }

  return (
    <Row>
      <span className="flex w-40 shrink-0 items-center gap-2.5 font-medium max-lg:w-auto">OpenRouter<Dot tone={set ? 'green' : 'gray'} /></span>
      <Input type="password" autoComplete="off" aria-label="OpenRouter API key" placeholder={set ? '••••••••••••••••' : 'API key'} value={value} onChange={(e) => setValue(e.target.value)} className="!h-9 min-w-0 flex-1" />
      <Button size="sm" busy={busy} disabled={!value.trim()} onClick={save}>Save</Button>
    </Row>
  )
}
