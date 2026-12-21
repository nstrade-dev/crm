import { useState } from 'react'
import { UserPlus } from 'lucide-react'
import { Button, Page, Segmented } from '@/ui'
import { TagsEditor } from './crm/parts/tags'
import { Ai } from './settings/Ai'
import { Instructions } from './settings/Instructions'
import { Team } from './settings/Team'

type Tab = 'ai' | 'team' | 'tags' | 'instructions'

export default function Settings() {
  const [tab, setTab] = useState<Tab>('ai')
  const [inviting, setInviting] = useState(false)

  return (
    <Page
      title="Settings"
      tabs={<Segmented value={tab} onChange={setTab} options={[{ value: 'ai', label: 'AI' }, { value: 'team', label: 'Team' }, { value: 'tags', label: 'Tags' }, { value: 'instructions', label: 'Instructions' }]} />}
      actions={tab === 'team' && <Button variant="primary" icon={UserPlus} onClick={() => setInviting(true)}>Invite</Button>}
    >
      {tab === 'ai' && <Ai />}
      {tab === 'team' && <Team inviting={inviting} onInviteClose={() => setInviting(false)} />}
      {tab === 'tags' && <div className="max-w-[560px]"><TagsEditor /></div>}
      {tab === 'instructions' && <Instructions />}
    </Page>
  )
}
