// The daily report message: a template with {{variables}} filled in from one day's chats, ready to copy into WhatsApp.

export interface ReportChat {
  messages_in: number
  new_topic: boolean
  closed: boolean
  tags: string[]
}
export interface ReportDay {
  day: string // YYYY-MM-DD
  tickets: number
  chats: ReportChat[]
}
export interface ReportTag {
  id: string
  name: string
  group?: string | null
}

const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
const WEEKDAYS = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu']

/** The variables a template can use, grouped for the helper next to the editor. */
export const VARIABLES: { name: string; label: string; kind: 'date' | 'number'; meaning: string }[] = [
  { name: 'date', label: 'Date', kind: 'date', meaning: '16 Desember 2026' },
  { name: 'date_short', label: 'Short date', kind: 'date', meaning: '16/12/2026' },
  { name: 'weekday', label: 'Weekday', kind: 'date', meaning: 'Rabu' },
  { name: 'day', label: 'Day', kind: 'date', meaning: '16' },
  { name: 'month', label: 'Month', kind: 'date', meaning: 'Desember' },
  { name: 'month_number', label: 'Month number', kind: 'date', meaning: '12' },
  { name: 'year', label: 'Year', kind: 'date', meaning: '2026' },
  { name: 'total_chats', label: 'Total chats', kind: 'number', meaning: 'chats where the customer wrote that day' },
  { name: 'new_chats', label: 'New topics', kind: 'number', meaning: 'of those, new topics' },
  { name: 'continued_chats', label: 'Continued', kind: 'number', meaning: 'of those, continued from an earlier day' },
  { name: 'closed_chats', label: 'Closed', kind: 'number', meaning: 'chats closed that day' },
  { name: 'messages_in', label: 'Messages in', kind: 'number', meaning: 'messages customers sent' },
  { name: 'new_tickets', label: 'New tickets', kind: 'number', meaning: 'tickets created' },
]

const norm = (s: string) => s.trim().toLowerCase()

/** "NDA", or "Source: Instagram" for a tag inside a group. A plain name matches that name in any group. */
function tagIds(term: string, tags: ReportTag[]): string[] | null {
  const grouped = /^([^:]+):(.+)$/.exec(term)
  const [, group = '', name = ''] = grouped ?? []
  const hits = grouped
    ? tags.filter((t) => norm(t.group ?? '') === norm(group) && norm(t.name) === norm(name))
    : tags.filter((t) => norm(t.name) === norm(term))
  return hits.length ? hits.map((t) => t.id) : null
}

function parts(day: string) {
  const [y = 1970, m = 1, d = 1] = day.split('-').map(Number)
  const date = new Date(Date.UTC(y, m - 1, d))
  const month = MONTHS[m - 1] ?? ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return {
    date: `${d} ${month} ${y}`,
    date_short: `${pad(d)}/${pad(m)}/${y}`,
    weekday: WEEKDAYS[date.getUTCDay()] ?? '',
    day: String(d),
    month,
    month_number: String(m),
    year: String(y),
  }
}

/** Fills the template. Variables it does not recognise are left as they are and listed in `unknown`. */
export function renderReport(template: string, data: ReportDay, tags: ReportTag[]): { text: string; unknown: string[] } {
  const unknown: string[] = []
  const inbound = data.chats.filter((c) => c.messages_in > 0)
  const values: Record<string, number | string> = {
    ...parts(data.day),
    total_chats: inbound.length,
    new_chats: inbound.filter((c) => c.new_topic).length,
    continued_chats: inbound.filter((c) => !c.new_topic).length,
    closed_chats: data.chats.filter((c) => c.closed).length,
    messages_in: data.chats.reduce((n, c) => n + c.messages_in, 0),
    new_tickets: data.tickets,
  }

  const text = template.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (whole, raw: string) => {
    const name = raw.trim()
    const tagExpr = /^tag\s*:(.+)$/i.exec(name)?.[1]
    if (tagExpr) {
      const groups = tagExpr.split('+').map((t) => t.trim()).filter(Boolean).map((t) => tagIds(t, tags))
      if (!groups.length || groups.some((g) => g === null)) {
        unknown.push(name)
        return whole
      }
      // A chat counts when it has, for every term, at least one matching tag.
      return String(data.chats.filter((c) => groups.every((ids) => ids!.some((id) => c.tags.includes(id)))).length)
    }
    const key = name.toLowerCase()
    if (key in values) return String(values[key])
    unknown.push(name)
    return whole
  })
  return { text, unknown }
}

/** Every tag the template counts, e.g. NDA, Interest and pindah ib for "{{tag:NDA+pindah ib}} … {{tag:Interest}}". */
export function reportTagIds(template: string, tags: ReportTag[]): string[] {
  const ids = new Set<string>()
  for (const [, expr = ''] of template.matchAll(/\{\{\s*tag\s*:([^{}]+?)\s*\}\}/gi)) {
    for (const term of expr.split('+').map((t) => t.trim()).filter(Boolean)) tagIds(term, tags)?.forEach((id) => ids.add(id))
  }
  return [...ids]
}

/**
 * Chats the customer wrote in that the report does not count anywhere: none of the template's tags.
 * Without any tag in the template, chats with no tag at all.
 */
export function untaggedChats<T extends ReportChat>(chats: T[], counted: string[]): T[] {
  return chats.filter((c) => c.messages_in > 0 && (counted.length ? !c.tags.some((id) => counted.includes(id)) : c.tags.length === 0))
}
