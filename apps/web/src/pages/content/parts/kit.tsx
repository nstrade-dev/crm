// Small helpers shared by the content, workflow and settings pages.
import { useEffect, useState, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react'
import { queryClient, run } from '@/lib/data'
import { Input, Textarea } from '@/ui'

/** Refresh every query that reads one of these tables (same rule as the live sync). */
export function refresh(...tables: string[]) {
  return queryClient.invalidateQueries({
    predicate: (q) => typeof q.queryKey[0] === 'string' && q.queryKey[0].split('+').some((t) => tables.includes(t)),
  })
}

/** A write that refreshes the affected tables right away instead of waiting for the live update. */
export async function write<T>(call: PromiseLike<{ data: T | null; error: { message: string } | null }>, ...tables: string[]) {
  const result = await run(call)
  refresh(...tables)
  return result
}

/** Local copy of a saved value: follows the saved value until the user edits it. */
export function useDraft<T>(value: T): [T, (v: T) => void] {
  const [draft, setDraft] = useState(value)
  const signature = JSON.stringify(value)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => setDraft(value), [signature])
  return [draft, setDraft]
}

type Auto<P> = Omit<P, 'value' | 'onChange' | 'onBlur'> & { value: string; onSave: (value: string) => void }

/** Text input that saves when you leave it. */
export function AutoInput({ value, onSave, ...rest }: Auto<InputHTMLAttributes<HTMLInputElement>>) {
  const [draft, setDraft] = useDraft(value)
  return (
    <Input
      {...rest}
      value={draft}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== value && onSave(draft)}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  )
}

export function AutoTextarea({ value, onSave, ...rest }: Auto<TextareaHTMLAttributes<HTMLTextAreaElement>>) {
  const [draft, setDraft] = useDraft(value)
  return <Textarea {...rest} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => draft !== value && onSave(draft)} />
}

/** Like Field, but safe around groups of buttons (a <label> would click the first one). */
export function Labeled({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <div className="mb-1.5 text-[12.5px] text-muted">{label}</div>
      {children}
    </div>
  )
}

/** Quiet heading above a block, with an optional action on the right. */
export function Heading({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2.5 flex h-8 items-center justify-between">
      <div className="text-[12.5px] text-muted">{children}</div>
      {action}
    </div>
  )
}

export const CRON_LABEL: Record<string, string> = {
  '0 * * * *': 'Hourly',
  '0 */3 * * *': 'Every 3h',
  '0 9 * * *': 'Daily',
  '0 9 * * 1': 'Weekly',
}

export function scheduleLabel(cron: string | null): string {
  return cron ? CRON_LABEL[cron] ?? cron : 'Manual'
}
