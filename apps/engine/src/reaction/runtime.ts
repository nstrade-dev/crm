// Keeps every Reaction account connected to Telegram, notices new posts in the target chats and reacts to them.
import { Api, Logger, SocksTransport, TelegramClient, utils } from 'teleproto';
import { StringSession } from 'teleproto/sessions';
import { db, getSecret, must } from '../db.ts';
import { errText, KeyedQueue, log, logError, safely, sleep } from '../util.ts';
import { friendly, parseChat, parseProxy, planReactions, type AccountRow, type Post, type TargetRow } from './plan.ts';

export const SESSION = (accountId: string) => `reaction:${accountId}`;
/** How each account introduces itself to Telegram. Shows up under Settings → Devices in the Telegram app. */
const DEVICE = { deviceModel: 'NS Trade', systemVersion: 'Reactor', appVersion: '1.0', langCode: 'en', systemLangCode: 'en' };
/** Posts older than this when they reach us (after a reconnect, say) are left alone. */
const MAX_AGE_S = 15 * 60;

export interface Credentials { apiId: number; apiHash: string }

export async function credentials(): Promise<Credentials | null> {
  const [id, hash] = await Promise.all([getSecret('telegram.api_id'), getSecret('telegram.api_hash')]);
  const apiId = Number.parseInt(id, 10);
  return apiId > 0 && hash ? { apiId, apiHash: hash.trim() } : null;
}

/** Telegram's own logging is noisy; keep only real errors, in our log format. */
function quietLogger(label: string) {
  const logger = new Logger('error' as never);
  logger.handler = (record) => {
    if (String(record.level) === 'error') log(`reaction ${label}`, record.message, record.error ? errText(record.error) : '');
  };
  return logger;
}

/** A Telegram connection for one account. Not connected yet. */
export function makeClient(session: string, creds: Credentials, proxy: string, label: string) {
  const socks = parseProxy(proxy);
  return new TelegramClient(new StringSession(session), creds.apiId, creds.apiHash, {
    ...DEVICE,
    connectionRetries: 5,
    autoReconnect: true,
    catchUp: false,
    floodSleepThreshold: 30,
    baseLogger: quietLogger(label),
    ...(socks ? { transport: new SocksTransport({ ...socks, timeout: 10 }) } : {}),
  });
}

export interface Live {
  row: AccountRow;
  session: string;
  client: TelegramClient;
  peers: Map<string, Api.TypeInputPeer>;
  watching: Map<string, () => void>;
}

const live = new Map<string, Live>();
let accounts: AccountRow[] = [];
let targets: TargetRow[] = [];

export const accountName = (a: Pick<AccountRow, 'label' | 'name' | 'username' | 'phone'>) => a.label || a.name || (a.username ? `@${a.username}` : a.phone);
export const firstOnline = () => [...live.values()].find((l) => l.row.status === 'online');
export const onlineCount = () => [...live.values()].filter((l) => l.row.status === 'online').length;
export const connected = (accountId: string) => {
  const l = live.get(accountId);
  return l && l.row.status === 'online' ? l : undefined;
};

async function setStatus(row: AccountRow, patch: Partial<Pick<AccountRow, 'status' | 'status_detail' | 'username' | 'name' | 'telegram_id'>>) {
  const changed = (Object.keys(patch) as (keyof typeof patch)[]).some((k) => patch[k] !== row[k]);
  if (!changed) return;
  Object.assign(row, patch);
  const local = accounts.find((a) => a.id === row.id);
  if (local && local !== row) Object.assign(local, patch);
  await db.from('reaction_accounts').update(patch).eq('id', row.id);
}

export async function logEvent(event: {
  kind: 'reaction' | 'join'; status: 'ok' | 'failed' | 'skipped'; account_id?: string | null; target_id?: string | null;
  chat_id?: string | number | null; chat_title?: string; message_id?: number | null; emoji?: string | null; detail?: string | null;
}) {
  const { error } = await db.from('reaction_events').insert({ ...event, chat_id: event.chat_id === undefined || event.chat_id === null ? null : Number(event.chat_id) });
  if (error) logError('reaction events', error);
}

