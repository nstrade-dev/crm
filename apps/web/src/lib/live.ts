// How a live database change reaches what is already on screen.
// By default a change reloads every query that reads that table. A query that opts in with `meta: { live }` is
// patched in place instead: a new message is appended, a chat that moved is updated where it sits. That is what
// keeps the inbox instant when messages pour in, instead of every open tab reloading its lists on every message.

type Row = Record<string, unknown> & { id?: unknown }

export interface Live<R = Row> {
  /** Would this row of the query's main table be in it? Rows that stop fitting are dropped, rows that start fitting are added. */
  belongs?: (row: R) => boolean
  /** Rows of the main table arrive complete (nothing joined in), so a new one can be added without asking the database. */
  complete?: boolean
  /** The order to keep after adding or updating a row. */
  order?: (a: R, b: R) => number
}

export interface DbChange {
  table: string
  eventType: 'INSERT' | 'UPDATE' | 'DELETE'
  new: Row
  old: Row
}

export const SKIP = 'skip'
export const REFETCH = 'refetch'
export type Outcome = typeof SKIP | typeof REFETCH | { data: unknown }

const BARE_TIME = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d(?:\.\d+)?)(Z|[+-]\d\d(?::?\d\d)?)?$/

/** Live changes may spell times differently from normal reads ("2026-01-02 03:04:05+00"); make them the same. */
function normalize(row: Row): Row {
  const out: Row = { ...row }
  for (const [k, v] of Object.entries(out)) {
    if (!k.endsWith('_at') || typeof v !== 'string') continue
    const m = BARE_TIME.exec(v)
    if (!m) continue
    const zone = !m[3] || m[3] === 'Z' ? '+00:00' : m[3].length === 3 ? `${m[3]}:00` : m[3].includes(':') ? m[3] : `${m[3].slice(0, 3)}:${m[3].slice(3)}`
    out[k] = `${m[1]}T${m[2]}${zone}`
  }
  return out
}

/** Merges the row into any object with its id, however deep (a chat's contact, a contact's tags). */
function patchDeep(value: unknown, row: Row, depth = 0): [unknown, boolean] {
  if (depth > 4 || value === null || typeof value !== 'object') return [value, false]
  if (Array.isArray(value)) {
    let found = false
    const next = value.map((v) => {
      const [p, f] = patchDeep(v, row, depth + 1)
      found ||= f
      return p
    })
    return found ? [next, true] : [value, false]
  }
  const obj = value as Row
  if (obj.id === row.id) return [{ ...obj, ...row }, true]
  let found = false
  const next: Row = { ...obj }
  for (const [k, v] of Object.entries(obj)) {
    const [p, f] = patchDeep(v, row, depth + 1)
    if (f) {
      next[k] = p
      found = true
    }
  }
  return found ? [next, true] : [value, false]
}

/**
 * What one database change means for one cached query. The first part of the query key names the tables it reads,
 * joined with "+", main table first: ['conversations+contacts', ...].
 */
export function applyChange(key: readonly unknown[], data: unknown, live: Live | undefined, change: DbChange): Outcome {
  if (typeof key[0] !== 'string') return SKIP
  const tables = key[0].split('+')
  if (!tables.includes(change.table)) return SKIP
  if (!live || data === undefined || data === null) return REFETCH

  const row = normalize(change.eventType === 'DELETE' ? change.old : change.new)
  if (row.id === undefined || row.id === null) return REFETCH

  if (tables[0] !== change.table) {
    // A joined table (a chat's contact): patch it where it appears. New or removed joined rows need the database.
    if (change.eventType !== 'UPDATE') return REFETCH
    const [next, found] = patchDeep(data, row)
    return found ? { data: next } : SKIP
  }

  const belongs = live.belongs ?? (() => true)
  if (!Array.isArray(data)) {
    const one = data as Row
    if (one.id !== row.id) return SKIP
    return change.eventType === 'DELETE' ? REFETCH : { data: { ...one, ...row } }
  }

  const list = data as Row[]
  const i = list.findIndex((r) => r.id === row.id)
  const sorted = (rows: Row[]) => (live.order ? [...rows].sort(live.order) : rows)
  if (change.eventType === 'DELETE') return i < 0 ? SKIP : { data: list.filter((_, j) => j !== i) }
  if (i >= 0) {
    const merged = { ...list[i], ...row }
    if (!belongs(merged)) return { data: list.filter((_, j) => j !== i) }
    return { data: sorted(list.map((r, j) => (j === i ? merged : r))) }
  }
  if (!belongs(row)) return SKIP
  return live.complete ? { data: sorted([...list, row]) } : REFETCH
}
