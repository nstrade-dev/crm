// Mirrors supabase/migrations

export type Role = 'owner' | 'admin' | 'agent' | 'creator'
export type Backend = 'claude_code' | 'opencode' | 'antigravity' | 'openrouter'
export type AiMode = 'off' | 'suggest' | 'auto'
export type Platform = 'instagram' | 'tiktok' | 'youtube' | 'x' | 'threads'
export type Format = 'reel' | 'image' | 'carousel' | 'post' | 'thread' | 'video'
export type ContentStatus = 'idea' | 'generating' | 'ready' | 'scheduled' | 'published' | 'failed'

export interface Profile { id: string; email: string; name: string; role: Role; active: boolean; created_at: string }

export interface AiRoute { service: string; label: string; area: string; backend: Backend; model: string; position: number }
export interface BackendInfo { installed: boolean; version?: string; models: string[] }
export interface EngineStatus { id: string; heartbeat_at: string; version: string | null; host: string | null; backends: Partial<Record<Backend, BackendInfo>> }
export interface Job<R = unknown> { id: string; type: string; payload: Record<string, unknown>; status: 'queued' | 'running' | 'done' | 'failed'; result: R | null; error: string | null; created_at: string; finished_at: string | null }

export interface Bot {
  id: string; name: string; username: string | null; telegram_id: number | null; enabled: boolean
  status: 'offline' | 'online' | 'error'; status_detail: string | null
  description: string; about: string; commands: { command: string; description: string }[]; ai_mode: AiMode; created_at: string
}
export interface Folder { id: string; name: string; position: number }
/** `on_messages`: a plain tag marked on a message ("New Leads"), counted on the day that message came in. */
export interface Tag { id: string; name: string; color: string; group_id: string | null; position: number; on_messages?: boolean }
/** "Source", "Stage": a set of tags. `single`: one value per customer. `on_messages`: offered when right-clicking a message. */
export interface TagGroup { id: string; name: string; color: string; single: boolean; on_messages: boolean; position: number }
/** `title`/`note`: on a close mark, what the topic that ended there was about. */
export interface ChatMark { id: string; conversation_id: string; message_id: string; kind: 'close' | 'reopen' | 'tag'; tag_id: string | null; created_by: string | null; created_at: string; title?: string | null; note?: string | null }
/** A ready-made topic title, offered when resolving a chat. */
export interface TopicTemplate { id: string; title: string; position: number }
export interface SourceCode { id: string; code: string; tag_ids: string[]; note: string; created_at: string }
/** One chat on one day, from the day_report / chat_days functions. */
export interface DayChat {
  conversation_id: string; contact: { id: string; name: string; username: string | null }; bot_id: string
  status: Conversation['status']; assignee_id: string | null; link_id: string | null
  messages_in: number; messages_out: number; first_at: string | null; last_at: string | null
  new_topic: boolean; closed: boolean; agents: string[]; tags: string[]
  marks: { kind: ChatMark['kind']; tag_id: string | null; message_id: string; at: string; by: string | null }[]
}
export interface DayReport { day: string; tickets: number; chats: DayChat[] }
export interface CalendarDay { day: string; chats: number; new_topics: number; closed: number; messages_in: number; tickets: number; tags: Record<string, number> }
/** A step every customer is in (Leads → … → Buy product). The first by position is where new customers start. */
export interface Phase { id: string; name: string; color: string; position: number; created_at: string }
/** `unchecked`: customers whose phase no teammate has set or confirmed yet. */
export interface PhaseCount { phase_id: string; contacts: number; unchecked: number }
export interface Contact {
  id: string; telegram_id: number | null; username: string | null; name: string; phone: string | null; language: string | null
  folder_id: string | null; blocked: boolean; created_at: string; last_seen_at: string | null
  phase_id: string; phase_at: string | null; phase_by: string | null; birthday: string | null
  tags?: Tag[]
}
export interface ContactNote { id: string; contact_id: string; author_id: string | null; body: string; created_at: string }
export interface Conversation {
  id: string; bot_id: string; contact_id: string; chat_id: number; business_connection_id: string | null
  status: 'open' | 'pending' | 'closed'; assignee_id: string | null; ai_mode: AiMode | null; unread: number
  last_message_at: string; last_message_preview: string; last_inbound_at: string | null; last_outbound_at: string | null
  ai_draft: string | null; summary: string | null; summary_at: string | null; created_at: string
  handler: 'bot' | 'ai' | 'team'
  contact?: Contact; bot?: Pick<Bot, 'id' | 'name' | 'ai_mode'>
}
export interface Media { type: string; path?: string; name?: string }
export interface Message {
  id: string; conversation_id: string; direction: 'in' | 'out'; sender_type: 'contact' | 'agent' | 'bot' | 'ai' | 'system'
  sender_id: string | null; text: string; media: Media | null; buttons: { text: string; url?: string }[][] | null
  status: 'pending' | 'sent' | 'failed' | 'received'; error: string | null; created_at: string
}
export interface Template { id: string; shortcut: string; body: string; created_at: string }
export interface Ticket {
  id: string; number: number; title: string; description: string
  status: 'open' | 'in_progress' | 'waiting' | 'resolved'; priority: 'low' | 'normal' | 'high' | 'urgent'
  contact_id: string | null; conversation_id: string | null; assignee_id: string | null; created_at: string; resolved_at: string | null
  contact?: Pick<Contact, 'id' | 'name' | 'username'> | null
}
export type FlowTrigger = { type: 'command' | 'keyword' | 'first_message' | 'any_message'; value?: string }
export type FlowStep =
  | { type: 'message'; text: string; buttons?: { text: string; url?: string }[][] }
  | { type: 'tag'; tag: string }
  | { type: 'assign'; profile_id: string }
  | { type: 'ticket'; title: string }
  | { type: 'ai_reply' }
  | { type: 'handoff' }
  | { type: 'wait'; seconds: number }