const isLoggedOut = (e: unknown) => (e as { code?: number })?.code === 401 || /AUTH_KEY_UNREGISTERED|SESSION_REVOKED|USER_DEACTIVATED/.test(errText(e));

// ── Seeing posts ──────────────────────────────────────────────

/** Other features (Security) that want to see every message an account receives, including edits and joins. */
export type MessageHook = (accountId: string, message: Api.Message | Api.MessageService, edited: boolean) => void;
const hooks: MessageHook[] = [];
export const onAnyMessage = (hook: MessageHook) => hooks.push(hook);
/** Chats that other features need watched, by account id → chat ids. */
let extraWatches: () => Map<string, Set<string>> = () => new Map();
export const watchAlso = (provider: () => Map<string, Set<string>>) => { extraWatches = provider; };

function deliver(accountId: string, message: unknown, edited: boolean) {
  if (!(message instanceof Api.Message) && !(message instanceof Api.MessageService)) return;
  if (!edited && message instanceof Api.Message) onMessage(message);
  for (const hook of hooks) {
    try {
      hook(accountId, message, edited);
    } catch (e) {
      logError('reaction hook', e);
    }
  }
}

const seen = new Map<string, number>();
function firstTime(key: string): boolean {
  const now = Date.now();
  if (seen.has(key)) return false;
  seen.set(key, now);
  if (seen.size > 5000) for (const [k, at] of seen) if (now - at > 3_600_000) seen.delete(k);
  return true;
}

async function toPost(message: Api.Message): Promise<Post | null> {
  if (!(message instanceof Api.Message) || !message.peerId) return null;
  if (message.date && Date.now() / 1000 - message.date > MAX_AGE_S) return null;
  const chatId = utils.getPeerId(message.peerId);
  const from = message.fromId instanceof Api.PeerUser ? message.fromId.userId.toString() : null;
  let username: string | null = null;
  if (from && targets.some((t) => t.from_users.some((u) => !/^\d+$/.test(u.replace(/^@/, ''))))) {
    try {
      const sender = message.sender ?? (await message.getSender());
      username = sender instanceof Api.User ? sender.username ?? sender.usernames?.find((u) => u.active)?.username ?? null : null;
    } catch {
      username = null;
    }
  }
  return { chatId, messageId: message.id, senderId: from, senderUsername: username, isPrivate: message.peerId instanceof Api.PeerUser };
}

function onMessage(message: Api.Message) {
  safely('reaction', async () => {
    const post = await toPost(message);
    if (!post || post.isPrivate) return;
    if (!targets.some((t) => t.enabled)) return;
    if (!firstTime(`${post.chatId}:${post.messageId}`)) return;
    await react(post);
  });
}

// ── Reacting ──────────────────────────────────────────────────

/** Which reactions a chat accepts (null = any). Asked once per chat every 15 minutes. */
const allowedCache = new Map<string, { at: number; value: Set<string> | null }>();
/** What a chat allows: a set of emoji, or null for "any standard reaction". Only a successful read is remembered. */
async function readAllowed(reader: Live, chatId: string, chatInput?: string): Promise<Set<string> | null> {
  const peer = await peerFor(reader, chatId, chatInput);
  const full = peer instanceof Api.InputPeerChannel
    ? await reader.client.invoke(new Api.channels.GetFullChannel({ channel: peer }))
    : peer instanceof Api.InputPeerChat ? await reader.client.invoke(new Api.messages.GetFullChat({ chatId: peer.chatId })) : null;
  const reactions = full && 'availableReactions' in full.fullChat ? full.fullChat.availableReactions : undefined;
  let value: Set<string> | null = null;
  if (reactions instanceof Api.ChatReactionsNone) value = new Set();
  else if (reactions instanceof Api.ChatReactionsSome) value = new Set(reactions.reactions.flatMap((r) => (r instanceof Api.ReactionEmoji ? [r.emoticon] : [])));
  allowedCache.set(chatId, { at: Date.now(), value });
  return value;
}

