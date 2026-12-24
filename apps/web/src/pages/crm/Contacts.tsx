import { useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { Ellipsis, FolderOpen, MessageCircle, Plus, Tag as TagIcon, Trash2 } from 'lucide-react'
import { run, sb, useQ } from '@/lib/data'
import { toast } from '@/lib/toast'
import type { Contact, Folder } from '@/lib/types'
import { ago, cx } from '@/lib/util'
import { Avatar, Button, Card, Confirm, Empty, Field, Input, Menu, MenuItem, Modal, Page, Row, Rows, Select, Sheet, Spinner, Toggle } from '@/ui'
import { CONTACT_TABLES, contactName, FolderSelect, latestConversationId, Notes, onEnter, safeTerm, Section, TagEditor, useFolders } from './parts/shared'
import { TagPill, TagsSheet, useTagBook } from './parts/tags'

export default function Contacts() {
  const [params, setParams] = useSearchParams()
  const [search, setSearch] = useState('')
  const [folder, setFolder] = useState('')
  const [tag, setTag] = useState('')
  const [managing, setManaging] = useState<'folders' | 'tags' | null>(null)
  const folders = useFolders()
  const { tags, groupOf } = useTagBook()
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
      filters={
        <div className="flex items-center gap-2 max-lg:w-full max-lg:flex-wrap">
          <Input placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} className="lg:!h-9 lg:!w-52" />
          {folders.length > 0 && (
            <Select aria-label="Folder" value={folder} onChange={(e) => setFolder(e.target.value)} className="max-lg:!w-auto max-lg:min-w-0 max-lg:flex-1 lg:!h-9 lg:!w-40">
              <option value="">All folders</option>
              {folders.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
            </Select>
          )}
          {tags.length > 0 && (
            <Select aria-label="Tag" value={tag} onChange={(e) => setTag(e.target.value)} className="max-lg:!w-auto max-lg:min-w-0 max-lg:flex-1 lg:!h-9 lg:!w-36">
              <option value="">All tags</option>
              {tags.map((t) => <option key={t.id} value={t.id}>{groupOf(t) ? `${groupOf(t)!.name} · ${t.name}` : t.name}</option>)}
            </Select>
          )}
        </div>
      }
      actions={
        <>
          <Button className="max-lg:hidden" onClick={() => setManaging('folders')}>Folders</Button>
          <Button className="max-lg:hidden" onClick={() => setManaging('tags')}>Tags</Button>
          <span className="lg:hidden">
            <Menu trigger={<Button variant="ghost" icon={Ellipsis} aria-label="More" />}>
              {(close) => (
                <>
                  <MenuItem icon={FolderOpen} onClick={() => { close(); setManaging('folders') }}>Manage folders</MenuItem>
                  <MenuItem icon={TagIcon} onClick={() => { close(); setManaging('tags') }}>Manage tags</MenuItem>
                </>
              )}
            </Menu>
          </span>
        </>
      }
    >
      {contacts.isLoading ? <Spinner /> : !contacts.data?.length ? <Empty>No contacts</Empty> : (
        <Card>
          <Rows>
            {contacts.data.map((c) => (
              <Row key={c.id} onClick={() => open(c.id)} className={cx(c.blocked && 'opacity-50')}>
                <Avatar name={contactName(c)} />
                <div className="contents max-lg:block max-lg:min-w-0 max-lg:flex-1">
                  <div className="w-56 min-w-0 shrink-0 max-lg:w-auto">
                    <div className="truncate font-medium">{contactName(c)}</div>
                    {c.username && c.name && <div className="truncate text-[12.5px] text-muted">@{c.username}</div>}
                  </div>
                  <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-hidden max-lg:mt-1.5 max-lg:flex-wrap max-lg:empty:hidden">
                    {c.tags?.map((t) => <TagPill key={t.id} tag={t} group={groupOf(t)} className="max-lg:!h-[22px] max-lg:!px-2 max-lg:!text-[11.5px]" />)}
                  </div>
                </div>
                <span className="w-32 shrink-0 max-lg:hidden truncate text-muted">{folders.find((f) => f.id === c.folder_id)?.name}</span>
                <span className="w-10 shrink-0 text-right text-[12.5px] text-faint tabular-nums max-lg:self-start max-lg:pt-0.5">{ago(c.last_seen_at)}</span>
              </Row>
            ))}
          </Rows>
        </Card>
      )}

      {openId && <ContactSheet id={openId} onClose={() => open(null)} />}
      {managing === 'folders' && <ManageFolders folders={folders} onClose={() => setManaging(null)} />}
      {managing === 'tags' && <TagsSheet onClose={() => setManaging(null)} />}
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
          <div className="grid grid-cols-2 gap-3 max-lg:grid-cols-1">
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

function ManageFolders({ folders, onClose }: { folders: Folder[]; onClose: () => void }) {
  const [folderName, setFolderName] = useState('')
  const [removing, setRemoving] = useState<Folder | null>(null)

  async function addFolder() {
    const name = folderName.trim()
    if (!name) return
    setFolderName('')
    await run(sb.from('folders').insert({ name, position: folders.length }))
  }
  const rename = (f: Folder, name: string) => {
    if (name.trim() && name.trim() !== f.name) run(sb.from('folders').update({ name: name.trim() }).eq('id', f.id))
  }

  return (
    <Modal title="Folders" onClose={onClose}>
      <div className="space-y-2">
        {folders.map((f) => (
          <div key={f.id} className="flex items-center gap-2">
            <Input defaultValue={f.name} onBlur={(e) => rename(f, e.target.value)} />
            <Button variant="ghost" icon={Trash2} aria-label="Delete folder" onClick={() => setRemoving(f)} />
          </div>
        ))}
        <div className="flex items-center gap-2">
          <Input placeholder="New folder" value={folderName} onChange={(e) => setFolderName(e.target.value)} onKeyDown={onEnter(addFolder)} />
          <Button icon={Plus} aria-label="Add folder" onClick={addFolder} />
        </div>
      </div>
      {removing && (
        <Confirm title={`Delete ${removing.name}?`} onClose={() => setRemoving(null)} onConfirm={async () => { await run(sb.from('folders').delete().eq('id', removing.id)) }} />
      )}
    </Modal>
  )
}
