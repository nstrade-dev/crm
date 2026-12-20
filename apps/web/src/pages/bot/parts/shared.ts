import { sb, useQ } from '@/lib/data'
import type { EngineStatus, ReactionAccount, ReactionEvent, ReactionSummary, ReactionTarget } from '@/lib/types'

export const API_ID = 'telegram.api_id'
export const API_HASH = 'telegram.api_hash'

// Telegram's free reactions, exactly as Telegram spells them (some without the emoji variation mark).
// Replaced by the live list once the Reactor has fetched it (settings → reaction.emoji).
const FALLBACK = [
  '👍', '👎', '\u2764', '🔥', '🥰', '👏', '😁', '🤔', '🤯', '😱', '🤬', '😢', '🎉', '🤩', '🤮', '💩', '🙏', '👌', '\u{1F54A}', '🤡',
  '🥱', '🥴', '😍', '🐳', '\u2764\u200D\u{1F525}', '🌚', '🌭', '💯', '🤣', '\u26A1', '🍌', '🏆', '💔', '🤨', '😐', '🍓', '🍾', '💋', '🖕', '😈',
  '😴', '😭', '🤓', '👻', '\u{1F468}\u200D\u{1F4BB}', '👀', '🎃', '🙈', '😇', '😨', '🤝', '\u270D', '🤗', '🫡', '🎅', '🎄', '\u2603', '💅', '🤪', '🗿',
  '🆒', '💘', '🙉', '🦄', '😘', '💊', '🙊', '😎', '👾', '\u{1F937}\u200D\u2642', '🤷', '\u{1F937}\u200D\u2640', '😡',
]

/** Shows an emoji in colour even where Telegram leaves out the variation mark (❤ → ❤️). Only for display. */
export const show = (emoji: string) => emoji.replace(/([\u2600-\u27BF\u{1F54A}])(?!\uFE0F)/gu, '$1\uFE0F')

/** The reactions a normal (non-Premium) account can send. */
export function useEmoji(): string[] {
  const { data } = useQ<{ value: unknown } | null>(['settings', 'reaction.emoji'], () => sb.from('settings').select('value').eq('key', 'reaction.emoji').maybeSingle())
  const list = Array.isArray(data?.value) ? (data.value as { emoji: string; premium: boolean }[]).filter((r) => !r.premium).map((r) => r.emoji) : []
  return list.length ? list : FALLBACK
}

/** Is the Reactor service running on the VPS? It checks in every 15 seconds. */
export function useReactor() {
  const { data, isLoading } = useQ<EngineStatus | null>(['engine_status', 'reactor'], () => sb.from('engine_status').select().eq('id', 'reactor').maybeSingle(), { refetchInterval: 30_000 })
  const online = Boolean(data && Date.now() - new Date(data.heartbeat_at).getTime() < 60_000)
  return { online, loading: isLoading, host: data?.host ?? null }
}

export function useKeys() {
  const { data, isLoading } = useQ<string[]>(['secrets', 'keys'], () => sb.rpc('secret_keys'))
  return { ready: Boolean(data?.includes(API_ID) && data.includes(API_HASH)), loading: isLoading }
}

export const useAccounts = () =>
  useQ<ReactionAccount[]>(['reaction_accounts'], () => sb.from('reaction_accounts').select().order('position').order('created_at'))

export const useTargets = () =>
  useQ<ReactionTarget[]>(['reaction_targets'], () => sb.from('reaction_targets').select().order('created_at'))

export const useEvents = (problems: boolean) =>
  useQ<ReactionEvent[]>(['reaction_events', problems], () => {
    const q = sb.from('reaction_events').select().order('created_at', { ascending: false }).limit(150)
    return problems ? q.neq('status', 'ok') : q
  })

const startOfToday = () => {
  const d = new Date()
  d.setHours(0, 0, 0, 0)
  return d.toISOString()
}

export const useSummary = () =>
  useQ<ReactionSummary>(['reaction_events', 'summary'], () => sb.rpc('reaction_summary', { since: startOfToday() }))

export const accountName = (a: Pick<ReactionAccount, 'label' | 'name' | 'username' | 'phone'>) =>
  a.label || a.name || (a.username ? `@${a.username}` : a.phone) || 'Account'

export const STATUS: Record<ReactionAccount['status'], { tone: 'green' | 'amber' | 'red' | 'gray'; text: string }> = {
  login: { tone: 'gray', text: 'Needs login' },
  connecting: { tone: 'amber', text: 'Connecting' },
  online: { tone: 'green', text: 'Online' },
  offline: { tone: 'gray', text: 'Offline' },
  error: { tone: 'red', text: 'Problem' },
  logged_out: { tone: 'red', text: 'Logged out' },
}
