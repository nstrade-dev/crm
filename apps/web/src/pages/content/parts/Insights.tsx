import { useState } from 'react'
import { Ellipsis, Pencil, Play, Plus, Trash2 } from 'lucide-react'
import { runJob, sb, useQ } from '@/lib/data'
import { toast } from '@/lib/toast'
import type { Analysis, Project, Report } from '@/lib/types'
import { fullTime } from '@/lib/util'
import { Button, Card, Confirm, Field, Input, Menu, MenuItem, Modal, Row, Rows, Segmented, Sheet, Textarea, Toggle } from '@/ui'
import { Heading, Labeled, scheduleLabel, write } from './kit'
import { Markdown } from './Markdown'

type Preset = 'manual' | 'daily' | 'weekly' | 'custom'
const PRESET_CRON: Record<Exclude<Preset, 'custom'>, string | null> = { manual: null, daily: '0 9 * * *', weekly: '0 9 * * 1' }
const presetOf = (cron: string | null): Preset => (cron === null ? 'manual' : cron === PRESET_CRON.daily ? 'daily' : cron === PRESET_CRON.weekly ? 'weekly' : 'custom')

/** Analyses on the left, the reports they produce on the right. Without a project it works across every brand. */
export function Insights({ project }: { project?: Project }) {
  const scope = project?.id ?? null
  const [editing, setEditing] = useState<Analysis | 'new' | null>(null)
  const [running, setRunning] = useState<string[]>([])
  const [reportId, setReportId] = useState<string | null>(null)
  const [removing, setRemoving] = useState<{ table: 'analyses' | 'reports'; id: string } | null>(null)

  const analyses = useQ<Analysis[]>(['analyses', scope], () => {
    const q = sb.from('analyses').select()
    return (scope ? q.eq('project_id', scope) : q.is('project_id', null)).order('created_at')
  })
  const reports = useQ<Report[]>(['reports', scope], () => {
    const q = sb.from('reports').select()
    return (scope ? q.eq('project_id', scope) : q.is('project_id', null)).order('created_at', { ascending: false }).limit(60)
  })
  const report = reports.data?.find((r) => r.id === reportId)

  async function runNow(a: Analysis) {
    setRunning((ids) => [...ids, a.id])
    try {
      await runJob('analysis.run', { analysis_id: a.id }, 20 * 60 * 1000)
      toast('Report ready', 'ok')
    } catch (e) {
      toast((e as Error).message)
    }
    setRunning((ids) => ids.filter((id) => id !== a.id))
  }

  return (
    <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <section>
        <Heading action={<Button size="sm" icon={Plus} onClick={() => setEditing('new')}>New</Button>}>Analyses</Heading>
        <Card>
          <Rows>
            {analyses.data?.map((a) => (
              <Row key={a.id} onClick={() => setEditing(a)} className="first:rounded-t-3xl last:rounded-b-3xl">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{a.name}</div>
                  <div className="text-[12.5px] text-muted">{scheduleLabel(a.schedule)}</div>
                </div>
                <Button size="sm" icon={Play} busy={running.includes(a.id)} onClick={(e) => { e.stopPropagation(); runNow(a) }}>Run</Button>
                <Toggle on={a.enabled} onChange={(enabled) => write(sb.from('analyses').update({ enabled }).eq('id', a.id), 'analyses')} />
                <Menu trigger={<Button variant="ghost" size="sm" icon={Ellipsis} />}>
                  {(close) => (
                    <>
                      <MenuItem icon={Pencil} onClick={() => { close(); setEditing(a) }}>Edit</MenuItem>
                      <MenuItem icon={Trash2} danger onClick={() => { close(); setRemoving({ table: 'analyses', id: a.id }) }}>Delete</MenuItem>
                    </>
                  )}
                </Menu>
              </Row>
            ))}
            {analyses.data?.length === 0 && <Row className="text-muted">No analyses yet</Row>}
          </Rows>
        </Card>
      </section>

      <section>
        <Heading>Reports</Heading>
        <Card>
          <Rows>
            {reports.data?.map((r) => (
              <Row key={r.id} onClick={() => setReportId(r.id)} className="first:rounded-t-3xl last:rounded-b-3xl">
                <div className="min-w-0 flex-1 truncate font-medium">{r.title}</div>
                <span className="text-[12.5px] whitespace-nowrap text-muted">{fullTime(r.created_at)}</span>
                <Menu trigger={<Button variant="ghost" size="sm" icon={Ellipsis} />}>
                  {(close) => <MenuItem icon={Trash2} danger onClick={() => { close(); setRemoving({ table: 'reports', id: r.id }) }}>Delete</MenuItem>}
                </Menu>
              </Row>
            ))}
            {reports.data?.length === 0 && <Row className="text-muted">No reports yet</Row>}
          </Rows>
        </Card>
      </section>

      {editing && <AnalysisModal analysis={editing === 'new' ? null : editing} projectId={scope} onClose={() => setEditing(null)} />}
      {report && (
        <Sheet width={720} title={report.title} onClose={() => setReportId(null)}>
          <div className="text-[12.5px] text-muted">{fullTime(report.created_at)}</div>
          <Markdown text={report.body} />
        </Sheet>
      )}
      {removing && (
        <Confirm
          title={removing.table === 'analyses' ? 'Delete this analysis?' : 'Delete this report?'}
          onClose={() => setRemoving(null)}
          onConfirm={async () => { await write(sb.from(removing.table).delete().eq('id', removing.id), removing.table) }}
        />
      )}
    </div>
  )
}

function AnalysisModal({ analysis, projectId, onClose }: { analysis: Analysis | null; projectId: string | null; onClose: () => void }) {
  const [name, setName] = useState(analysis?.name ?? '')
  const [instruction, setInstruction] = useState(analysis?.instruction ?? '')
  const [preset, setPreset] = useState<Preset>(presetOf(analysis?.schedule ?? null))
  const [cron, setCron] = useState(analysis?.schedule ?? '')
  const [apply, setApply] = useState(analysis?.apply_learnings ?? true)
  const [busy, setBusy] = useState(false)
  const schedule = preset === 'custom' ? cron.trim() || null : PRESET_CRON[preset]

  async function save() {
    setBusy(true)
    const values = { name: name.trim(), instruction: instruction.trim(), schedule, apply_learnings: apply }
    await write(analysis ? sb.from('analyses').update(values).eq('id', analysis.id) : sb.from('analyses').insert({ ...values, project_id: projectId }), 'analyses')
    onClose()
  }

  return (
    <Modal title={analysis ? 'Analysis' : 'New analysis'} onClose={onClose} footer={<Button variant="primary" busy={busy} disabled={!name.trim()} onClick={save}>Save</Button>}>
      <Field label="Name"><Input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label="What to look at"><Textarea value={instruction} onChange={(e) => setInstruction(e.target.value)} className="min-h-32" /></Field>
      <Labeled label="Schedule">
        <div className="flex gap-2">
          <Segmented value={preset} onChange={setPreset} options={[{ value: 'manual', label: 'Manual' }, { value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }, { value: 'custom', label: 'Custom' }]} />
          {preset === 'custom' && <Input placeholder="0 9 * * 1-5" value={cron} onChange={(e) => setCron(e.target.value)} className="!h-9 font-mono text-[13px]" />}
        </div>
      </Labeled>
      {projectId && (
        <div className="flex items-center justify-between pt-1">
          <span>Apply learnings to future content</span>
          <Toggle on={apply} onChange={setApply} />
        </div>
      )}
    </Modal>
  )
}
