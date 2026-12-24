// Tracking → Sources: "[ig]" at the end of a pre-filled message tells us where a customer came from, and tags them.
// The owner sets the codes; everyone else sees them.
import { useState } from 'react'
import { Plus } from 'lucide-react'
import { can, useMe } from '@/lib/auth'
import { run, sb, useQ } from '@/lib/data'
import { useTouch } from '@/lib/screen'
import type { SourceCode, TrackingLink } from '@/lib/types'
import { cx } from '@/lib/util'
import { Button, Card, Empty, Input, Menu, Page, Row, Rows, Spinner } from '@/ui'
import { onEnter, RowMenu } from '../crm/parts/shared'
import { TagChoices, TagPill, TagsSheet, useTagBook } from '../crm/parts/tags'

const CODE = /^[^[\]\n]{1,40}$/
const clean = (code: string) => code.trim().replace(/^\[|\]$/g, '').trim()
const endsWith = (message: string, code: string) => new RegExp(`\\[${code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\]\\s*$`, 'i').test(message)

export default function Sources() {
  const owner = can.owner(useMe().role)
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
    <Page title="Sources" actions={owner && <Button onClick={() => setManaging(true)}>Tags</Button>}>
      <p className="mb-5 max-w-2xl text-muted">
        End a link's pre-filled message with a code in brackets, like <span className="rounded-md bg-ink/[0.07] px-1.5 py-0.5 font-mono text-[12.5px] text-fg">Halo, mau join [ig]</span>.
        When a customer sends it, they get that code's tags, so every chat shows where it came from.
      </p>

      {codes.isLoading ? <Spinner /> : (
        <Card>
          {codes.data?.length === 0 && <Empty>No source codes yet</Empty>}
          <Rows>
            {codes.data?.map((c) => <CodeRow key={c.id} code={c} readOnly={!owner} links={links.filter((l) => l.target === 'business' && endsWith(l.message, c.code))} />)}
          </Rows>
          {owner && (
            <div className="flex items-center gap-2 border-t border-line px-5 py-3 max-lg:px-4">
              <span className="font-mono text-muted">[</span>
              <Input placeholder="new code, e.g. ig" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={onEnter(add)} className="font-mono lg:!h-9 lg:!w-56" />
              <span className="font-mono text-muted">]</span>
              <Button icon={Plus} onClick={add} disabled={!CODE.test(clean(code))}>Add</Button>
            </div>
          )}
        </Card>
      )}
      {managing && <TagsSheet onClose={() => setManaging(false)} />}
    </Page>
  )
}

function CodeRow({ code: c, links, readOnly }: { code: SourceCode; links: TrackingLink[]; readOnly: boolean }) {
  const { byId, groupOf } = useTagBook()
  const [query, setQuery] = useState('')
  const touch = useTouch()
  const tags = c.tag_ids.map(byId).filter((t) => t !== undefined)
  const setTags = (ids: string[]) => run(sb.from('source_codes').update({ tag_ids: ids }).eq('id', c.id))
  const rename = (value: string) => {
    const v = clean(value)
    if (v && v !== c.code && CODE.test(v)) run(sb.from('source_codes').update({ code: v }).eq('id', c.id))
  }

  return (
    <Row className="!items-start !py-3.5 max-lg:flex-wrap">
      <div className={cx('flex items-center gap-1 font-mono lg:w-56 lg:shrink-0', readOnly ? 'lg:pt-1.5' : 'max-lg:min-w-0 max-lg:flex-1')}>
        <span className="text-muted">[</span>
        {readOnly ? c.code : <Input defaultValue={c.code} onBlur={(e) => rename(e.target.value)} className="font-mono lg:!h-9" />}
        <span className="text-muted">]</span>
      </div>
      <div className="min-w-0 flex-1 pt-1 max-lg:order-3 max-lg:basis-full max-lg:pt-0">
        <div className="flex flex-wrap items-center gap-1.5">
          {tags.map((t) => <TagPill key={t.id} tag={t} group={groupOf(t)} onRemove={readOnly ? undefined : () => setTags(c.tag_ids.filter((id) => id !== t.id))} />)}
          {readOnly && !tags.length && <span className="text-[13px] text-muted">No tags</span>}
          {!readOnly && <Menu align="left" trigger={<Button variant="ghost" size="sm" icon={Plus}>{tags.length ? undefined : 'Add tags'}</Button>}>
            {(close) => (
              <div className="w-56 max-lg:w-full">
                <Input autoFocus={!touch} placeholder="Find a tag" value={query} onChange={(e) => setQuery(e.target.value)} className="mb-1 !h-9" />
                <TagChoices query={query} exclude={c.tag_ids} onPick={(t) => { setTags([...c.tag_ids, t.id]); setQuery(''); close() }} />
              </div>
            )}
          </Menu>}
        </div>
        <div className="mt-1.5 text-[12.5px] text-faint">
          {links.length ? `Used by ${links.map((l) => l.name).join(', ')}` : 'Not at the end of any link message yet'}
        </div>
      </div>
      {!readOnly && <RowMenu what={`[${c.code}]`} onDelete={() => run(sb.from('source_codes').delete().eq('id', c.id))} />}
    </Row>
  )
}
