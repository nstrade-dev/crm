import { useState } from 'react'
import { Segmented } from '@/ui'
import { Chatbot } from './parts/Chatbot'
import { Flows } from './parts/Flows'
import { Followups } from './parts/Followups'
import { Templates } from './parts/Templates'

type Tab = 'chatbot' | 'flows' | 'templates' | 'followups'
const TABS: { value: Tab; label: string }[] = [
  { value: 'chatbot', label: 'Chatbot' },
  { value: 'flows', label: 'Flows' },
  { value: 'templates', label: 'Templates' },
  { value: 'followups', label: 'Follow-ups' },
]

export default function Automation() {
  const [tab, setTab] = useState<Tab>('chatbot')
  const tabs = <Segmented value={tab} onChange={setTab} options={TABS} />
  if (tab === 'templates') return <Templates tabs={tabs} />
  if (tab === 'followups') return <Followups tabs={tabs} />
  if (tab === 'flows') return <Flows tabs={tabs} />
  return <Chatbot tabs={tabs} />
}
