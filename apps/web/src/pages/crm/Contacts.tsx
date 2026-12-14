import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { MessageCircle, Plus, Trash2 } from 'lucide-react'
import { run, sb, useQ } from '@/lib/data'
import { toast } from '@/lib/toast'
import type { Contact, Folder, Tag } from '@/lib/types'
import { ago, cx } from '@/lib/util'
import { Avatar, Button, Card, Confirm, Empty, Field, Input, Modal, Page, Pill, Row, Rows, Select, Sheet, Spinner, Toggle, TONES, type Tone } from '@/ui'
import { CONTACT_TABLES, contactName, FolderSelect, latestConversationId, Notes, onEnter, safeTerm, Section, TagEditor, useFolders, useTags } from './parts/shared'

const SWATCH: Record<Tone, string> = { gray: 'bg-ink/40', green: 'bg-ok', amber: 'bg-warn', red: 'bg-bad', blue: 'bg-info' }

export default function Contacts() {
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState('')
  const [folder, setFolder] = useState('')
  const [tag, setTag] = useState('')
  const [managing, setManaging] = useState(false)
  const folders = useFolders()
  const tags = useTags()
  const term = safeTerm(search)
  const openId = params.get('c')

  const contacts = useQ<Contact[]>([CONTACT_TABLES, 'list', term, folder, tag], () => {
    // Filtering by tag needs an inner join on the link table; the full tag list still comes back for display.
    const columns: string = tag ? '*, tags(*), contact_tags!inner(tag_id)' : '*, tags(*)'
    let q = sb.from('contacts').select(columns)
    if (tag) q = q.eq('contact_tags.tag_id', tag)
    if (folder) q = q.eq('folder_id', folder)
    if (term) q = q.or(`name.ilike.%${term}%,username.ilike.%${term}%,phone.ilike.%${term}%`)
    return q.order('last_seen_at', { ascending: false, nullsFirst: false }).limit(200).overrideTypes<Contact[], { merge: false }>()
  })

  const open = (id: string | null) => setParams(id ? { c: id } : {}, { replace: true })

  return (
    <Page
      title="Contacts"
      actions={
        <>
          <Input placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} className="!h-9 !w-52" />
          {folders.length > 0 && (
            <Select aria-label="Folder" value={folder} onChange={(e) => setFolder(e.target.value)} className="!h-9 !w-40">
              <option value="">All folders</option>
              {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </Select>
          )}
          {tags.length > 0 && (
            <Select aria-label="Tag" value={tag} onChange={(e) => setTag(e.target.value)} className="!h-9 !w-36">
              <option value="">All tags</option>
              {tags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </Select>
          )}
          <Button onClick={() => setManaging(true)}>Folders & tags</Button>
        </>
      }
    >
      {contacts.isLoading ? <Spinner /> : !contacts.data?.length ? <Empty>No contacts</Empty> : (
        <Card>
          <Rows>
            {contacts.data.map((c) => (
              <Row key={c.id} onClick={() => open(c.id)} className={cx(c.blocked && 'opacity-50')}>
                <Avatar name={contactName(c)} />
                <div className="w-56 min-w-0 shrink-0">
                  <div className="truncate font-medium">{contactName(c)}</div>
                  {c.username && c.name && <div className="truncate text-[12.5px] text-muted">@{c.username}</div>}
                </div>
                <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden">
                  {c.tags?.map((t) => <Pill key={t.id} tone={t.color}>{t.name}</Pill>)}
                </div>
                <span className="w-32 shrink-0 truncate text-muted">{folders.find((f) => f.id === c.folder_id)?.name}</span>
                <span className="w-10 shrink-0 text-right text-[12.5px] text-faint tabular-nums">{ago(c.last_seen_at)}</span>
              </Row>
            ))}
          </Rows>
        </Card>
      )}

      {openId && <ContactSheet id={openId} onClose={() => open(null)} />}
      {managing && <Manage folders={folders} tags={tags} onClose={() => setManaging(false)} />}
    </Page>
  )
}

function ContactSheet({ id, onClose }: { id: string; onClose: () => void }) {
  const navigate = useNavigate()
  const { data: contact } = useQ<Contact | null>([CONTACT_TABLES, 'one', id], () => sb.from('contacts').select('*, tags(*)').eq('id', id).maybeSingle())
  const save = (patch: Partial<Contact>) => run(sb.from('contacts').update(patch).eq('id', id))

  async function openChat() {
    const conversation = await latestConversationId(id).catch(() => undefined)
    if (conversation) navigate(`/inbox/${conversation}`)
    else toast('No chat with this contact yet')
  }

  return (
    <Sheet title={contact ? contactName(contact) : ''} onClose={onClose} footer={<Button icon={MessageCircle} onClick={openChat}>Open chat</Button>}>
      {!contact ? <Spinner /> : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Name">
              <Input defaultValue={contact.name} onBlur={(e) => e.target.value !== contact.name && save({ name: e.target.value.trim() })} />
            </Field>
            <Field label="Phone">
              <Input defaultValue={contact.phone ?? ''} onBlur={(e) => e.target.value !== (contact.phone ?? '') && save({ phone: e.target.value.trim() || null })} />
            </Field>
          </div>
          {contact.username && <div className="-mt-3 text-[13px] text-muted">@{contact.username}</div>}
          <Section title="Tags"><TagEditor contact={contact} /></Section>
          <Section title="Folder"><FolderSelect contact={contact} /></Section>
          <div className="flex items-center justify-between">
            Blocked
            <Toggle on={contact.blocked} onChange={(blocked) => save({ blocked })} />
          </div>
          <Section title="Notes"><Notes contactId={id} /></Section>
        </div>
      )}
    </Sheet>
  )
}