export interface Flow { id: string; name: string; bot_id: string | null; enabled: boolean; trigger: FlowTrigger; steps: FlowStep[]; position: number; created_at: string }
/** One screen of the chatbot menu, and the button that opens it. `menu` shows buttons, `link` opens a URL, `ai` and `team` hand the chat over. */
export interface MenuNode { id: string; label: string; type: 'menu' | 'link' | 'ai' | 'team'; text: string; url: string; tag: string; assignee_id: string; children: MenuNode[] }
export interface ChatMenu {
  id: string; bot_id: string | null; enabled: boolean; tree: MenuNode; fallback: 'menu' | 'ai' | 'team'
  back_label: string; home_label: string; resume_hours: number; updated_at: string
}
export interface KbDoc { id: string; title: string; content: string; enabled: boolean; updated_at: string }
export interface Followup { id: string; conversation_id: string; due_at: string; body: string; status: 'scheduled' | 'sent' | 'cancelled' | 'skipped'; rule_id: string | null; created_at: string }
export interface FollowupRule { id: string; name: string; enabled: boolean; after_hours: number; max_times: number; instruction: string; mode: 'suggest' | 'auto'; created_at: string }

export interface Design { colors?: { bg?: string; fg?: string; accent?: string }; font?: string; logo?: string }
export interface Project { id: string; slug: string; name: string; niche: string; tone: string; instructions: string; learnings: string; design: Design; archived: boolean; created_at: string }
export interface Channel { id: string; project_id: string; platform: Platform; handle: string; created_at: string }
export interface MediaItem { type: 'video' | 'image'; url: string; poster?: string }
export interface Metrics { views?: number; likes?: number; comments?: number; shares?: number; saves?: number }
export interface Content {
  id: string; project_id: string; channel_id: string; platform: Platform; format: Format; status: ContentStatus
  brief: string; caption: string; body: (string | { title?: string; text?: string })[]; media: MediaItem[]; error: string | null
  scheduled_at: string | null; published_at: string | null; external_url: string | null; metrics: Metrics; created_at: string
}
export interface Analysis { id: string; name: string; project_id: string | null; instruction: string; schedule: string | null; apply_learnings: boolean; enabled: boolean; last_run_at: string | null; created_at: string }
export interface Report { id: string; analysis_id: string | null; project_id: string | null; title: string; body: string; created_at: string }

export interface Workflow { id: string; kind: string; name: string; enabled: boolean; bot_id: string | null; config: Record<string, unknown>; schedule: string | null; last_run_at: string | null; last_result: string | null; created_at: string }

export interface CrmStats {
  days: { day: string; inbound: number; outbound: number; new: number }[]
  open: number; unassigned: number; contacts: number; new_contacts: number
  first_reply_seconds: number | null; ai_share: number; tickets_open: number; tickets_resolved: number
  agents: { name: string; sent: number }[]
}

export interface TrackingLink {
  id: string; slug: string; name: string; target: 'business' | 'bot'; bot_id: string | null
  message: string; screen_id: string | null; meta_event: string; enabled: boolean; created_at: string
  pixel_id: string | null; test_code: string | null
}

export interface LinkStats {
  days: { day: string; clicks: number; chats: number }[]
  links: Record<string, { clicks: number; people: number; chats: number; failed: number }>
  sources: { source: string; clicks: number }[]
  clicks: number; chats: number; meta_sent: number; meta_failed: number; meta_error: string | null
}

// ── Bot → Reaction (0006_reactions.sql) ─────────────────────
export type ReactionAccountStatus = 'login' | 'connecting' | 'online' | 'offline' | 'error' | 'logged_out'
export interface ReactionAccount {
  id: string; label: string; phone: string; telegram_id: number | null; username: string | null; name: string
  reactions: string[]; enabled: boolean; status: ReactionAccountStatus; status_detail: string | null
  proxy: string; position: number; last_reaction_at: string | null; created_at: string
}
export interface ReactionTarget {
  id: string; chat: string; chat_id: number | null; title: string; from_users: string[]; accounts: string[]
  delay_min: number; delay_max: number; chance: number; enabled: boolean
  status: 'checking' | 'ready' | 'error'; status_detail: string | null; created_at: string
}
export interface ReactionEvent {
  id: number; kind: 'reaction' | 'join'; status: 'ok' | 'failed' | 'skipped'; account_id: string | null; target_id: string | null
  chat_id: number | null; chat_title: string; message_id: number | null; emoji: string | null; detail: string | null; created_at: string
}
export interface ReactionSummary { ok: number; failed: number; accounts: Record<string, { ok: number; failed: number }> }

// ── Bot → Security (0007_security.sql) ──────────────────────
export interface SecurityChat {
  id: string; chat: string; chat_id: number | null; title: string; guard_id: string | null; enabled: boolean
  status: 'checking' | 'ready' | 'error'; status_detail: string | null; created_at: string
}
export type SecurityAction = 'delete' | 'kick' | 'ban'
export interface SecurityRule { id: string; kind: 'name' | 'word'; pattern: string; action: SecurityAction; enabled: boolean; created_at: string }
export interface SecurityEvent {
  id: number; security_chat_id: string | null; chat_title: string; rule_id: string | null; rule_kind: 'name' | 'word' | null; pattern: string | null
  user_id: number | null; user_name: string; username: string | null; message_id: number | null; preview: string | null
  actions: string[]; status: 'ok' | 'failed'; detail: string | null; created_at: string
}
