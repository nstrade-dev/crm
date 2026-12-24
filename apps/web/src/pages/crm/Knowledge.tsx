import { useState, type ReactNode } from 'react'
import { useSearchParams } from 'react-router-dom'
import { ArrowLeft, Plus } from 'lucide-react'
import { can, useMe } from '@/lib/auth'
import { run, runJob, sb, useQ } from '@/lib/data'
import { useBack, usePhone } from '@/lib/screen'
import type { KbDoc } from '@/lib/types'
import { cx } from '@/lib/util'
import { Button, Empty, Input, Modal, Spinner, Toggle } from '@/ui'
import { onEnter, RowMenu, useAutosave } from './parts/shared'

const PERSONA = 'persona'
const editor = 'min-h-0 w-full flex-1 resize-none bg-transparent px-10 pb-10 text-[15px] leading-[1.7] max-lg:px-4 max-lg:pb-safe-4'

export default function Knowledge() {
  const admin = can.admin(useMe().role)
  const docs = useQ<KbDoc[]>(['kb_docs'], () => sb.from('kb_docs').select('id, title, content, enabled, updated_at').order('title'))
  // On a phone the list and the document are two screens. The open document is in the address, so Back returns to the list.
  const phone = usePhone()
  const [params, setParams] = useSearchParams()
  const picked = params.get('d')
  const setPicked = (id: string | null) => setParams(id ? { d: id } : {}, { replace: !phone || !id })
  const [trying, setTrying] = useState(false)

  const selected = picked ?? (phone ? null : docs.data?.[0]?.id ?? (admin ? PERSONA : null))
  const doc = docs.data?.find((d) => d.id === selected)

  async function create() {
    const made = await run<KbDoc>(sb.from('kb_docs').insert({ title: 'Untitled' }).select().single())
    if (made) setPicked(made.id)
  }

  return (
    <div className="flex h-full min-w-0">
      <div className={cx('flex w-[320px] shrink-0 flex-col border-r border-line max-lg:w-full max-lg:border-r-0', selected && 'max-lg:hidden')}>
        <header className="flex h-[76px] shrink-0 items-center gap-2 pr-4 pl-6 max-lg:h-[60px] max-lg:pl-4">
          <h1 className="mr-auto text-[21px] font-medium tracking-[-0.03em]">Knowledge</h1>
          <Button onClick={() => setTrying(true)}>Try it</Button>
          <Button variant="primary" icon={Plus} aria-label="New document" onClick={create} />
        </header>
        <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-3">
          {admin && (
            <>
              <Item active={selected === PERSONA} onClick={() => setPicked(PERSONA)}>Persona</Item>
              <div className="!my-2 border-t border-line" />
            </>
          )}
          {docs.isLoading ? <Spinner /> : docs.data?.map((d) => (
            <Item key={d.id} active={d.id === selected} onClick={() => setPicked(d.id)} muted={!d.enabled}>
              <span className="min-w-0 flex-1 truncate">{d.title || 'Untitled'}</span>
              <Toggle on={d.enabled} onChange={(enabled) => run(sb.from('kb_docs').update({ enabled }).eq('id', d.id))} />
            </Item>
          ))}
        </div>
      </div>

      <div className={cx('flex min-w-0 flex-1 flex-col', !selected && Boolean(docs.data?.length) && 'max-lg:hidden')}>
        {selected === PERSONA ? <PersonaEditor /> : doc ? <DocEditor key={doc.id} doc={doc} onDeleted={() => setPicked(null)} /> : !docs.isLoading && (
          <Empty action={<Button variant="primary" onClick={create}>New document</Button>}>No documents</Empty>
        )}
      </div>

      {trying && <TryIt onClose={() => setTrying(false)} />}
    </div>
  )
}

function Item({ active, muted, onClick, children }: { active: boolean; muted?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <div
      onClick={onClick}
      className={cx('flex h-11 cursor-pointer items-center gap-3 rounded-[14px] px-3.5 font-medium transition-colors max-lg:h-13', active ? 'bg-ink/[0.07]' : 'hover:bg-ink/[0.035]', muted && 'text-muted')}
    >
      {children}
    </div>
  )
}