async function allowedIn(post: Post, chatInput?: string): Promise<Set<string> | null> {
  const hit = allowedCache.get(post.chatId);
  if (hit && Date.now() - hit.at < 15 * 60_000) return hit.value;
  const readers = [...live.values()].filter((l) => l.row.status === 'online').sort((a, b) => Number(b.peers.has(post.chatId)) - Number(a.peers.has(post.chatId)));
  for (const reader of readers.slice(0, 2)) {
    try {
      return await readAllowed(reader, post.chatId, chatInput);
    } catch (e) {
      log('reaction', `could not read the allowed reactions of ${post.chatId} with ${reader.row.label || reader.row.id}: ${errText(e)}`);
    }
  }
  return null; // unknown: try, and learn from Telegram's answer
}

/** Same emoji, different spelling (with or without the invisible "emoji style" mark). */
const bare = (emoji: string) => emoji.replace(/\uFE0F/g, '');

export async function peerFor(l: Live, chatId: string, chatInput?: string): Promise<Api.TypeInputPeer> {
  const cached = l.peers.get(chatId);
  if (cached) return cached;
  let peer: Api.TypeInputPeer;
  try {
    peer = await l.client.getInputEntity(Number(chatId));
  } catch (e) {
    const ref = chatInput ? parseChat(chatInput) : null;
    if (ref?.kind !== 'username') throw e;
    peer = await l.client.getInputEntity(ref.username);
  }
  l.peers.set(chatId, peer);
  return peer;
}

async function react(post: Post, list: TargetRow[] = targets) {
  const allowed = await allowedIn(post, list[0]?.chat);
  const plan = planReactions(post, list, accounts, allowed);
  if (!plan.length) return 0;
  const target = (id: string) => list.find((t) => t.id === id);
  log('reaction', `post ${post.chatId}/${post.messageId}: ${plan.length} account(s) will react`);
  for (const step of plan) {
    setTimeout(() => safely('reaction', async () => {
      const t = target(step.targetId);
      const base = { kind: 'reaction' as const, account_id: step.accountId, target_id: step.targetId, chat_id: post.chatId, chat_title: t?.title ?? '', message_id: post.messageId };
      if (!step.emoji) return logEvent({ ...base, status: 'skipped', detail: 'None of this account\'s reactions are allowed in this chat.' });
      const l = connected(step.accountId);
      if (!l) return logEvent({ ...base, status: 'skipped', emoji: step.emoji, detail: 'The account went offline before it could react.' });
      try {
        const peer = await peerFor(l, post.chatId, t?.chat);
        const send = (emoji: string) => l.client.invoke(new Api.messages.SendReaction({ peer, msgId: post.messageId, reaction: [new Api.ReactionEmoji({ emoticon: emoji })], addToRecent: true }));
        let used = step.emoji;
        try {
          await send(used);
        } catch (e) {
          if (!/REACTION_INVALID/.test(errText(e))) throw e;
          // Telegram refused this emoji here: ask the channel what it allows (with this same account) and retry once.
          allowedCache.delete(post.chatId);
          let allowed: Set<string> | null;
          try {
            allowed = await readAllowed(l, post.chatId, t?.chat);
          } catch (readError) {
            throw new Error(`REACTION_INVALID: Telegram refused ${used}, and this account could not read which reactions the channel allows (${friendly(readError)})`);
          }
          const own = accounts.find((a) => a.id === step.accountId)?.reactions ?? [];
          const fits = allowed ? [...allowed].filter((x) => own.some((o) => bare(o) === bare(x))) : [];
          const choice = fits.filter((x) => bare(x) !== bare(used));
          if (!allowed) throw new Error(`REACTION_INVALID: Telegram refused ${used} on this post, although the channel seems to allow all reactions. The post may already have the most different reactions it can have.`);
          if (!allowed.size) throw new Error('REACTION_INVALID: Reactions are turned off in this channel.');
          if (!choice.length) throw new Error(`REACTION_INVALID: This channel only allows ${[...allowed].join(' ')}. None of them is in this account's list: add one in the account's reactions.`);
          used = choice[Math.floor(Math.random() * choice.length)]!;
          await send(used);
        }
        await logEvent({ ...base, status: 'ok', emoji: used });
        await db.from('reaction_accounts').update({ last_reaction_at: new Date().toISOString() }).eq('id', step.accountId);
      } catch (e) {
        await logEvent({ ...base, status: 'failed', emoji: step.emoji, detail: friendly(e) });
        if (isLoggedOut(e)) await dropAccount(step.accountId, friendly(e), 'logged_out');
      }
    }), step.delayMs);
  }
  return plan.length;
}

