// The three ways a channel's content is laid out, each mirroring its platform.
import type { KeyboardEvent } from 'react'
import { Clapperboard, Eye, Heart, Images, Loader2, MessageCircle, Play, Repeat2 } from 'lucide-react'
import type { Channel, Content, Project } from '@/lib/types'
import { compact, cx, fullTime, shortTime } from '@/lib/util'
import { Avatar, Dot } from '@/ui'

interface ViewProps { items: Content[]; project: Project; channel: Channel; onOpen: (id: string) => void }

/** Makes a block element behave like a button for mouse and keyboard. */
const clickable = (open: () => void) => ({
  role: 'button',
  tabIndex: 0,
  onClick: open,
  onKeyDown: (e: KeyboardEvent) => e.key === 'Enter' && open(),
})

export const threadPosts = (item: Content): string[] => item.body.map((b) => (typeof b === 'string' ? b : b.text ?? ''))

/** Where an item is in its life. Published items show nothing: their numbers speak instead. */
export function StatusMark({ item }: { item: Content }) {
  if (item.status === 'published') return null
  const mark = {
    idea: <><Dot />Idea</>,
    generating: <><Loader2 size={12} className="animate-spin" />Creating</>,
    ready: <><Dot tone="green" />Ready</>,
    scheduled: <><Dot tone="amber" />{fullTime(item.scheduled_at)}</>,
    failed: <><Dot tone="red" />Failed</>,
  }[item.status]
  return <span className="inline-flex items-center gap-1.5 text-[12px] whitespace-nowrap text-fg/80">{mark}</span>
}

function Thumb({ item }: { item: Content }) {
  const media = item.media[0]
  if (!media) {
    return (
      <div className="flex size-full items-center bg-ink/[0.03] p-4 text-[13px] leading-snug text-muted">
        <span className="line-clamp-6">{item.brief}</span>
      </div>
    )
  }
  if (media.type === 'image') return <img src={media.url} alt="" loading="lazy" className="size-full object-cover" />
  if (media.poster) return <img src={media.poster} alt="" loading="lazy" className="size-full object-cover" />
  return <video src={media.url} muted playsInline preload="metadata" className="size-full object-cover" />
}

function Tile({ item, onOpen, className }: { item: Content; onOpen: (id: string) => void; className: string }) {
  const Glyph = item.format === 'carousel' ? Images : item.format === 'image' ? null : Clapperboard
  const views = item.status === 'published' ? item.metrics.views : undefined
  return (
    <div data-theme="dark" {...clickable(() => onOpen(item.id))} className={cx('relative cursor-pointer overflow-hidden border border-line bg-panel transition-colors hover:border-line-strong', className)}>
      <Thumb item={item} />
      {Glyph && <Glyph size={15} strokeWidth={1.7} className="absolute top-2.5 right-2.5 text-fg/80 drop-shadow" />}
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/70 to-transparent px-2.5 pt-6 pb-2">
        <StatusMark item={item} />
        {views != null && <span className="ml-auto inline-flex items-center gap-1 text-[12px] font-medium"><Play size={11} fill="currentColor" />{compact(views)}</span>}
      </div>
    </div>
  )
}

/** Instagram: the profile grid. */
export function GridView({ items, onOpen }: ViewProps) {
  return (
    <div className="mx-auto grid max-w-[780px] grid-cols-3 gap-1">
      {items.map((item) => <Tile key={item.id} item={item} onOpen={onOpen} className="aspect-[4/5] rounded-lg" />)}
    </div>
  )
}

/** TikTok and Shorts: tall video cards. */
export function TallView({ items, onOpen }: ViewProps) {
  return (
    <div className="grid grid-cols-[repeat(auto-fill,minmax(168px,1fr))] gap-3">
      {items.map((item) => <Tile key={item.id} item={item} onOpen={onOpen} className="aspect-[9/16] rounded-2xl" />)}
    </div>
  )
}

function Metric({ icon: Icon, value }: { icon: typeof Eye; value?: number }) {
  return <span className="inline-flex items-center gap-1.5"><Icon size={14} strokeWidth={1.6} />{value != null && compact(value)}</span>
}

/** One post, drawn the way it reads on X or Threads. A thread is joined by a thin line. */
export function PostCard({ item, project, channel }: { item: Content; project: Project; channel: Channel }) {
  const written = item.format === 'thread' ? threadPosts(item).filter(Boolean) : item.caption ? [item.caption] : []
  const posts = written.length ? written : [item.brief]
  return (
    <div>
      {posts.map((text, i) => (
        <div key={i} className="flex gap-3">
          <div className="flex flex-col items-center">
            <Avatar name={project.name} size={34} />
            {i < posts.length - 1 && <div className="my-1.5 w-px flex-1 bg-line-strong" />}
          </div>
          <div className={cx('min-w-0 flex-1', i < posts.length - 1 && 'pb-5')}>
            <div className="flex h-[34px] items-center gap-1.5 text-[13.5px]">
              <span className="truncate font-medium">{project.name}</span>
              {channel.handle && <span className="truncate text-muted">@{channel.handle}</span>}
              {i === 0 && <span className="ml-auto pl-2">{item.status === 'published' ? <span className="text-[12px] text-muted">{shortTime(item.published_at)}</span> : <StatusMark item={item} />}</span>}
            </div>
            <div className={cx('text-[14.5px] leading-normal break-words whitespace-pre-wrap', !written.length && 'text-muted')}>{text}</div>
          </div>
        </div>
      ))}
      {item.status === 'published' && (
        <div className="mt-3.5 flex gap-6 pl-[46px] text-[12.5px] text-muted">
          <Metric icon={MessageCircle} value={item.metrics.comments} />
          <Metric icon={Repeat2} value={item.metrics.shares} />
          <Metric icon={Heart} value={item.metrics.likes} />
          <Metric icon={Eye} value={item.metrics.views} />
        </div>
      )}
    </div>
  )
}

/** X and Threads: a single timeline column. */
export function TimelineView({ items, project, channel, onOpen }: ViewProps) {
  return (
    <div className="mx-auto max-w-[600px] divide-y divide-line rounded-3xl border border-line">
      {items.map((item) => (
        <div key={item.id} {...clickable(() => onOpen(item.id))} className="cursor-pointer px-5 py-4 transition-colors first:rounded-t-3xl last:rounded-b-3xl hover:bg-ink/[0.03]">
          <PostCard item={item} project={project} channel={channel} />
        </div>
      ))}
    </div>
  )
}
