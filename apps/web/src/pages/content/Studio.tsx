import { useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { Archive, ArrowLeft, Ellipsis } from 'lucide-react'
import { sb, useQ } from '@/lib/data'
import type { Channel, Project } from '@/lib/types'
import { Button, Confirm, Empty, Menu, MenuItem, Page, Segmented, Spinner } from '@/ui'
import { Brand } from './parts/Brand'
import { ChannelView } from './parts/ChannelView'
import { Insights } from './parts/Insights'
import { write } from './parts/kit'
import { PLATFORMS, PlatformMark } from './parts/platforms'

export default function Studio() {
  const { slug } = useParams()
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const [archiving, setArchiving] = useState(false)

  const projectQ = useQ<Project | null>(['projects', slug], () => sb.from('projects').select().eq('slug', slug!).maybeSingle())
  const project = projectQ.data
  const channelsQ = useQ<Channel[]>(['channels', project?.id], () => sb.from('channels').select().eq('project_id', project!.id).order('created_at'), { enabled: Boolean(project) })
  const channels = channelsQ.data ?? []

  const back = <Button variant="ghost" size="sm" icon={ArrowLeft} aria-label="Back" onClick={() => navigate('/content')} className="-ml-2" />

  if (projectQ.isLoading || (project && channelsQ.isLoading)) return <Spinner />
  if (!project) return <Page title={back}><Empty>Brand not found</Empty></Page>

  const wanted = params.get('tab')
  const valid = wanted === 'insights' || wanted === 'brand' || channels.some((c) => c.id === wanted)
  const tab = valid && wanted ? wanted : channels[0]?.id ?? 'none'
  const setTab = (t: string) => setParams({ tab: t }, { replace: true })
  const channel = channels.find((c) => c.id === tab)

  return (
    <Page
      title={<span className="flex items-center gap-1.5">{back}{project.name}</span>}
      tabs={
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            ...channels.map((c) => ({ value: c.id, label: <span className="flex items-center gap-1.5"><PlatformMark platform={c.platform} size={14} />{c.handle ? `@${c.handle}` : PLATFORMS[c.platform].label}</span> })),
            { value: 'insights', label: 'Insights' },
            { value: 'brand', label: 'Brand' },
          ]}
        />
      }
      actions={
        <Menu trigger={<Button variant="ghost" icon={Ellipsis} aria-label="More" />}>
          {(close) => <MenuItem icon={Archive} onClick={() => { close(); setArchiving(true) }}>Archive brand</MenuItem>}
        </Menu>
      }
    >
      {channel ? <ChannelView key={channel.id} project={project} channel={channel} />
        : tab === 'insights' ? <Insights project={project} />
        : tab === 'brand' ? <Brand project={project} channels={channels} />
        : <Empty action={<Button onClick={() => setTab('brand')}>Add channel</Button>}>No channels yet</Empty>}

      {archiving && (
        <Confirm
          title={`Archive ${project.name}?`}
          action="Archive"
          onClose={() => setArchiving(false)}
          onConfirm={async () => {
            await write(sb.from('projects').update({ archived: true }).eq('id', project.id), 'projects')
            navigate('/content')
          }}
        />
      )}
    </Page>
  )
}