/** Reacts to the newest post of a target right away (with short gaps), so the setup can be checked. */
export async function reactToLatest(targetId: string) {
  const target = targets.find((t) => t.id === targetId);
  if (!target?.chat_id) throw new Error('This target is not ready yet.');
  const reader = [...live.values()].find((l) => l.row.status === 'online' && (!target.accounts.length || target.accounts.includes(l.row.id)));
  if (!reader) throw new Error('No account is online.');
  const peer = await peerFor(reader, String(target.chat_id), target.chat);
  const [latest] = await reader.client.getMessages(peer, { limit: 1 });
  if (!latest) throw new Error('This chat has no posts yet.');
  const quick: TargetRow = { ...target, from_users: [], chance: 100, delay_min: 1, delay_max: 12 };
  const post: Post = { chatId: String(target.chat_id), messageId: latest.id, senderId: null, senderUsername: null, isPrivate: false };
  firstTime(`${post.chatId}:${post.messageId}`);
  return { accounts: await react(post, [quick]) };
}

// ── Accounts ──────────────────────────────────────────────────

async function warmUp(l: Live) {
  // Loading the chat list teaches the client how to reach each chat, so reactions work right after a restart.
  try {
    await l.client.getDialogs({ limit: 300 });
  } catch (e) {
    log('reaction', `${accountName(l.row)}: could not load chats (${friendly(e)})`);
  }
}

async function startAccount(row: AccountRow, session: string, creds: Credentials) {
  let client: TelegramClient;
  try {
    client = makeClient(session, creds, row.proxy, accountName(row));
  } catch (e) {
    await setStatus(row, { status: 'error', status_detail: friendly(e) });
    return;
  }
  const l: Live = { row, session, client, peers: new Map(), watching: new Map() };
  live.set(row.id, l);
  await setStatus(row, { status: 'connecting', status_detail: null });
  try {
    await client.connect();
    const me = await client.getMe();
    if (live.get(row.id) !== l) return void client.destroy().catch(() => undefined);
    client.updates.on(['newChannelMessage', 'newMessage'], (update) => deliver(row.id, update.message, false));
    client.updates.on(['editChannelMessage', 'editMessage'], (update) => deliver(row.id, update.message, true));
    client.updates.on('connectionState', (update) => {
      if (live.get(row.id) !== l) return;
      const up = update.state === 1; // UpdateConnectionState.connected
      safely('reaction', () => setStatus(row, up ? { status: 'online', status_detail: null } : { status: 'connecting', status_detail: 'Reconnecting…' }));
    });
    client.onError = async (e) => {
      if (isLoggedOut(e)) await dropAccount(row.id, friendly(e), 'logged_out');
    };
    await setStatus(row, {
      status: 'online',
      status_detail: null,
      telegram_id: me.id.toString(),
      username: me.username ?? null,
      name: [me.firstName, me.lastName].filter(Boolean).join(' '),
    });
    log('reaction', `${accountName(row)} online`);
    await warmUp(l);
    watchTargets();
  } catch (e) {
    if (live.get(row.id) === l) live.delete(row.id);
    await client.destroy().catch(() => undefined);
    await setStatus(row, { status: isLoggedOut(e) ? 'logged_out' : 'error', status_detail: friendly(e) });
  }
}

