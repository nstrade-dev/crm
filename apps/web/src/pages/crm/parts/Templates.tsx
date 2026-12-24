import { useState, type ReactNode } from 'react'
import { Plus } from 'lucide-react'
import { run, sb, useQ } from '@/lib/data'
import type { Template } from '@/lib/types'
import { Button, Card, Empty, Input, Modal, Page, Row, Rows, Spinner, Textarea } from '@/ui'
import { RowMenu } from './shared'

type Draft = Pick<Template, 'shortcut' | 'body'> & { id?: string }

export function Templates({ tabs }: { tabs: ReactNode }) {
  const templates = useQ<Template[]>(['templates'], () => sb.from('templates').select().order('shortcut'))
  const [editing, setEditing] = useState<Draft | null>(null)

  return (
    <Page title="Automation" tabs={tabs} actions={<Button variant="primary" icon={Plus} compact onClick={() => setEditing({ shortcut: '', body: '' })}>New template</Button>}>
      {templates.isLoading ? <Spinner /> : !templates.data?.length ? <Empty>No templates</Empty> : (
        <Card>
          <Rows>
            {templates.data.map((t) => (
              <Row key={t.id} onClick={() => setEditing(t)}>
                <div className="contents max-lg:block max-lg:min-w-0 max-lg:flex-1">
                  <span className="w-44 shrink-0 truncate font-medium">/{t.shortcut}</span>
                  <span className="min-w-0 flex-1 truncate text-muted max-lg:line-clamp-2 max-lg:text-[13px] max-lg:whitespace-normal">{t.body}</span>
                </div>
                <RowMenu what={`/${t.shortcut}`} onDelete={() => run(sb.from('templates').delete().eq('id', t.id))} />
              </Row>
            ))}
          </Rows>
        </Card>
      )}
      {editing && <TemplateForm key={editing.id ?? 'new'} initial={editing} onClose={() => setEditing(null)} />}
    </Page>
  )
}

function TemplateForm({ initial, onClose }: { initial: Draft; onClose: () => void }) {
  const [shortcut, setShortcut] = useState(initial.shortcut)
  const [body, setBody] = useState(initial.body)
  const [busy, setBusy] = useState(false)

  async function save() {
    setBusy(true)
    const row = { shortcut: shortcut.trim(), body }
    const saved = await run(initial.id ? sb.from('templates').update(row).eq('id', initial.id).select().single() : sb.from('templates').insert(row).select().single())
    setBusy(false)
    if (saved) onClose()
  }

  return (
    <Modal title={initial.id ? 'Template' : 'New template'} onClose={onClose} footer={<Button variant="primary" busy={busy} disabled={!shortcut.trim() || !body.trim()} onClick={save}>Save</Button>}>
      <div className="relative">
        <span className="absolute top-1/2 left-3.5 -translate-y-1/2 text-muted">/</span>
        <Input autoFocus={!initial.id} placeholder="hello" value={shortcut} onChange={(e) => setShortcut(e.target.value.replace(/^\/+|\s/g, '').toLowerCase())} className="!pl-6" />
      </div>
      <Textarea placeholder="Hi {name}, thanks for reaching out." value={body} onChange={(e) => setBody(e.target.value)} className="min-h-40" />
    </Modal>
  )
}
