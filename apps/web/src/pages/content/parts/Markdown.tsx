import type { ReactNode } from 'react'

/** Renders report text as React elements (no raw HTML is ever injected). */
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = []
  const pattern = /\*\*([^*]+)\*\*|`([^`]+)`|\*([^*\n]+)\*|\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g
  let last = 0
  for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
    if (m.index > last) out.push(text.slice(last, m.index))
    if (m[1] != null) out.push(<strong key={m.index} className="font-medium text-fg">{inline(m[1])}</strong>)
    else if (m[2] != null) out.push(<code key={m.index} className="rounded-md bg-ink/[0.08] px-1.5 py-0.5 text-[12.5px]">{m[2]}</code>)
    else if (m[3] != null) out.push(<em key={m.index}>{inline(m[3])}</em>)
    else out.push(<a key={m.index} href={m[5]} target="_blank" rel="noreferrer" className="text-fg underline decoration-line-strong underline-offset-4">{m[4]}</a>)
    last = pattern.lastIndex
  }
  if (last < text.length) out.push(text.slice(last))
  return out
}

const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
const cells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim())
const startsBlock = (line: string) => /^(#{1,6}\s|```|>|\|)/.test(line) || LIST.test(line) || /^(-{3,}|\*{3,})\s*$/.test(line)

export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r/g, '').split('\n')
  const blocks: ReactNode[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]
    const key = i

    if (!line.trim()) { i++; continue }

    if (line.startsWith('```')) {
      const code: string[] = []
      for (i++; i < lines.length && !lines[i].startsWith('```'); i++) code.push(lines[i])
      i++
      blocks.push(<pre key={key} className="overflow-x-auto rounded-2xl border border-line bg-ink/[0.03] p-4 text-[12.5px] leading-relaxed">{code.join('\n')}</pre>)
      continue
    }

    const heading = /^(#{1,6})\s+(.*)$/.exec(line)
    if (heading) {
      const size = heading[1].length === 1 ? 'text-[19px] tracking-[-0.02em]' : heading[1].length === 2 ? 'text-[16px] tracking-[-0.015em]' : 'text-[14px]'
      blocks.push(<div key={key} role="heading" className={`pt-2 font-medium text-fg ${size}`}>{inline(heading[2])}</div>)
      i++
      continue
    }

    if (/^(-{3,}|\*{3,})\s*$/.test(line)) {
      blocks.push(<hr key={key} className="border-line" />)
      i++
      continue
    }

    if (line.trim().startsWith('|') && /^\s*\|?[\s:|-]*-{2,}[\s:|-]*$/.test(lines[i + 1] ?? '')) {
      const head = cells(line)
      const body: string[][] = []
      for (i += 2; i < lines.length && lines[i].includes('|'); i++) body.push(cells(lines[i]))
      blocks.push(
        <div key={key} className="overflow-x-auto rounded-2xl border border-line">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-line text-muted">{head.map((c, n) => <th key={n} className="px-3.5 py-2.5 font-normal">{inline(c)}</th>)}</tr>
            </thead>
            <tbody className="divide-y divide-line">
              {body.map((row, r) => <tr key={r}>{row.map((c, n) => <td key={n} className="px-3.5 py-2.5 align-top">{inline(c)}</td>)}</tr>)}
            </tbody>
          </table>
        </div>,
      )
      continue
    }

    if (LIST.test(line)) {
      const items: { depth: number; marker: string; text: string }[] = []
      for (; i < lines.length; i++) {
        const m = LIST.exec(lines[i])
        if (m) items.push({ depth: Math.floor(m[1].length / 2), marker: /\d/.test(m[2]) ? m[2].replace(')', '.') : '•', text: m[3] })
        else if (lines[i].trim() && /^\s+/.test(lines[i]) && items.length) items[items.length - 1].text += ' ' + lines[i].trim()
        else break
      }
      blocks.push(
        <div key={key} className="space-y-1.5">
          {items.map((item, n) => (
            <div key={n} className="flex gap-2.5" style={{ paddingLeft: item.depth * 18 }}>
              <span className="w-4 shrink-0 text-right text-muted tabular-nums">{item.marker}</span>
              <span className="min-w-0">{inline(item.text)}</span>
            </div>
          ))}
        </div>,
      )
      continue
    }

    if (line.startsWith('>')) {
      const quote: string[] = []
      for (; i < lines.length && lines[i].startsWith('>'); i++) quote.push(lines[i].replace(/^>\s?/, ''))
      blocks.push(<div key={key} className="border-l border-line-strong pl-4 text-muted">{inline(quote.join(' '))}</div>)
      continue
    }

    const paragraph: string[] = []
    for (; i < lines.length && lines[i].trim() && (paragraph.length === 0 || !startsBlock(lines[i])); i++) paragraph.push(lines[i].trim())
    blocks.push(<p key={key}>{inline(paragraph.join(' '))}</p>)
  }

  return <div className="space-y-3.5 text-[14px] leading-relaxed text-fg/85">{blocks}</div>
}
