import { useState } from 'react'
import { keepPreviousData } from '@tanstack/react-query'
import { sb, useQ } from '@/lib/data'
import type { LinkStats, TrackingLink } from '@/lib/types'
import { compact, cx } from '@/lib/util'
import { Card, Page, Segmented, Spinner, Stat } from '@/ui'
import { MessagesChart } from '../crm/parts/MessagesChart'

type Range = '7' | '14' | '30'
const RANGES: { value: Range; label: string }[] = [
  { value: '7', label: '7 days' },
  { value: '14', label: '14 days' },
  { value: '30', label: '30 days' },
]
const SERIES = [
  { key: 'clicks', label: 'Clicks', color: '#338ced' },
  { key: 'chats', label: 'Chats started', color: '#e76624' },
] as const

const rate = (part: number, whole: number) => (whole ? `${Math.round((100 * part) / whole)}%` : '–')

export default function Analytics() {
  const [range, setRange] = useState<Range>('14')
  const stats = useQ<LinkStats>(['link_clicks+conversations', 'stats', range], () => sb.rpc('link_stats', { days: Number(range) }), {
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
    // Stats change with a new click (checked every minute) or a new chat; an update to an existing chat changes nothing here.
    meta: { live: {} },
  })
  const links = useQ<TrackingLink[]>(['links'], () => sb.from('links').select().order('created_at', { ascending: false }))
  const s = stats.data
  const people = s ? Object.values(s.links).reduce((n, l) => n + l.people, 0) : 0
  const rows = (links.data ?? []).map((l) => ({ ...l, ...(s?.links[l.id] ?? { clicks: 0, chats: 0, people: 0, failed: 0 }) })).sort((a, b) => b.clicks - a.clicks)
  const topSource = Math.max(1, ...(s?.sources ?? []).map((x) => x.clicks))

  return (
    <Page title="Analytics" filters={<Segmented value={range} onChange={setRange} options={RANGES} />}>
      {!s?.days ? <Spinner /> : (
        <div className={cx('space-y-4 transition-opacity', stats.isPlaceholderData && 'opacity-50')}>
          <div className="grid grid-cols-2 gap-4 max-lg:gap-2 xl:grid-cols-4">
            <Stat label="Clicks" value={compact(s.clicks)} hint={`${compact(people)} people`} />
            <Stat label="Chats started" value={compact(s.chats)} />
            <Stat label="Click → chat" value={rate(s.chats, s.clicks)} />
            <Stat label="Sent to Meta" value={compact(s.meta_sent)} hint={s.meta_failed ? <span className="text-bad">{compact(s.meta_failed)} failed</span> : undefined} />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(260px,1fr)]">
            <Card className="px-6 py-5 max-lg:px-4">
              <h2 className="mb-4 font-medium">Clicks and chats</h2>
              <MessagesChart days={s.days} series={SERIES} label="Link clicks and chats started per day" />
            </Card>

            <Card className="px-6 py-5 max-lg:px-4">
              <h2 className="mb-4 font-medium">Where clicks come from</h2>
              {!s.sources.length ? <div className="text-muted">No clicks yet</div> : (
                <div className="space-y-3.5">
                  {s.sources.map((x) => (
                    <div key={x.source} title={`${x.source}: ${x.clicks}`}>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="truncate">{x.source}</span>
                        <span className="font-medium tabular-nums">{compact(x.clicks)}</span>
                      </div>
                      <div className="mt-1.5 h-1 rounded-full bg-ink/[0.06]">
                        <div style={{ width: `${(x.clicks / topSource) * 100}%` }} className="h-full min-w-1 rounded-full bg-fg/60" />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>

          <Card>
            <div className="flex items-center gap-4 border-b border-line px-5 py-3 text-[12px] text-faint max-lg:gap-2 max-lg:px-4">
              <span className="min-w-0 flex-1">Link</span>
              <span className="w-20 text-right max-lg:w-12">Clicks</span>
              <span className="w-20 text-right max-lg:hidden">People</span>
              <span className="w-20 text-right max-lg:w-12">Chats</span>
              <span className="w-24 text-right max-lg:w-20">Click → chat</span>
            </div>
            {!rows.length ? <div className="px-5 py-4 text-muted">No links yet</div> : rows.map((l) => (
              <div key={l.id} className="flex items-center gap-4 border-b border-line px-5 py-3 last:border-0 max-lg:gap-2 max-lg:px-4">
                <span className="min-w-0 flex-1 truncate">{l.name}</span>
                <span className="w-20 text-right tabular-nums max-lg:w-12">{compact(l.clicks)}</span>
                <span className="w-20 text-right tabular-nums max-lg:hidden">{compact(l.people)}</span>
                <span className="w-20 text-right tabular-nums max-lg:w-12">{compact(l.chats)}</span>
                <span className="w-24 text-right tabular-nums max-lg:w-20">{rate(l.chats, l.clicks)}</span>
              </div>
            ))}
          </Card>
          <p className="text-[12.5px] text-faint">
            Sources come from <code>utm_source</code> on the link (for example <code>/l/join?utm_source=instagram</code>), otherwise from the page the visitor came from.
          </p>
        </div>
      )}
    </Page>
  )
}