async function dropAccount(accountId: string, detail: string | null, status: AccountRow['status']) {
  const l = live.get(accountId);
  if (!l) return;
  live.delete(accountId);
  for (const stop of l.watching.values()) stop();
  await l.client.destroy().catch(() => undefined);
  await setStatus(l.row, { status, status_detail: detail });
}

const syncs = new KeyedQueue();
/** Makes the running accounts match the dashboard: start new ones, restart changed ones, stop removed or paused ones. */
export const syncAccounts = () => syncs.run('sync', sync);

async function sync() {
  const rows = must(await db.from('reaction_accounts').select('*').order('position').order('created_at')) as AccountRow[];
  const targetRows = must(await db.from('reaction_targets').select('*')) as TargetRow[];
  accounts = rows;
  targets = targetRows;
  const secrets = must(await db.from('secrets').select('key, value').like('key', 'reaction:%')) as { key: string; value: string }[];
  const sessions = new Map(secrets.map((s) => [s.key.slice('reaction:'.length), s.value]));
  const creds = await credentials();

  for (const [id, l] of live) {
    const row = rows.find((r) => r.id === id);
    const session = sessions.get(id);
    if (!row) {
      // Removed in the dashboard: end the session on Telegram too, so it disappears from the account's devices.
      await l.client.invoke(new Api.auth.LogOut()).catch(() => undefined);
      await dropAccount(id, null, 'offline');
    }
    else if (!row.enabled) await dropAccount(id, 'Paused', 'offline');
    else if (!session || session !== l.session || row.proxy !== l.row.proxy) await dropAccount(id, null, 'offline');
    else Object.assign(l.row, { reactions: row.reactions, label: row.label, position: row.position });
  }
  // Keep the shared rows pointing at the live ones, so status changes show everywhere.
  accounts = rows.map((r) => live.get(r.id)?.row ?? r);

  for (const row of accounts) {
    if (live.has(row.id)) continue;
    const session = sessions.get(row.id);
    if (!session) {
      if (row.status !== 'login') await setStatus(row, { status: 'login', status_detail: null });
      continue;
    }
    if (!row.enabled) {
      if (row.status !== 'offline' || row.status_detail !== 'Paused') await setStatus(row, { status: 'offline', status_detail: 'Paused' });
      continue;
    }
    if (row.status === 'logged_out') continue;   // waits for a fresh login from the dashboard
    if (!creds) {
      await setStatus(row, { status: 'error', status_detail: 'Add the Telegram app keys first (Setup guide, step 1).' });
      continue;
    }
    if (row.status === 'error' && retryLater(row.id)) continue;
    await startAccount(row, session, creds);
    await sleep(1500); // don't log 20 accounts in at the same instant
  }
  watchTargets();
  await checkPendingTargets();
}

/** True when a row differs from what the Reactor knows in a way only the dashboard would change. */
export function changedByDashboard(row: Record<string, unknown>): boolean {
  const known = accounts.find((a) => a.id === row.id) as unknown as Record<string, unknown> | undefined;
  if (!known) return true;
  return ['enabled', 'reactions', 'proxy', 'label', 'position'].some((k) => JSON.stringify(known[k]) !== JSON.stringify(row[k]));
}

const lastTry = new Map<string, number>();
function retryLater(accountId: string): boolean {
  const at = lastTry.get(accountId) ?? 0;
  if (Date.now() - at < 5 * 60_000) return true;
  lastTry.set(accountId, Date.now());
  return false;
}

/** A newly logged-in account is ready to go without waiting for the next sync. */
export async function adopt(accountId: string) {
  lastTry.delete(accountId);
  await syncAccounts();
  return live.has(accountId);
}

export async function stopAll() {
  await Promise.allSettled([...live.keys()].map((id) => dropAccount(id, null, 'offline')));
}

/**
 * Telegram only pushes posts reliably from channels a session is actively watching, so two accounts per target
 * keep an eye on it. Every other account still reacts; they just don't need to watch.
 */
