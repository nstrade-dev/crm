// The Reactor's decisions, kept free of Telegram so they can be tested on their own:
// which posts count, which accounts react, with what, and after how long.

export interface AccountRow {
  id: string;
  label: string;
  phone: string;
  telegram_id: number | string | null;
  username: string | null;
  name: string;
  reactions: string[];
  enabled: boolean;
  status: 'login' | 'connecting' | 'online' | 'offline' | 'error' | 'logged_out';
  status_detail: string | null;
  proxy: string;
  position: number;
}

export interface TargetRow {
  id: string;
  chat: string;
  chat_id: number | string | null;
  title: string;
  from_users: string[];
  accounts: string[];
  delay_min: number;
  delay_max: number;
  chance: number;
  enabled: boolean;
  status: 'checking' | 'ready' | 'error';
  status_detail: string | null;
}

/** A new message seen by one of the accounts. Ids are Telegram's "marked" ids: channels and supergroups start with -100. */
export interface Post {
  chatId: string;
  messageId: number;
  senderId: string | null;
  senderUsername: string | null;
  isPrivate: boolean;
}

export interface Planned {
  accountId: string;
  targetId: string;
  emoji: string | null;          // null: none of the account's reactions is allowed in this chat
  delayMs: number;
}

/** "@Name", "t.me/name", "https://t.me/name" → "name". Numbers stay as they are. */
export function cleanName(value: string): string {
  return value.trim().replace(/^https?:\/\//i, '').replace(/^(t\.me|telegram\.me)\//i, '').replace(/^@/, '').replace(/\/+$/, '').toLowerCase();
}

export type ChatRef = { kind: 'invite'; hash: string } | { kind: 'username'; username: string } | { kind: 'id'; id: string };

/** Reads what someone typed into the Chat box. */
export function parseChat(input: string): ChatRef | null {
  const raw = input.trim();
  if (!raw) return null;
  const invite = raw.match(/(?:t\.me|telegram\.me)\/(?:\+|joinchat\/)([\w-]+)/i) ?? raw.match(/^\+([\w-]{8,})$/);
  if (invite) return { kind: 'invite', hash: invite[1]! };
  // A private post link (t.me/c/1234567890/55) names the chat by its bare number.
  const privatePost = raw.match(/(?:t\.me|telegram\.me)\/c\/(\d+)/i);
  if (privatePost) return { kind: 'id', id: `-100${privatePost[1]}` };
  if (/^-?\d{5,}$/.test(raw)) return { kind: 'id', id: raw };
  // A public post link (t.me/name/55) names the chat before the number.
  const name = cleanName(raw).split('/')[0] ?? '';
  return /^[a-z][a-z0-9_]{3,31}$/.test(name) ? { kind: 'username', username: name } : null;
}

/** Does this post belong to this target? */
export function matches(target: TargetRow, post: Post): boolean {
  if (!target.enabled || post.isPrivate) return false;
  if (target.chat) {
    if (target.chat_id === null || String(target.chat_id) !== post.chatId) return false;
  }
  if (!target.from_users.length) return Boolean(target.chat);
  const username = post.senderUsername?.toLowerCase() ?? null;
  return target.from_users.some((entry) => {
    const who = cleanName(entry);
    if (!who) return false;
    return /^\d+$/.test(who) ? who === post.senderId : who === username;
  });
}

const pick = <T>(list: T[], rand: () => number): T => list[Math.min(list.length - 1, Math.floor(rand() * list.length))]!;

/**
 * Who reacts to a post, with which emoji, and when. Each account reacts at most once per post, even when several
 * targets match. `allowed` is the set of reactions the chat accepts (null when it accepts all of them).
 */
export function planReactions(
  post: Post,
  targets: TargetRow[],
  accounts: AccountRow[],
  allowed: Set<string> | null,
  rand: () => number = Math.random,
): Planned[] {
  const ready = accounts.filter((a) => a.enabled && a.status === 'online' && a.reactions.length);
  const taken = new Set<string>();
  const plan: Planned[] = [];
  for (const target of targets) {
    if (!matches(target, post)) continue;
    const chosen = target.accounts.length ? ready.filter((a) => target.accounts.includes(a.id)) : ready;
    for (const account of chosen) {
      if (taken.has(account.id)) continue;
      taken.add(account.id);
      if (rand() * 100 >= target.chance) continue;
      const options = allowed ? account.reactions.filter((r) => allowed.has(r)) : account.reactions;
      const low = Math.max(0, target.delay_min);
      const high = Math.max(low, target.delay_max);
      plan.push({
        accountId: account.id,
        targetId: target.id,
        emoji: options.length ? pick(options, rand) : null,
        delayMs: Math.round((low + rand() * (high - low)) * 1000),
      });
    }
  }
  return plan.sort((a, b) => a.delayMs - b.delayMs);
}

export interface Proxy { host: string; port: number; version: 4 | 5; username?: string; password?: string }

/** "socks5://user:pass@host:port" or "host:port" → proxy settings. Empty → no proxy. */
export function parseProxy(value: string): Proxy | null {
  const raw = value.trim();
  if (!raw) return null;
  const withScheme = /^[a-z0-9]+:\/\//i.test(raw) ? raw : `socks5://${raw}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    throw new Error('Proxy should look like socks5://user:password@host:port');
  }
  const version = url.protocol === 'socks4:' ? 4 : url.protocol === 'socks5:' || url.protocol === 'socks:' ? 5 : null;
  const port = Number(url.port);
  if (!version || !url.hostname || !port) throw new Error('Proxy should look like socks5://user:password@host:port');
  return {
    host: url.hostname,
    port,
    version,
    username: url.username ? decodeURIComponent(url.username) : undefined,
    password: url.password ? decodeURIComponent(url.password) : undefined,
  };
}

