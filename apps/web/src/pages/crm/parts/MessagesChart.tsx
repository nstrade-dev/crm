import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import { compact, cx } from '@/lib/util'

type Series<K extends string> = readonly { key: K; label: string; color: string }[]
type DayOf<K extends string> = { day: string } & Record<K, number>

// Two categorical hues that stay distinguishable (also for colour-blind readers) on both the dark and light surface.
const SERIES = [
  { key: 'inbound', label: 'Inbound', color: '#338ced' },
  { key: 'outbound', label: 'Outbound', color: '#e76624' },
] as const

const HEIGHT = 260
const PAD = { top: 12, bottom: 28, left: 40 }
const LABEL_ROOM = 78
const SURFACE = 'var(--color-panel)'

const dayLabel = (day: string) => new Date(`${day}T00:00:00`).toLocaleDateString([], { day: 'numeric', month: 'short' })

/** Round the top of the axis up to a tidy number that splits into four. */
function niceMax(value: number): number {
  if (value <= 4) return 4
  const pow = 10 ** Math.floor(Math.log10(value))
  return [1, 2, 4, 5, 8, 10].map((m) => m * pow).find((m) => value <= m)!
}

export function LineKey({ color }: { color: string }) {
  return <span style={{ background: color }} className="inline-block h-0.5 w-3.5 shrink-0 rounded-full" />
}

/** Two lines per day (messages in and out, unless other series are given). Hover or use the arrow keys to read exact values. */
export function MessagesChart<K extends string = (typeof SERIES)[number]['key']>({ days, series = SERIES as unknown as Series<K>, label = 'Messages per day' }: {
  days: DayOf<NoInfer<K>>[]
  series?: Series<K>
  label?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState<number | null>(null)

  useEffect(() => {
    if (!box.current) return
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [])

  const n = days.length
  const innerH = HEIGHT - PAD.top - PAD.bottom
  const top = niceMax(Math.max(0, ...days.flatMap((d) => series.map((s) => d[s.key]))))
  const y = (v: number) => PAD.top + innerH - (v / top) * innerH

  // Name each line at its right end when the two ends are far enough apart; otherwise the legend carries it.
  const last = days[n - 1]
  const narrow = width < 480
  const labelsFit = last && !narrow && series.length === 2 ? Math.abs(y(last[series[0].key]) - y(last[series[1].key])) >= 15 : false
  const innerW = Math.max(0, width - PAD.left - (labelsFit ? LABEL_ROOM : 12))
  const x = (i: number) => PAD.left + (n > 1 ? (i * innerW) / (n - 1) : innerW / 2)
  const path = (key: K) => days.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d[key]).toFixed(1)}`).join('')
  const every = Math.ceil(n / (narrow ? 4 : 6))

  function onMove(e: PointerEvent<SVGSVGElement>) {
    const left = e.currentTarget.getBoundingClientRect().left
    const i = Math.round(((e.clientX - left - PAD.left) / Math.max(1, innerW)) * (n - 1))
    setHover(Math.max(0, Math.min(n - 1, i)))
  }
  function onKey(e: KeyboardEvent) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    setHover((h) => Math.max(0, Math.min(n - 1, (h ?? n - 1) + (e.key === 'ArrowLeft' ? -1 : 1))))
  }

  return (
    <div>
      <div className="mb-3 flex items-center gap-5 text-[12.5px] text-muted">
        {series.map((s) => <span key={s.key} className="flex items-center gap-2"><LineKey color={s.color} />{s.label}</span>)}
      </div>

      <div ref={box} className="relative">
        {width > 0 && n > 0 && (
          <svg
            width={width}
            height={HEIGHT}
            role="img"
            aria-label={label}
            tabIndex={0}
            onPointerMove={onMove}
            onPointerLeave={() => setHover(null)}
            onFocus={() => setHover((h) => h ?? n - 1)}
            onBlur={() => setHover(null)}
            onKeyDown={onKey}
            className="block touch-pan-y rounded-lg outline-none focus-visible:ring-1 focus-visible:ring-line-strong"
          >
            {[0, 1, 2, 3, 4].map((t) => {
              const value = (top / 4) * t
              return (
                <g key={t}>
                  <line x1={PAD.left} x2={PAD.left + innerW} y1={y(value)} y2={y(value)} stroke="var(--color-ink)" strokeOpacity={t === 0 ? 0.16 : 0.06} />
                  <text x={PAD.left - 10} y={y(value) + 4} textAnchor="end" className="fill-faint text-[11px] tabular-nums">{compact(value)}</text>
                </g>
              )
            })}
            {days.map((d, i) => i % every === 0 && (
              <text key={d.day} x={x(i)} y={HEIGHT - 6} textAnchor={i === 0 ? 'start' : 'middle'} className="fill-faint text-[11px]">{dayLabel(d.day)}</text>
            ))}

            {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={PAD.top + innerH} stroke="var(--color-ink)" strokeOpacity={0.22} />}

            {series.map((s) => (
              <g key={s.key}>
                <path d={path(s.key)} fill="none" stroke={s.color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
                <circle cx={x(hover ?? n - 1)} cy={y(days[hover ?? n - 1][s.key])} r={4.5} fill={s.color} stroke={SURFACE} strokeWidth={2} />
                {labelsFit && <text x={x(n - 1) + 12} y={y(last[s.key]) + 4} className="fill-muted text-[12px]">{s.label}</text>}
              </g>
            ))}
          </svg>
        )}

        {hover !== null && days[hover] && (
          <div
            style={x(hover) > width / 2 ? { right: width - x(hover) + 14 } : { left: x(hover) + 14 }}
            className="pointer-events-none absolute top-2 min-w-36 rounded-2xl border border-line-strong bg-overlay px-3.5 py-2.5 shadow-2xl"
          >
            <div className="mb-1.5 text-[12px] text-muted">{dayLabel(days[hover].day)}</div>
            {series.map((s) => (
              <div key={s.key} className="flex items-center gap-2 text-[13px]">
                <LineKey color={s.color} />
                <span className="font-medium tabular-nums">{days[hover][s.key]}</span>
                <span className="text-muted">{s.label}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* The same numbers as a table for screen readers. Wrapped, because a table ignores the size limits that hide it. */}
      <div className="sr-only">
      <table>
        <caption>{label}</caption>
        <thead><tr><th>Day</th>{series.map((s) => <th key={s.key}>{s.label}</th>)}</tr></thead>
        <tbody>{days.map((d) => <tr key={d.day}><td>{d.day}</td>{series.map((s) => <td key={s.key}>{d[s.key]}</td>)}</tr>)}</tbody>
      </table>
      </div>
    </div>
  )
}
