// Tracking → Sources: "[ig]" at the end of a pre-filled message tells us where a customer came from, and tags them.
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { run, sb, useQ } from '@/lib/data'
import type { SourceCode, TrackingLink } from '@/lib/types'
import { Button, Card, Empty, Input, Menu, Page, Row, Rows, Spinner } from '@/ui'
import { onEnter, RowMenu } from '../crm/parts/shared'
import { TagChoices, TagPill, TagsSheet, useTagBook } from '../crm/parts/tags'

const CODE = /^[^[\]\n]{1,40}$/
const clean = (code: string) => code.trim().replace(/^\[|\]$/g, '').trim()
const endsWith = (message: string, code: string) => new RegExp(`\\[${code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]\\s*$`, 'i').test(message)

export default function Sources() {
  const codes = useQ<SourceCode[]>(['source_codes'], () => sb.from('source_codes').select().order('created_at'))
  const links = useQ<TrackingLink[]>(['links'], () => sb.from('links').select().order('created_at', { ascending: false })).data ?? []
  const [code, setCode] = useState('')
  const [managing, setManaging] = useState(false)

  async function add() {
    const value = clean(code)
    if (!CODE.test(value)) return
    setCode('')
    await run(sb.from('source_codes').insert({ code: value }))
  }

  return (
    <Page title="Sources" actions={<Button onClick={() => setManaging(true)}>Tags</Button>}>
      <p className="mb-5 max-w-2xl text-muted">
        End a link's pre-filled message with a code in brackets, like <span className="rounded-md bg-ink/[0.07] px-1.5 py-0.5 font-mono text-[12.5px] text-fg">Halo, mau join [ig]</span>.
        When a customer sends it, they get that code's tags, so every chat shows where it came from.
      </p>

      {codes.isLoading ? <Spinner /> : (
        <Card>
          {codes.data?.length === 0 && <Empty>No source codes yet</Empty>}
          <Rows>
            {codes.data?.map((c) => <CodeRow key={c.id} code={c} links={links.filter((l) => l.target === 'business' && endsWith(l.message, c.code))} />)}
          </Rows>
          <div className="flex items-center gap-2 border-t border-line px-5 py-3">
            <span className="font-mono text-muted">[</span>
            <Input placeholder="new code, e.g. ig" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={onEnter(add)} className="!h-9 !w-56 font-mono" />
            <span className="font-mono text-muted">]</span>
            <Button icon={Plus} onClick={add} disabled={!CODE.test(clean(code))}>Add</Button>
          </div>
        </Card>
      )}
      {managing && <TagsSheet onClose={() => setManaging(false)} />}
    </Page>
  )
}

function CodeRow({ code: c, links }: { code: SourceCode; links: TrackingLink[] }) {
  const { byId, groupOf } = useTagBook()
  const [query, setQuery] = useState('')
  const tags = c.tag_ids.map(byId).filter((t) => t !== undefined)
  const setTags = (ids: string[]) => run(sb.from('source_codes').update({ tag_ids: ids }).eq('id', c.id))
  const rename = (value: string) => {
    const v = clean(value)
    if (v && v !== c.code && CODE.test(v)) run(sb.from('source_codes').update({ code: v }).eq('id', c.id))
  }

  return (
    <Row className="!items-start !py-3.5">
      <div className="flex w-56 shrink-0 items-center gap-1 font-mono">
        <span className="text-muted">[</span>
        <Input defaultValue={c.code} onBlur={(e) => rename(e.target.value)} className="!h-9 font-mono" />
        <span className="text-muted">]</span>
      </div>
      <div className="min-w-0 flex-1 pt-1">
        <div className="flex flex-wrap items-center gap-1.5">
          {tags.map((t) => <TagPill key={t.id} tag={t} group={groupOf(t)} onRemove={() => setTags(c.tag_ids.filter((id) => id !== t.id))} />)}
          <Menu align="left" trigger={<Button variant="ghost" size="sm" icon={Plus}>{tags.length ? undefined : 'Add tags'}</Button>}>
            {(close) => (
              <div className="w-56">
                <Input autoFocus placeholder="Find a tag" value={query} onChange={(e) => setQuery(e.target.value)} className="mb-1 !h-9" />
                <TagChoices query={query} exclude={c.tag_ids} onPick={(t) => { setTags([...c.tag_ids, t.id]); setQuery(''); close() }} />
              </div>
            )}
          </Menu>
        </div>
        <div className="mt-1.5 text-[12.5px] text-faint">
          {links.length ? `Used by ${links.map((l) => l.name).join(', ')}` : 'Not at the end of any link message yet'}
        </div>
      </div>
      <RowMenu what={`[${c.code}]`} onDelete={() => run(sb.from('source_codes').delete().eq('id', c.id))} />
    </Row>
  )
}