export function watchTargets() {
  const wanted = new Map<string, Set<string>>();   // account → chats it should watch
  for (const t of targets) {
    if (!t.enabled || !t.chat_id) continue;
    const pool = accounts.filter((a) => live.get(a.id)?.row.status === 'online' && (!t.accounts.length || t.accounts.includes(a.id)));
    for (const a of pool.slice(0, 2)) {
      if (!wanted.has(a.id)) wanted.set(a.id, new Set());
      wanted.get(a.id)!.add(String(t.chat_id));
    }
  }
  for (const [accountId, chats] of extraWatches()) {
    if (!live.has(accountId)) continue;
    if (!wanted.has(accountId)) wanted.set(accountId, new Set());
    for (const chat of chats) wanted.get(accountId)!.add(chat);
  }
  for (const l of live.values()) {
    const chats = wanted.get(l.row.id) ?? new Set();
    for (const [chat, stop] of l.watching) if (!chats.has(chat)) { stop(); l.watching.delete(chat); }
    for (const chat of chats) {
      if (l.watching.has(chat)) continue;
      const target = targets.find((t) => String(t.chat_id) === chat);
      l.watching.set(chat, () => undefined);
      safely('reaction watch', async () => {
        try {
          const peer = await peerFor(l, chat, target?.chat);
          const stop = l.client.updates.watch(peer, (update) => {
            const u = update as { message?: unknown; className?: string };
            deliver(l.row.id, u.message, /^UpdateEdit/.test(u.className ?? ''));
          }, { events: ['newMessage', 'newChannelMessage', 'editMessage', 'editChannelMessage'] });
          if (l.watching.has(chat)) l.watching.set(chat, stop);
          else stop();
        } catch (e) {
          l.watching.delete(chat);
          log('reaction', `${accountName(l.row)} cannot watch ${target?.title || chat}: ${friendly(e)}`);
        }
      });
    }
  }
}

// ── Targets ───────────────────────────────────────────────────

async function setTarget(target: TargetRow, patch: Partial<Pick<TargetRow, 'chat_id' | 'title' | 'status' | 'status_detail'>>) {
  Object.assign(target, patch);
  await db.from('reaction_targets').update(patch).eq('id', target.id);
}

function readerFor(target: TargetRow): Live | undefined {
  const online = [...live.values()].filter((l) => l.row.status === 'online');
  return online.find((l) => !target.accounts.length || target.accounts.includes(l.row.id)) ?? online[0];
}

/** Finds the chat a target points at and fills in its id and name. */
export async function checkTarget(targetId: string) {
  const target = must(await db.from('reaction_targets').select('*').eq('id', targetId).single()) as TargetRow;
  const local = targets.find((t) => t.id === targetId);
  if (local) Object.assign(local, target); else targets.push(target);
  const t = local ?? target;
  if (!t.chat.trim()) {
    await setTarget(t, { chat_id: null, title: '', status: 'ready', status_detail: null });
    return { title: '' };
  }
  const ref = parseChat(t.chat);
  if (!ref) {
    await setTarget(t, { status: 'error', status_detail: 'Use the chat\'s @name, its t.me link, an invite link, or its numeric id.' });
    return { title: '' };
  }
  const reader = readerFor(t);
  if (!reader) {
    await setTarget(t, { status: 'checking', status_detail: 'Waiting for an account to come online.' });
    return { title: '' };
  }
  try {
    let entity: Api.TypeChat | Api.TypeUser | undefined;
    if (ref.kind === 'invite') {
      const invite = await reader.client.invoke(new Api.messages.CheckChatInvite({ hash: ref.hash }));
      if (invite instanceof Api.ChatInviteAlready || invite instanceof Api.ChatInvitePeek) entity = invite.chat;
      else {
        await setTarget(t, { title: invite.title, status: 'error', status_detail: 'The accounts have not joined this chat yet. Click "Join".' });
        return { title: invite.title };
      }
    } else {
      entity = (await reader.client.getEntity(ref.kind === 'username' ? ref.username : Number(ref.id))) as Api.TypeChat | Api.TypeUser;
    }
    if (entity instanceof Api.User) {
      await setTarget(t, { status: 'error', status_detail: 'That is a person, not a channel or group. Put them under "Only posts from" instead.' });
      return { title: '' };
    }
    const title = entity && 'title' in entity ? entity.title : '';
    const chatId = utils.getPeerId(entity as Api.Chat);
    await setTarget(t, { chat_id: chatId, title, status: 'ready', status_detail: null });
    allowedCache.delete(chatId);
    watchTargets();
    return { title };
  } catch (e) {
    await setTarget(t, { status: 'error', status_detail: friendly(e) });
    return { title: '' };
  }
}

