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

/** The variables a template can use, for the helper list next to the editor. */
export const VARIABLES: { name: string; meaning: string }[] = [
  { name: 'date', meaning: 'the date, e.g. 16 Desember 2026' },
  { name: 'weekday', meaning: 'the day of the week, e.g. Rabu' },
  { name: 'total_chats', meaning: 'chats where the customer wrote that day' },
  { name: 'new_chats', meaning: 'of those, new topics' },
  { name: 'continued_chats', meaning: 'of those, continued from an earlier day' },
  { name: 'closed_chats', meaning: 'chats closed that day' },
  { name: 'messages_in', meaning: 'messages customers sent' },
  { name: 'new_tickets', meaning: 'tickets created' },
  { name: 'tag:NAME', meaning: 'chats with that tag (stage tags: marked that day)' },
  { name: 'tag:NAME+NAME', meaning: 'chats with all of those tags' },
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
  return { date: `${d} ${MONTHS[m - 1] ?? ''} ${y}`, weekday: WEEKDAYS[date.getUTCDay()] ?? '' }
}

/** Fills the template. Variables it does not recognise are left as they are and listed in `unknown`. */
export function renderReport(template: string, data: ReportDay, tags: ReportTag[]): { text: string; unknown: string[] } {
  const unknown: string[] = []
  const inbound = data.chats.filter((c) => c.messages_in > 0)
  const { date, weekday } = parts(data.day)
  const values: Record<string, number | string> = {
    date,
    weekday,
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