function Manage({ folders, tags, onClose }: { folders: Folder[]; tags: Tag[]; onClose: () => void }) {
  const [folderName, setFolderName] = useState('')
  const [tagName, setTagName] = useState('')
  const [removing, setRemoving] = useState<{ table: 'folders' | 'tags'; id: string; name: string } | null>(null)

  async function addFolder() {
    const name = folderName.trim()
    if (!name) return
    setFolderName('')
    await run(sb.from('folders').insert({ name, position: folders.length }))
  }
  async function addTag() {
    const name = tagName.trim()
    if (!name) return
    setTagName('')
    await run(sb.from('tags').insert({ name }))
  }
  const rename = (table: 'folders' | 'tags', id: string, old: string, name: string) => {
    if (name.trim() && name.trim() !== old) run(sb.from(table).update({ name: name.trim() }).eq('id', id))
  }

  return (
    <Modal title="Folders & tags" onClose={onClose}>
      <Section title="Folders">
        <div className="space-y-2">
          {folders.map((f) => (
            <div key={f.id} className="flex items-center gap-2">
              <Input defaultValue={f.name} onBlur={(e) => rename('folders', f.id, f.name, e.target.value)} />
              <Button variant="ghost" icon={Trash2} aria-label="Delete folder" onClick={() => setRemoving({ table: 'folders', id: f.id, name: f.name })} />
            </div>
          ))}
          <div className="flex items-center gap-2">
            <Input placeholder="New folder" value={folderName} onChange={(e) => setFolderName(e.target.value)} onKeyDown={onEnter(addFolder)} />
            <Button icon={Plus} aria-label="Add folder" onClick={addFolder} />
          </div>
        </div>
      </Section>

      <Section title="Tags">
        <div className="space-y-2">
          {tags.map((t) => (
            <div key={t.id} className="flex items-center gap-2">
              <Input defaultValue={t.name} onBlur={(e) => rename('tags', t.id, t.name, e.target.value)} />
              <div className="flex shrink-0 gap-1">
                {TONES.map((tone) => (
                  <button
                    key={tone}
                    aria-label={tone}
                    onClick={() => run(sb.from('tags').update({ color: tone }).eq('id', t.id))}
                    className={cx('flex size-6 items-center justify-center rounded-full border', t.color === tone ? 'border-line-strong' : 'border-transparent')}
                  >
                    <span className={cx('size-3 rounded-full', SWATCH[tone])} />
                  </button>
                ))}
              </div>
              <Button variant="ghost" icon={Trash2} aria-label="Delete tag" onClick={() => setRemoving({ table: 'tags', id: t.id, name: t.name })} />
            </div>
          ))}
          <div className="flex items-center gap-2">
            <Input placeholder="New tag" value={tagName} onChange={(e) => setTagName(e.target.value)} onKeyDown={onEnter(addTag)} />
            <Button icon={Plus} aria-label="Add tag" onClick={addTag} />
          </div>
        </div>
      </Section>

      {removing && (
        <Confirm title={`Delete ${removing.name}?`} onClose={() => setRemoving(null)} onConfirm={async () => { await run(sb.from(removing.table).delete().eq('id', removing.id)) }} />
      )}
    </Modal>
  )
}
