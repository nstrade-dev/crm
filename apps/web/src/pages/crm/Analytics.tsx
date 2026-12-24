import { useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { keepPreviousData } from '@tanstack/react-query'
import { sb, useQ } from '@/lib/data'
import type { CrmStats } from '@/lib/types'
import { compact, cx, duration } from '@/lib/util'
import { Avatar, Card, Page, Segmented, Spinner, Stat } from '@/ui'
import DailyReport, { DayPicker, useReportDay } from './DailyReport'
import { MessagesChart } from './parts/MessagesChart'

type Range = '7' | '14' | '30'
const RANGES: { value: Range; label: string }[] = [
  { value: '7', label: '7 days' },
  { value: '14', label: '14 days' },
  { value: '30', label: '30 days' },
]

type Tab = 'overview' | 'daily'
const TABS: { value: Tab; label: string }[] = [
  { value: 'overview', label: 'Overview' },
  { value: 'daily', label: 'Daily report' },
]

export default function Analytics() {
  const [params, setParams] = useSearchParams()
  const tab: Tab = params.get('tab') === 'daily' ? 'daily' : 'overview'
  const setTab = (t: Tab) => setParams(t === 'daily' ? { tab: t } : {}, { replace: true })
  const daily = useReportDay()
  const tabs = <div className="lg:ml-2"><Segmented value={tab} onChange={setTab} options={TABS} /></div>

  if (tab === 'daily') {
    return (
      <Page title="Analytics" tabs={tabs} filters={<DayPicker day={daily.day} onChange={daily.setDay} max={daily.today} />}>
        <DailyReport day={daily.day} tz={daily.tz} />
      </Page>
    )
  }
  return <Overview tabs={tabs} />
}

function Overview({ tabs }: { tabs: ReactNode }) {
  const [range, setRange] = useState<Range>('14')
  // Keyed without a table name on purpose: recomputing on every single message would be wasteful.
  const stats = useQ<CrmStats>(['crm_stats', range], () => sb.rpc('crm_stats', { days: Number(range) }), {
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  })
  const s = stats.data
  const busiest = Math.max(1, ...(s?.agents ?? []).map((a) => a.sent))

  return (
    <Page title="Analytics" tabs={tabs} filters={<Segmented value={range} onChange={setRange} options={RANGES} />}>
      {!s?.days ? <Spinner /> : (
        <div className={cx('space-y-4 transition-opacity', stats.isPlaceholderData && 'opacity-50')}>
          <div className="grid grid-cols-3 gap-4 max-lg:grid-cols-2 max-lg:gap-2 2xl:grid-cols-6">
            <Stat label="Open chats" value={compact(s.open)} />
            <Stat label="Unassigned" value={compact(s.unassigned)} />
            <Stat label="Median first reply" value={duration(s.first_reply_seconds)} />
            <Stat label="Sent by AI" value={`${s.ai_share}%`} />
            <Stat label="New contacts" value={compact(s.new_contacts)} hint={`of ${compact(s.contacts)}`} />
            <Stat label="Tickets resolved" value={compact(s.tickets_resolved)} hint={`${compact(s.tickets_open)} open`} />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(260px,1fr)]">
            <Card className="px-6 py-5 max-lg:px-4">
              <h2 className="mb-4 font-medium">Messages</h2>
              <MessagesChart days={s.days} />
            </Card>

            <Card className="px-6 py-5 max-lg:px-4">
              <h2 className="mb-4 font-medium">Replies by teammate</h2>
              {!s.agents.length ? <div className="text-muted">No replies yet</div> : (
                <div className="space-y-3.5">
                  {s.agents.map((a) => (
                    <div key={a.name} className="flex items-center gap-3" title={`${a.name}: ${a.sent}`}>
                      <Avatar name={a.name} size={26} />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="truncate">{a.name}</span>
                          <span className="font-medium tabular-nums">{compact(a.sent)}</span>
                        </div>
                        <div className="mt-1.5 h-1 rounded-full bg-ink/[0.06]">
                          <div style={{ width: `${(a.sent / busiest) * 100}%` }} className="h-full min-w-1 rounded-full bg-fg/60" />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}
    </Page>
  )
}
