export type AiMode = 'off' | 'suggest' | 'auto';

export interface BotRow {
  id: string;
  name: string;
  username: string | null;
  telegram_id: number | null;
  enabled: boolean;
  status: 'offline' | 'online' | 'error';
  status_detail: string | null;
  description: string;
  about: string;
  commands: { command: string; description: string }[];
  ai_mode: AiMode;
}

export interface ContactRow {
  id: string;
  telegram_id: number | null;
  username: string | null;
  name: string;
  language: string | null;
  blocked: boolean;
}

export interface ConversationRow {
  id: string;
  bot_id: string;
  contact_id: string;
  chat_id: number;
  business_connection_id: string | null;
  status: 'open' | 'pending' | 'closed';
  assignee_id: string | null;
  ai_mode: AiMode | null;
  unread: number;
  last_inbound_at: string | null;
  last_outbound_at: string | null;
  /** Who answers the customer right now: the chatbot menu, the AI, or the team. */
  handler: 'bot' | 'ai' | 'team';
  menu_shown_at: string | null;
  /** The tracking link that brought this customer, if any. */
  link_id: string | null;
}

export interface MessageRow {
  id: string;
  conversation_id: string;
  direction: 'in' | 'out';
  sender_type: 'contact' | 'agent' | 'bot' | 'ai' | 'system';
  sender_id: string | null;
  text: string;
  media: { type: string; path?: string; name: string } | null;
  buttons: { text: string; url?: string; data?: string }[][] | null;
  telegram_message_id: number | null;
  /** Rewrite this earlier Telegram message instead of sending a new one. */
  edit_message_id: number | null;
  status: 'pending' | 'sent' | 'failed' | 'received';
  created_at: string;
}

export interface ProjectRow {
  id: string;
  slug: string;
  name: string;
  niche: string;
  tone: string;
  instructions: string;
  learnings: string;
  design: Record<string, unknown>;
}

export interface ChannelRow {
  id: string;
  project_id: string;
  platform: 'instagram' | 'tiktok' | 'youtube' | 'x' | 'threads';
  handle: string;
}

export interface ContentRow {
  id: string;
  project_id: string;
  channel_id: string;
  platform: ChannelRow['platform'];
  format: 'reel' | 'image' | 'carousel' | 'post' | 'thread' | 'video';
  status: string;
  brief: string;
  caption: string;
  body: unknown[];
  media: { type: 'video' | 'image'; url: string; poster?: string }[];
  scheduled_at: string | null;
  published_at: string | null;
  metrics: Record<string, number>;
}

export interface WorkflowRow {
  id: string;
  kind: string;
  name: string;
  enabled: boolean;
  bot_id: string | null;
  config: Record<string, unknown>;
  schedule: string | null;
}

export interface JobRow {
  id: string;
  type: string;
  payload: Record<string, unknown>;
  created_by: string | null;
}
