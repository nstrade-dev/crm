import { useState } from 'react'
import { sb, useQ } from '@/lib/data'
import { cx } from '@/lib/util'
import { Spinner } from '@/ui'
import { AutoTextarea, write } from '../content/parts/kit'

const KEY = 'agent.instruction'

/** The general instruction that sits on top of every brand. */
export function Instructions() {
  const [saved, setSaved] = useState(false)
  const setting = useQ<{ value: unknown } | null>(['settings', KEY], () => sb.from('settings').select('value').eq('key', KEY).maybeSingle())

  async function save(value: string) {
    const ok = await write(sb.from('settings').upsert({ key: KEY, value, updated_at: new Date().toISOString() }).select('key'), 'settings')
    if (!ok) return
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  if (setting.isLoading) return <Spinner />

  return (
    <div className="max-w-[920px]">
      <AutoTextarea
        aria-label="General instructions"
        placeholder="Rules every brand and every agent should follow"
        value={typeof setting.data?.value === 'string' ? setting.data.value : ''}
        onSave={save}
        className="min-h-[62vh]"
      />
      <div className={cx('mt-2 text-right text-[12.5px] text-muted transition-opacity', saved ? 'opacity-100' : 'opacity-0')}>Saved</div>
    </div>
  )
}
