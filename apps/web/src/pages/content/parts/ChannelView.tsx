import { useState } from 'react'
import { Lightbulb, Plus } from 'lucide-react'
import { queueJob, sb, unwrap, useQ } from '@/lib/data'
import { toast } from '@/lib/toast'
import type { Channel, Content, ContentStatus, Format, Project } from '@/lib/types'
import { Button, Empty, Input, Modal, Segmented, Spinner, Textarea } from '@/ui'
import { ContentSheet } from './ContentSheet'
import { Labeled, refresh } from './kit'
import { FORMAT_LABEL, PLATFORMS } from './platforms'
import { GridView, TallView, TimelineView } from './Tiles'

type Filter = 'all' | 'idea' | 'ready' | 'scheduled' | 'published'

const FILTERS: { value: Filter; label: string; match: ContentStatus[] }[] = [
  { value: 'all', label: 'All', match: ['idea', 'generating', 'failed', 'ready', 'scheduled', 'published'] },
  { value: 'idea', label: 'Ideas', match: ['idea', 'generating', 'failed'] },
  { value: 'ready', label: 'Ready', match: ['ready'] },
  { value: 'scheduled', label: 'Scheduled', match: ['scheduled'] },
  { value: 'published', label: 'Published', match: ['published'] },
]

const VIEWS = { grid: GridView, tall: TallView, timeline: TimelineView }

export function ChannelView({ project, channel }: { project: Project; channel: Channel }) {
  const [filter, setFilter] = useState<Filter>('all')
  const [openId, setOpenId] = useState<string | null>(null)
  const [modal, setModal] = useState<'new' | 'ideas' | null>(null)

  const content = useQ<Content[]>(['content', channel.id], () =>
    sb.from('content').select().eq('channel_id', channel.id).order('created_at', { ascending: false }).limit(300),
  )
  const all = content.data ?? []
  const items = all.filter((c) => FILTERS.find((f) => f.value === filter)!.match.includes(c.status))
  const open = all.find((c) => c.id === openId)
  const View = VIEWS[PLATFORMS[channel.platform].layout]

  return (
    <>
      <div className="mb-6 flex items-center gap-2">
        <Segmented value={filter} onChange={setFilter} options={FILTERS} />
        <div className="ml-auto flex gap-2">
          <Button icon={Lightbulb} onClick={() => setModal('ideas')}>Ideas</Button>
          <Button variant="primary" icon={Plus} onClick={() => setModal('new')}>New</Button>
        </div>
      </div>

      {content.isLoading ? <Spinner /> : items.length ? (
        <View items={items} project={project} channel={channel} onOpen={setOpenId} />
      ) : (
        <Empty action={filter === 'all' && <Button icon={Lightbulb} onClick={() => setModal('ideas')}>Get ideas</Button>}>Nothing here yet</Empty>
      )}

      {open && <ContentSheet item={open} project={project} channel={channel} onClose={() => setOpenId(null)} />}
      {modal === 'new' && <NewContent project={project} channel={channel} onClose={() => setModal(null)} />}
      {modal === 'ideas' && <NewIdeas project={project} channel={channel} onClose={() => setModal(null)} />}
    </>
  )
}

function FormatPicker<T extends string>({ formats, value, onChange }: { formats: T[]; value: T; onChange: (f: T) => void }) {
  if (formats.length < 2) return null
  return (
    <Labeled label="Format">
      <Segmented value={value} onChange={onChange} options={formats.map((f) => ({ value: f, label: f === 'any' ? 'Any' : FORMAT_LABEL[f as Format] }))} />
    </Labeled>
  )
}

function NewContent({ project, channel, onClose }: { project: Project; channel: Channel; onClose: () => void }) {
  const formats = PLATFORMS[channel.platform].formats
  const [brief, setBrief] = useState('')
  const [format, setFormat] = useState(formats[0])
  const [busy, setBusy] = useState<'idea' | 'create' | null>(null)

  async function save(create: boolean) {
    setBusy(create ? 'create' : 'idea')
    try {
      const row = await unwrap<Content>(
        sb.from('content').insert({ project_id: project.id, channel_id: channel.id, platform: channel.platform, format, brief: brief.trim(), status: create ? 'generating' : 'idea' }).select().single(),
      )
      if (create) await queueJob('content.generate', { content_id: row.id })
      refresh('content')
      onClose()
    } catch (e) {
      toast((e as Error).message)
      setBusy(null)
    }
  }

  return (
    <Modal title="New" onClose={onClose} footer={
      <>
        <Button busy={busy === 'idea'} disabled={!brief.trim() || busy !== null} onClick={() => save(false)}>Save idea</Button>
        <Button variant="primary" busy={busy === 'create'} disabled={!brief.trim() || busy !== null} onClick={() => save(true)}>Create now</Button>
      </>
    }>
      <Textarea autoFocus placeholder="What should it be about?" value={brief} onChange={(e) => setBrief(e.target.value)} className="min-h-32" />
      <FormatPicker formats={formats} value={format} onChange={setFormat} />
    </Modal>
  )
}

function NewIdeas({ project, channel, onClose }: { project: Project; channel: Channel; onClose: () => void }) {
  const formats: (Format | 'any')[] = ['any', ...PLATFORMS[channel.platform].formats]
  const [count, setCount] = useState<'3' | '5' | '10'>('5')
  const [format, setFormat] = useState<Format | 'any'>(formats.length > 2 ? 'any' : formats[1])
  const [hint, setHint] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit() {
    setBusy(true)
    await queueJob('content.ideas', {
      project_id: project.id,
      channel_id: channel.id,
      count: Number(count),
      ...(format !== 'any' && { format }),
      ...(hint.trim() && { hint: hint.trim() }),
    })
    toast('Ideas on the way', 'ok')
    onClose()
  }

  return (
    <Modal title="Ideas" onClose={onClose} footer={<Button variant="primary" busy={busy} onClick={submit}>Generate</Button>}>
      <Labeled label="How many">
        <Segmented value={count} onChange={setCount} options={[{ value: '3', label: '3' }, { value: '5', label: '5' }, { value: '10', label: '10' }]} />
      </Labeled>
      {formats.length > 2 && <FormatPicker formats={formats} value={format} onChange={setFormat} />}
      <Input placeholder="Direction (optional)" value={hint} onChange={(e) => setHint(e.target.value)} />
    </Modal>
  )
}