function DocEditor({ doc, onDeleted }: { doc: KbDoc; onDeleted: () => void }) {
  const [draft, setDraft, flush] = useAutosave({ title: doc.title, content: doc.content }, (value) =>
    run(sb.from('kb_docs').update({ ...value, updated_at: new Date().toISOString() }).eq('id', doc.id)))

  return (
    <>
      <header className="flex h-[76px] shrink-0 items-center gap-3 pr-5 pl-10 max-lg:h-[60px] max-lg:gap-1 max-lg:px-2">
        <BackToList />
        <input
          aria-label="Title"
          value={draft.title}
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
          onBlur={flush}
          placeholder="Title"
          className="min-w-0 flex-1 bg-transparent text-[21px] max-lg:!text-[19px] font-medium tracking-[-0.03em]"
        />
        <RowMenu what={doc.title || 'document'} onDelete={async () => { await run(sb.from('kb_docs').delete().eq('id', doc.id)); onDeleted() }} />
      </header>
      <textarea
        aria-label="Content"
        value={draft.content}
        onChange={(e) => setDraft({ ...draft, content: e.target.value })}
        onBlur={flush}
        placeholder="What should the AI know?"
        className={editor}
      />
    </>
  )
}

function BackToList() {
  const back = useBack('/knowledge')
  return <Button variant="ghost" icon={ArrowLeft} aria-label="Back" onClick={back} className="lg:hidden" />
}

/** How the AI speaks to customers. Sits on top of every knowledge document. */
function PersonaEditor() {
  const persona = useQ<{ value: string } | null>(['settings', 'crm.persona'], () => sb.from('settings').select('value').eq('key', 'crm.persona').maybeSingle())
  if (persona.isLoading) return <Spinner />
  return <PersonaField initial={typeof persona.data?.value === 'string' ? persona.data.value : ''} />
}

function PersonaField({ initial }: { initial: string }) {
  const [text, setText, flush] = useAutosave(initial, (value) =>
    run(sb.from('settings').upsert({ key: 'crm.persona', value, updated_at: new Date().toISOString() })))

  return (
    <>
      <header className="flex h-[76px] shrink-0 items-center pl-10 text-[21px] font-medium tracking-[-0.03em] max-lg:h-[60px] max-lg:gap-1 max-lg:pl-2 max-lg:text-[19px]"><BackToList />Persona</header>
      <textarea
        aria-label="Persona"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={flush}
        placeholder="How should the AI speak to customers?"
        className={editor}
      />
    </>
  )
}

/** Ask a question the way a customer would and see what the AI answers. */
function TryIt({ onClose }: { onClose: () => void }) {
  const [question, setQuestion] = useState('')
  const [answer, setAnswer] = useState<{ text: string; failed?: boolean } | null>(null)
  const [busy, setBusy] = useState(false)

  async function ask() {
    if (!question.trim() || busy) return
    setBusy(true)
    setAnswer(null)
    try {
      const result = await runJob<{ text: string }>('kb.test', { question: question.trim() })
      setAnswer({ text: result.text })
    } catch (e) {
      setAnswer({ text: (e as Error).message, failed: true })
    }
    setBusy(false)
  }

  return (
    <Modal title="Try it" onClose={onClose}>
      <div className="flex gap-2">
        <Input autoFocus placeholder="Ask like a customer" value={question} onChange={(e) => setQuestion(e.target.value)} onKeyDown={onEnter(ask)} />
        <Button variant="primary" busy={busy} disabled={!question.trim()} onClick={ask}>Ask</Button>
      </div>
      {answer && <div className={cx('rounded-2xl bg-ink/[0.05] px-4 py-3 leading-relaxed whitespace-pre-wrap', answer.failed && 'text-bad')}>{answer.text}</div>}
    </Modal>
  )
}
