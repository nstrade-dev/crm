import { useState } from 'react'
import { Plus, X } from 'lucide-react'
import { sb } from '@/lib/data'
import type { Channel, Design, Platform, Project } from '@/lib/types'
import { Button, Card, Confirm, Field, Input, Row, Rows, Select } from '@/ui'
import { AutoInput, AutoTextarea, Heading, Labeled, useDraft, write } from './kit'
import { PLATFORM_KEYS, PLATFORMS, PlatformMark } from './platforms'

const DEFAULT_COLORS = { bg: '#0b0b0c', fg: '#f4f4f3', accent: '#ffffff' }
type ColorKey = keyof typeof DEFAULT_COLORS

/** Everything that makes a brand itself: voice, instructions, look, and where it publishes. */
export function Brand({ project, channels }: { project: Project; channels: Channel[] }) {
  const save = (patch: Partial<Project>) => write(sb.from('projects').update(patch).eq('id', project.id), 'projects')
  const colors = { ...DEFAULT_COLORS, ...project.design.colors }
  const saveDesign = (patch: Design) => save({ design: { ...project.design, ...patch } })

  return (
    <div className="grid grid-cols-1 items-start gap-10 lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="space-y-5">
        <div className="grid grid-cols-2 gap-4">
          <Field label="Name"><AutoInput value={project.name} onSave={(name) => name.trim() && save({ name: name.trim() })} /></Field>
          <Field label="Niche"><AutoInput value={project.niche} onSave={(niche) => save({ niche })} /></Field>
        </div>
        <Field label="Tone"><AutoInput value={project.tone} onSave={(tone) => save({ tone })} /></Field>
        <Field label="Instructions"><AutoTextarea value={project.instructions} onSave={(instructions) => save({ instructions })} className="min-h-64" /></Field>
        <Field label="Learnings"><AutoTextarea value={project.learnings} onSave={(learnings) => save({ learnings })} className="min-h-40" /></Field>
      </div>

      <div className="space-y-8">
        <section>
          <Heading>Design</Heading>
          <div
            style={{ background: colors.bg, color: colors.fg, fontFamily: project.design.font ? `"${project.design.font}", var(--font-sans)` : undefined }}
            className="mb-4 flex aspect-[16/10] flex-col justify-between rounded-3xl border border-line p-5"
          >
            <span style={{ background: colors.accent }} className="h-1.5 w-10 rounded-full" />
            <span className="text-[26px] leading-tight font-medium tracking-[-0.03em]">{project.name}</span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {(Object.keys(DEFAULT_COLORS) as ColorKey[]).map((key) => (
              <ColorField key={key} label={{ bg: 'Background', fg: 'Text', accent: 'Accent' }[key]} value={colors[key]} onSave={(v) => saveDesign({ colors: { ...project.design.colors, [key]: v } })} />
            ))}
          </div>
          <Field label="Font" className="mt-3"><AutoInput placeholder="Inter" value={project.design.font ?? ''} onSave={(font) => saveDesign({ font: font.trim() })} /></Field>
        </section>

        <Channels project={project} channels={channels} />
      </div>
    </div>
  )
}

function ColorField({ label, value, onSave }: { label: string; value: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useDraft(value)
  const commit = () => /^#[0-9a-f]{6}$/i.test(draft) ? draft !== value && onSave(draft) : setDraft(value)
  return (
    <Labeled label={label}>
      <div className="relative">
        <input type="color" aria-label={label} value={/^#[0-9a-f]{6}$/i.test(draft) ? draft : value} onChange={(e) => setDraft(e.target.value)} onBlur={commit} className="absolute top-1/2 left-2.5 size-5 -translate-y-1/2 cursor-pointer appearance-none overflow-hidden rounded-full border border-line-strong bg-transparent p-0 [&::-moz-color-swatch]:border-0 [&::-webkit-color-swatch]:border-0 [&::-webkit-color-swatch-wrapper]:p-0" />
        <Input value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} className="!pr-1 !pl-9 font-mono text-[12px]" />
      </div>
    </Labeled>
  )
}

function Channels({ project, channels }: { project: Project; channels: Channel[] }) {
  const [platform, setPlatform] = useState<Platform>('instagram')
  const [handle, setHandle] = useState('')
  const [removing, setRemoving] = useState<Channel | null>(null)
  const clean = (h: string) => h.trim().replace(/^@/, '')

  async function add() {
    await write(sb.from('channels').insert({ project_id: project.id, platform, handle: clean(handle) }), 'channels')
    setHandle('')
  }

  return (
    <section>
      <Heading>Channels</Heading>
      {channels.length > 0 && (
        <Card className="mb-3">
          <Rows>
            {channels.map((c) => (
              <Row key={c.id} className="!min-h-12 !px-4">
                <PlatformMark platform={c.platform} />
                <AutoInput
                  aria-label="Handle"
                  placeholder={PLATFORMS[c.platform].label}
                  value={c.handle}
                  onSave={(h) => write(sb.from('channels').update({ handle: clean(h) }).eq('id', c.id), 'channels')}
                  className="!h-8 !border-transparent !bg-transparent !px-1.5"
                />
                <Button variant="ghost" size="sm" icon={X} aria-label="Remove channel" onClick={() => setRemoving(c)} />
              </Row>
            ))}
          </Rows>
        </Card>
      )}
      <div className="flex gap-2">
        <Select aria-label="Platform" value={platform} onChange={(e) => setPlatform(e.target.value as Platform)} className="!w-[130px] shrink-0">
          {PLATFORM_KEYS.map((p) => <option key={p} value={p}>{PLATFORMS[p].label}</option>)}
        </Select>
        <Input placeholder="handle" value={handle} onChange={(e) => setHandle(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
        <Button icon={Plus} aria-label="Add channel" onClick={add} />
      </div>
      {removing && (
        <Confirm
          title="Remove this channel and its content?"
          action="Remove"
          onClose={() => setRemoving(null)}
          onConfirm={async () => { await write(sb.from('channels').delete().eq('id', removing.id), 'channels', 'content') }}
        />
      )}
    </section>
  )
}