async function checkPendingTargets() {
  for (const t of targets.filter((x) => x.status === 'checking')) await checkTarget(t.id);
}

const joining = new Set<string>();

/** Every chosen account joins the target chat, one at a time with a pause in between, like people would. */
export async function joinTarget(targetId: string) {
  const target = targets.find((t) => t.id === targetId);
  if (!target) throw new Error('Target not found.');
  if (joining.has(targetId)) throw new Error('Already joining. Watch the Activity tab.');
  const ref = parseChat(target.chat);
  if (!ref) throw new Error('This target has no chat to join.');
  if (ref.kind === 'id' && !target.chat_id) throw new Error('Use the chat\'s @name or invite link to join; a number alone is not enough.');
  const members = [...live.values()].filter((l) => l.row.status === 'online' && (!target.accounts.length || target.accounts.includes(l.row.id)));
  if (!members.length) throw new Error('No account is online.');
  joining.add(targetId);
  void (async () => {
    try {
      for (const [i, l] of members.entries()) {
        if (i > 0) await sleep((20 + Math.random() * 40) * 1000);
        const base = { kind: 'join' as const, account_id: l.row.id, target_id: target.id, chat_id: target.chat_id, chat_title: target.title };
        if (!connected(l.row.id)) { await logEvent({ ...base, status: 'skipped', detail: 'The account went offline.' }); continue; }
        try {
          if (ref.kind === 'invite') await l.client.invoke(new Api.messages.ImportChatInvite({ hash: ref.hash }));
          else await l.client.invoke(new Api.channels.JoinChannel({ channel: await peerFor(l, String(target.chat_id ?? ''), target.chat) as Api.InputPeerChannel }));
          await logEvent({ ...base, status: 'ok', detail: 'Joined' });
        } catch (e) {
          if (/USER_ALREADY_PARTICIPANT/.test(errText(e))) await logEvent({ ...base, status: 'ok', detail: 'Already a member' });
          else await logEvent({ ...base, status: 'failed', detail: friendly(e) });
        }
        l.peers.delete(String(target.chat_id));
        if (i === 0 && target.status !== 'ready') await checkTarget(target.id);
      }
      for (const l of members) await warmUp(l);
      if (target.status !== 'ready') await checkTarget(target.id);
    } finally {
      joining.delete(targetId);
    }
  })().catch((e) => logError('reaction join', e));
  return { accounts: members.length, minutes: Math.max(1, Math.round((members.length - 1) * 40 / 60)) };
}

/** Learns about target changes from the dashboard without restarting anything. */
export async function refreshTargets() {
  const rows = must(await db.from('reaction_targets').select('*')) as TargetRow[];
  const fresh = rows.filter((r) => !targets.some((t) => t.id === r.id) || targets.find((t) => t.id === r.id)!.chat !== r.chat);
  targets = rows;
  for (const t of fresh) if (t.status === 'checking' || !t.chat_id) await checkTarget(t.id);
  watchTargets();
}

/** The reactions Telegram offers (free ones first), saved for the dashboard's picker. */
export async function saveReactionList() {
  const reader = [...live.values()].find((l) => l.row.status === 'online');
  if (!reader) return;
  const res = await reader.client.invoke(new Api.messages.GetAvailableReactions({ hash: 0 }));
  if (!(res instanceof Api.messages.AvailableReactions)) return;
  const list = res.reactions.filter((r) => !r.inactive).map((r) => ({ emoji: r.reaction, title: r.title, premium: Boolean(r.premium) }));
  if (list.length) await db.from('settings').upsert({ key: 'reaction.emoji', value: list });
}
