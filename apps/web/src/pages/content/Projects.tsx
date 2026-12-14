import { useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus } from 'lucide-react'
import { sb, unwrap, useQ } from '@/lib/data'
import { toast } from '@/lib/toast'
import type { Channel, ContentStatus, Project } from '@/lib/types'
import { slugify } from '@/lib/util'
import { Button, Card, Empty, Field, Input, Modal, Page, Spinner } from '@/ui'
import { refresh } from './parts/kit'
import { PlatformMark } from './parts/platforms'

type BrandRow = Project & { channels: Pick<Channel, 'id' | 'platform'>[] }

export default function Projects() {
  const navigate = useNavigate()
  const [creating, setCreating] = useState(false)

  const brands = useQ<BrandRow[]>(['projects+channels', 'list'], () => sb.from('projects').select('*, channels(id, platform)').eq('archived', false).order('created_at'))
  const pipeline = useQ<{ project_id: string; status: ContentStatus }[]>(['content', 'pipeline'], () => sb.from('content').select('project_id, status').in('status', ['ready', 'scheduled']))
  const count = (id: string, status: ContentStatus) => pipeline.data?.filter((c) => c.project_id === id && c.status === status).length ?? 0

  return (
    <Page
      title="Brands"
      actions={<Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>New brand</Button>}
    >
      {brands.isLoading ? <Spinner /> : !brands.data?.length ? (
        <Empty action={<Button icon={Plus} onClick={() => setCreating(true)}>New brand</Button>}>No brands yet</Empty>
      ) : (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(270px,1fr))] gap-4">
          {brands.data.map((b) => {
            const ready = count(b.id, 'ready')
            const scheduled = count(b.id, 'scheduled')
            return (
              <Card key={b.id} onClick={() => navigate(`/content/${b.slug}`)} className="flex h-[168px] flex-col p-6">
                <div className="truncate text-[17px] font-medium tracking-[-0.02em]">{b.name}</div>
                <div className="mt-1 line-clamp-2 text-muted">{b.niche}</div>
                <div className="mt-auto flex items-center gap-2.5 text-muted">
                  {b.channels.map((c) => <PlatformMark key={c.id} platform={c.platform} />)}
                  <span className="ml-auto text-[12.5px] tabular-nums">
                    {[ready && `${ready} ready`, scheduled && `${scheduled} scheduled`].filter(Boolean).join(' · ')}
                  </span>
                </div>
              </Card>
            )
          })}
        </div>
      )}
      {creating && <NewBrand onClose={() => setCreating(false)} />}
    </Page>
  )
}

function NewBrand({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const [name, setName] = useState('')
  const [niche, setNiche] = useState('')
  const [tone, setTone] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(e: FormEvent) {
    e.preventDefault()
    setBusy(true)
    try {
      // The slug is also the brand's folder on the engine, so it must be unique.
      const base = slugify(name) || 'brand'
      const taken = (await unwrap<{ slug: string }[]>(sb.from('projects').select('slug').like('slug', `${base}%`))).map((p) => p.slug)
      taken.push('insights') // the address /content/insights is already a page
      let slug = base
      for (let n = 2; taken.includes(slug); n++) slug = `${base}-${n}`
      await unwrap(sb.from('projects').insert({ slug, name: name.trim(), niche: niche.trim(), tone: tone.trim() }))
      refresh('projects')
      navigate(`/content/${slug}?tab=brand`)
    } catch (err) {
      toast((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <Modal title="New brand" onClose={onClose} footer={<Button variant="primary" form="new-brand" busy={busy} disabled={!name.trim()}>Create</Button>}>
      <form id="new-brand" onSubmit={submit} className="space-y-4">
        <Field label="Name"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Niche"><Input value={niche} onChange={(e) => setNiche(e.target.value)} /></Field>
        <Field label="Tone"><Input value={tone} onChange={(e) => setTone(e.target.value)} /></Field>
      </form>
    </Modal>
  )
}