/** Telegram's error codes, said plainly. */
export function friendly(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const code = (error as { errorMessage?: string })?.errorMessage ?? raw;
  const table: [RegExp, string][] = [
    [/PHONE_CODE_INVALID/, 'That code is not right. Check it and try again.'],
    [/PHONE_CODE_EXPIRED/, 'That code has expired. Start the login again.'],
    [/PHONE_NUMBER_INVALID/, 'That phone number is not valid. Use the full number with country code, e.g. +62812…'],
    [/PHONE_NUMBER_BANNED/, 'Telegram has banned this phone number.'],
    [/PHONE_NUMBER_UNOCCUPIED/, 'No Telegram account uses this number yet. Sign up in the Telegram app first.'],
    [/PASSWORD_HASH_INVALID/, 'That password is not right.'],
    [/API_ID_INVALID|API_ID_PUBLISHED_FLOOD/, 'The Telegram app keys (api_id / api_hash) are not valid. Check them in the setup.'],
    [/AUTH_KEY_UNREGISTERED|SESSION_REVOKED|SESSION_EXPIRED|AUTH_KEY_DUPLICATED/, 'This account was logged out. Log in again.'],
    [/USER_DEACTIVATED/, 'Telegram has deactivated this account.'],
    [/FROZEN/, 'Telegram has frozen this account, so it cannot react. Check it in the Telegram app.'],
    [/FLOOD_WAIT_(\d+)|FloodWait/, 'Telegram asked this account to slow down. It will try again later.'],
    [/REACTION_INVALID|REACTION_EMPTY/, 'This channel does not allow that reaction.'],
    [/REACTIONS_TOO_MANY/, 'This post already has the most reaction types it can take.'],
    [/MSG_ID_INVALID|MESSAGE_ID_INVALID/, 'That post no longer exists.'],
    [/CHANNEL_PRIVATE|CHAT_ADMIN_REQUIRED|CHANNEL_INVALID|PEER_ID_INVALID|Could not find the input entity/i, 'This account is not in that chat yet. Use "Join" on the target.'],
    [/USER_BANNED_IN_CHANNEL|USER_KICKED/, 'This account is banned from that chat.'],
    [/INVITE_HASH_EXPIRED|INVITE_HASH_INVALID/, 'That invite link has expired or is wrong.'],
    [/INVITE_REQUEST_SENT/, 'A join request was sent. An admin of the chat must approve it.'],
    [/CHANNELS_TOO_MUCH/, 'This account is in too many channels already.'],
    [/USERNAME_NOT_OCCUPIED|USERNAME_INVALID|No user has/i, 'No chat with that @name exists.'],
    [/ProxyRejected|proxy/i, 'Could not connect through the proxy. Check the proxy address.'],
  ];
  const own = raw.match(/REACTION_INVALID: (.+)/);
  if (own?.[1]) return own[1].slice(0, 300); // a reason the Reactor already wrote in plain words
  const hit = table.find(([pattern]) => pattern.test(code) || pattern.test(raw));
  return hit ? hit[1] : raw.slice(0, 300);
}
