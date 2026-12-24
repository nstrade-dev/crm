import { useState } from 'react'
import { ChevronLeft, ChevronRight, Copy, Download, Ellipsis, ExternalLink, Plus, Sparkles, Trash2, X } from 'lucide-react'
import { queueJob, sb } from '@/lib/data'
import { toast } from '@/lib/toast'
import type { Channel, Content, MediaItem, Metrics, Project } from '@/lib/types'
import { cx, fullTime, toLocalInput } from '@/lib/util'
import { Button, Card, Confirm, Input, Menu, MenuItem, Sheet, Textarea } from '@/ui'
import { AutoInput, AutoTextarea, Labeled, useDraft, write } from './kit'
import { FORMAT_LABEL, PLATFORMS } from './platforms'
import { PostCard, StatusMark, threadPosts } from './Tiles'

interface Props { item: Content; project: Project; channel: Channel; onClose: () => void }

const METRICS: (keyof Metrics)[] = ['views', 'likes', 'comments', 'shares', 'saves']

export function ContentSheet({ item, project, channel, onClose }: Props) {
  const [confirm, setConfirm] = useState(false)
  const [link, setLink] = useState('')
  const [when, setWhen] = useDraft(toLocalInput(item.scheduled_at))
  const platform = PLATFORMS[channel.platform]
  const isThread = item.format === 'thread'
  const made = item.status !== 'idea' && item.status !== 'failed'
  const copyText = isThread ? threadPosts(item).filter(Boolean).join('\n\n') : item.caption

  const update = (patch: Partial<Content>) => write(sb.from('content').update(patch).eq('id', item.id), 'content')

  async function generate() {
    await update({ status: 'generating', error: null })
    await queueJob('content.generate', { content_id: item.id })
  }

  function schedule() {
    if (when === toLocalInput(item.scheduled_at)) return
    update(when ? { status: 'scheduled', scheduled_at: new Date(when).toISOString() } : { status: 'ready', scheduled_at: null })
  }

  return (
    <Sheet
      width={960}
      title={`${platform.label} · ${FORMAT_LABEL[item.format]}`}
      onClose={onClose}
      footer={
        <>
          {copyText && <Button icon={Copy} onClick={() => navigator.clipboard.writeText(copyText).then(() => toast('Copied', 'ok'))}>Copy</Button>}
          {item.status !== 'published' && <Button variant="primary" icon={Sparkles} busy={item.status === 'generating'} onClick={generate}>{made ? 'Regenerate' : 'Generate'}</Button>}
        </>
      }
    >
      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
        <div className="space-y-3">
          <Preview item={item} project={project} channel={channel} />
          <Downloads media={item.media} />
        </div>

        <div className="space-y-5">
          <div className="flex h-8 items-center justify-between">
            <StatusMark item={item} />
            {item.status === 'published' && <span className="text-[12.5px] text-muted">Published {fullTime(item.published_at)}</span>}
            <Menu trigger={<Button variant="ghost" size="sm" icon={Ellipsis} />}>
              {(close) => <MenuItem icon={Trash2} danger onClick={() => { close(); setConfirm(true) }}>Delete</MenuItem>}
            </Menu>
          </div>

          {item.status === 'failed' && item.error && <div className="rounded-2xl bg-bad/[0.1] px-4 py-3 text-[13px] break-words text-bad">{item.error}</div>}

          <Labeled label="Brief">
            <AutoTextarea value={item.brief} onSave={(brief) => update({ brief })} />
          </Labeled>

          {isThread ? (
            <ThreadEditor item={item} limit={platform.limit} onSave={(body) => update({ body })} />
          ) : (
            <Labeled label={platform.layout === 'timeline' ? 'Post' : 'Caption'}>
              <AutoTextarea value={item.caption} onSave={(caption) => update({ caption })} className="min-h-32" />
            </Labeled>
          )}

          {(item.status === 'ready' || item.status === 'scheduled') && (
            <>
              <Labeled label="Schedule">
                <Input type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} onBlur={schedule} />
              </Labeled>
              <Labeled label="Published">
                <div className="flex gap-2">
                  <Input placeholder="Link (optional)" value={link} onChange={(e) => setLink(e.target.value)} />
                  <Button onClick={() => update({ status: 'published', published_at: new Date().toISOString(), external_url: link.trim() || null })}>Mark published</Button>
                </div>
              </Labeled>
            </>
          )}

          {item.status === 'published' && (
            <>
              <Labeled label="Link">
                <div className="flex gap-2">
                  <AutoInput value={item.external_url ?? ''} onSave={(url) => update({ external_url: url.trim() || null })} />
                  {item.external_url && <Button icon={ExternalLink} onClick={() => window.open(item.external_url!, '_blank', 'noopener')} />}
                </div>
              </Labeled>
              <div className="grid grid-cols-5 gap-2">
                {METRICS.map((key) => (
                  <Labeled key={key} label={key[0].toUpperCase() + key.slice(1)}>
                    <AutoInput
                      type="number"
                      min={0}
                      value={item.metrics[key]?.toString() ?? ''}
                      onSave={(v) => update({ metrics: { ...item.metrics, [key]: v === '' ? undefined : Number(v) } })}
                      className="!px-2.5 tabular-nums"
                    />
                  </Labeled>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {confirm && (
        <Confirm
          title="Delete this content?"
          onClose={() => setConfirm(false)}
          onConfirm={async () => { await write(sb.from('content').delete().eq('id', item.id), 'content') }}
        />
      )}
    </Sheet>
  )
}

/** Shows the piece the way the audience will see it. */
function Preview({ item, project, channel }: Omit<Props, 'onClose'>) {
  if (PLATFORMS[channel.platform].layout === 'timeline') {
    return <Card className="p-5"><PostCard item={item} project={project} channel={channel} /></Card>
  }
  const video = item.media.find((m) => m.type === 'video')
  if (video) return <video key={video.url} src={video.url} poster={video.poster} controls playsInline className="aspect-[9/16] w-full rounded-3xl border border-line bg-black object-contain" />

  const images = item.media.filter((m) => m.type === 'image')
  if (images.length) return <Slides images={images} />

  const tall = item.format === 'reel' || item.format === 'video'
  return (
    <div className={cx('flex items-center rounded-3xl border border-line bg-ink/[0.03] p-7 leading-relaxed text-muted', tall ? 'aspect-[9/16]' : 'aspect-[4/5]')}>
      <span className="line-clamp-12">{item.brief}</span>
    </div>
  )
}

function Slides({ images }: { images: MediaItem[] }) {
  const [index, setIndex] = useState(0)
  const at = Math.min(index, images.length - 1)
  const many = images.length > 1
  return (
    <div>
      <div className="group relative overflow-hidden rounded-3xl border border-line">
        <img src={images[at].url} alt="" className="aspect-[4/5] w-full object-cover" />
        {many && at > 0 && <Button size="sm" icon={ChevronLeft} onClick={() => setIndex(at - 1)} className="absolute top-1/2 left-2.5 -translate-y-1/2 !bg-black/60 opacity-0 group-hover:opacity-100 touch:opacity-100" />}
        {many && at < images.length - 1 && <Button size="sm" icon={ChevronRight} onClick={() => setIndex(at + 1)} className="absolute top-1/2 right-2.5 -translate-y-1/2 !bg-black/60 opacity-0 group-hover:opacity-100 touch:opacity-100" />}
      </div>
      {many && (
        <div className="mt-3 flex justify-center gap-1.5">
          {images.map((_, i) => <button key={i} aria-label={`Slide ${i + 1}`} onClick={() => setIndex(i)} className={cx('size-1.5 rounded-full transition-colors', i === at ? 'bg-fg' : 'bg-ink/20')} />)}
        </div>
      )}
    </div>
  )
}

function Downloads({ media }: { media: MediaItem[] }) {
  if (!media.length) return null
  return (
    <div className="flex flex-wrap justify-center gap-1.5">
      {media.map((m, i) => (
        <a key={m.url} href={m.url} download target="_blank" rel="noreferrer" className="inline-flex h-7.5 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium text-muted transition-colors hover:bg-ink/[0.06] hover:text-fg">
          <Download size={13} strokeWidth={1.7} />
          {media.length > 1 ? i + 1 : 'Download'}
        </a>
      ))}
    </div>
  )
}

function ThreadEditor({ item, limit, onSave }: { item: Content; limit?: number; onSave: (posts: string[]) => void }) {
  const saved = threadPosts(item)
  const [posts, setPosts] = useDraft(saved)
  const commit = (next: string[]) => { setPosts(next); onSave(next) }
  return (
    <Labeled label="Thread">
      <div className="space-y-2">
        {posts.map((text, i) => (
          <div key={i} className="group relative">
            <Textarea
              value={text}
              onChange={(e) => setPosts(posts.map((p, n) => (n === i ? e.target.value : p)))}
              onBlur={() => JSON.stringify(posts) !== JSON.stringify(saved) && onSave(posts)}
              className="min-h-20 pr-9"
            />
            <button aria-label="Remove post" onClick={() => commit(posts.filter((_, n) => n !== i))} className="absolute top-2.5 right-2.5 text-faint opacity-0 transition-opacity group-hover:opacity-100 touch:opacity-100 hover:text-fg">
              <X size={14} />
            </button>
            {limit && <span className={cx('absolute right-3 bottom-2 text-[11.5px] tabular-nums', text.length > limit ? 'text-bad' : 'text-faint')}>{text.length}/{limit}</span>}
          </div>
        ))}
        <Button size="sm" variant="ghost" icon={Plus} onClick={() => setPosts([...posts, ''])}>Add post</Button>
      </div>
    </Labeled>
  )
}
