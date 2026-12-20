// Bot → Security: a Reaction account that is an admin in a group removes people with blocked names and messages
// with blocked words, then tells the team on Telegram. Runs inside the Reactor next to the reactions.
import bigInt from 'big-integer';
import { Api, utils } from 'teleproto';
import { db, must } from '../db.ts';
import { errText, KeyedQueue, log, logError, safely, sleep } from '../util.ts';
import { findRule, reportText, type RuleRow, type Suspect } from './guard.ts';
import { friendly, parseChat } from './plan.ts';
import { accountName, connected, firstOnline, onAnyMessage, peerFor, watchAlso, watchTargets, type Live } from './runtime.ts';

export interface SecurityChatRow {
  id: string;
  chat: string;
  chat_id: number | string | null;
  title: string;
  guard_id: string | null;
  enabled: boolean;
  status: 'checking' | 'ready' | 'error';
  status_detail: string | null;
}

let chats: SecurityChatRow[] = [];
let rules: RuleRow[] = [];
let reportTo = '';
let ourIds = new Set<string>();   // our own accounts are never touched

// ── Keeping up with the dashboard ─────────────────────────────

export async function refreshSecurity() {
  const [c, r, s, a] = await Promise.all([
    db.from('security_chats').select('*'),
    db.from('security_rules').select('*'),
    db.from('settings').select('value').eq('key', 'security.report_to').maybeSingle(),
    db.from('reaction_accounts').select('telegram_id'),
  ]);
  if (c.error) return; // tables not created yet (migration 0007)
  chats = (c.data ?? []) as SecurityChatRow[];
  rules = (r.data ?? []) as RuleRow[];
  reportTo = typeof s.data?.value === 'string' ? s.data.value.trim() : '';
  ourIds = new Set(((a.data ?? []) as { telegram_id: number | null }[]).filter((x) => x.telegram_id).map((x) => String(x.telegram_id)));
  for (const chat of chats.filter((x) => x.enabled && x.status === 'checking')) await checkChat(chat.id);
  watchTargets();
}

// The guard of each group keeps an eye on it, so nothing slips by even in busy groups.
watchAlso(() => {
  const wanted = new Map<string, Set<string>>();
  for (const c of chats) {
    if (!c.enabled || c.status !== 'ready' || !c.chat_id || !c.guard_id) continue;
    if (!wanted.has(c.guard_id)) wanted.set(c.guard_id, new Set());
    wanted.get(c.guard_id)!.add(String(c.chat_id));
  }
  return wanted;
});

async function setChat(chat: SecurityChatRow, patch: Partial<Pick<SecurityChatRow, 'chat_id' | 'title' | 'status' | 'status_detail'>>) {
  Object.assign(chat, patch);
  await db.from('security_chats').update(patch).eq('id', chat.id);
}

/** Finds the group, and checks that its guard is an admin who may delete messages and ban people. */
export async function checkChat(id: string) {
  const row = must(await db.from('security_chats').select('*').eq('id', id).single()) as SecurityChatRow;
  const chat = chats.find((c) => c.id === id) ?? (chats.push(row), row);
  Object.assign(chat, row);
  if (!chat.guard_id) {
    await setChat(chat, { status: 'error', status_detail: 'Pick the account that guards this group.' });
    return { ok: false };
  }
  const guard = connected(chat.guard_id);
  if (!guard) {
    await setChat(chat, { status: 'checking', status_detail: 'Waiting for the guard account to come online.' });
    return { ok: false };
  }
  const ref = parseChat(chat.chat);
  if (!ref) {
    await setChat(chat, { status: 'error', status_detail: 'Use the group\'s @name, its t.me link, an invite link, or its numeric id.' });
    return { ok: false };
  }
  try {
    let entity: Api.TypeChat | Api.TypeUser;
    if (ref.kind === 'invite') {
      const invite = await guard.client.invoke(new Api.messages.CheckChatInvite({ hash: ref.hash }));
      if (!(invite instanceof Api.ChatInviteAlready || invite instanceof Api.ChatInvitePeek)) {
        await setChat(chat, { title: invite.title, status: 'error', status_detail: `${accountName(guard.row)} is not in this group. Add it as an admin first.` });
        return { ok: false };
      }
      entity = invite.chat;
    } else {
      entity = (await guard.client.getEntity(ref.kind === 'username' ? ref.username : Number(ref.id))) as Api.TypeChat | Api.TypeUser;
    }
    if (entity instanceof Api.User) {
      await setChat(chat, { status: 'error', status_detail: 'That is a person, not a group.' });
      return { ok: false };
    }
    const title = 'title' in entity ? entity.title : ''
    const chatId = utils.getPeerId(entity as Api.Chat);
    if (entity instanceof Api.Channel && entity.broadcast) {
      await setChat(chat, { chat_id: chatId, title, status: 'error', status_detail: 'This is a channel, where only admins post. Guard its discussion group instead.' });
      return { ok: false };
    }
    const problem = await missingRights(guard, chatId);
    guard.peers.delete(chatId);
    await setChat(chat, problem ? { chat_id: chatId, title, status: 'error', status_detail: problem } : { chat_id: chatId, title, status: 'ready', status_detail: null });
    watchTargets();
    return { ok: !problem, title };
  } catch (e) {
    await setChat(chat, { status: 'error', status_detail: friendly(e) });
    return { ok: false };
  }
}

/** Null when the guard may delete and ban there; otherwise what to fix. */
async function missingRights(guard: Live, chatId: string): Promise<string | null> {
  const who = accountName(guard.row);
  const fix = `Make ${who} an admin of this group with "Delete messages" and "Ban users".`;
  const peer = await peerFor(guard, chatId);
  if (peer instanceof Api.InputPeerChannel) {
    try {
      const { participant } = await guard.client.invoke(new Api.channels.GetParticipant({ channel: peer, participant: new Api.InputPeerSelf() }));
      if (participant instanceof Api.ChannelParticipantCreator) return null;
      if (participant instanceof Api.ChannelParticipantAdmin) {
        const missing = [!participant.adminRights.deleteMessages && '"Delete messages"', !participant.adminRights.banUsers && '"Ban users"'].filter(Boolean);
        return missing.length ? `${who} is an admin but needs ${missing.join(' and ')}.` : null;
      }
      return fix;
    } catch (e) {
      return /USER_NOT_PARTICIPANT|CHANNEL_PRIVATE/.test(errText(e)) ? `${who} is not in this group. Add it as an admin first.` : friendly(e);
    }
  }
  if (peer instanceof Api.InputPeerChat) {
    const full = await guard.client.invoke(new Api.messages.GetFullChat({ chatId: peer.chatId }));
    const me = guard.row.telegram_id ? String(guard.row.telegram_id) : '';
    const list = full.fullChat instanceof Api.ChatFull && full.fullChat.participants instanceof Api.ChatParticipants ? full.fullChat.participants.participants : [];
    const mine = list.find((p) => p.userId.toString() === me);
    return mine instanceof Api.ChatParticipantCreator || mine instanceof Api.ChatParticipantAdmin ? null : fix;
  }
  return 'This is not a group.';
}

// ── Watching ──────────────────────────────────────────────────

const seen = new Map<string, number>();
function firstTime(key: string) {
  if (seen.has(key)) return false;
  const now = Date.now();
  seen.set(key, now);
  if (seen.size > 5000) for (const [k, at] of seen) if (now - at > 3_600_000) seen.delete(k);
  return true;
}

/** Who the admins are, asked every 10 minutes. Admins are never touched. */
const adminCache = new Map<string, { at: number; ids: Set<string> }>();
async function admins(guard: Live, chatId: string): Promise<Set<string>> {
  const hit = adminCache.get(chatId);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.ids;
  const ids = new Set<string>();
  try {
    const peer = await peerFor(guard, chatId);
    if (peer instanceof Api.InputPeerChannel) {
      const res = await guard.client.invoke(new Api.channels.GetParticipants({ channel: peer, filter: new Api.ChannelParticipantsAdmins(), offset: 0, limit: 200, hash: bigInt(0) }));
      if (res instanceof Api.channels.ChannelParticipants) {
        for (const p of res.participants) if ('userId' in p && p.userId) ids.add(p.userId.toString());
      }
    } else if (peer instanceof Api.InputPeerChat) {
      const full = await guard.client.invoke(new Api.messages.GetFullChat({ chatId: peer.chatId }));
      if (full.fullChat instanceof Api.ChatFull && full.fullChat.participants instanceof Api.ChatParticipants) {
        for (const p of full.fullChat.participants.participants) {
          if (p instanceof Api.ChatParticipantCreator || p instanceof Api.ChatParticipantAdmin) ids.add(p.userId.toString());
        }
      }
    }
  } catch (e) {
    log('security', `could not list admins of ${chatId}: ${friendly(e)}`);
    if (hit) return hit.ids;
  }
  adminCache.set(chatId, { at: Date.now(), ids });
  return ids;
}

const describe = (entity: unknown): Pick<Suspect, 'name' | 'username'> => {
  if (entity instanceof Api.User) {
    return { name: [entity.firstName, entity.lastName].filter(Boolean).join(' '), username: entity.username ?? entity.usernames?.find((u) => u.active)?.username ?? null };
  }
  if (entity instanceof Api.Channel || entity instanceof Api.Chat) return { name: entity.title, username: 'username' in entity ? entity.username ?? null : null };
  return { name: '', username: null };
};

interface Case { peer: Api.TypePeer; who: Suspect & { id: string | null }; joined: boolean }

/** The people a message is about: its sender, or whoever just joined. */
async function casesOf(reader: Live, message: Api.Message | Api.MessageService, chatId: string): Promise<Case[]> {
  const entity = async (peer: Api.TypePeer) => {
    try {
      return await reader.client.getEntity(peer);
    } catch {
      return undefined;
    }
  };
  if (message instanceof Api.MessageService) {
    const action = message.action;
    let peers: Api.TypePeer[] = [];
    if (action instanceof Api.MessageActionChatAddUser) peers = action.users.map((userId) => new Api.PeerUser({ userId }));
    else if ((action instanceof Api.MessageActionChatJoinedByLink || action instanceof Api.MessageActionChatJoinedByRequest) && message.fromId) peers = [message.fromId];
    const found: Case[] = [];
    for (const peer of peers) found.push({ peer, joined: true, who: { ...describe(await entity(peer)), text: null, id: utils.getPeerId(peer) } });
    return found;
  }
  const from = message.fromId;
  if (!from) return [];
  // An admin posting as the group itself, or a linked channel post: not a person to check.
  if (utils.getPeerId(from) === chatId) return [];
  const sender = message.sender ?? (await message.getSender().catch(() => undefined)) ?? (await entity(from));
  return [{ peer: from, joined: false, who: { ...describe(sender), text: message.message || null, id: utils.getPeerId(from) } }];
}

onAnyMessage((accountId, message, edited) => {
  if (!message.peerId || message.peerId instanceof Api.PeerUser) return;
  const chatId = utils.getPeerId(message.peerId);
  const chat = chats.find((c) => c.enabled && c.status === 'ready' && String(c.chat_id) === chatId);
  if (!chat || !rules.some((r) => r.enabled)) return;
  const key = `${chatId}:${message.id}:${edited && message instanceof Api.Message ? message.editDate ?? 'e' : 'n'}`;
  if (!firstTime(key)) return;
  safely('security', () => inspect(chat, accountId, message));
});

async function inspect(chat: SecurityChatRow, readerId: string, message: Api.Message | Api.MessageService) {
  const chatId = String(chat.chat_id);
  const reader = connected(readerId);
  const guard = chat.guard_id ? connected(chat.guard_id) : undefined;
  if (!reader) return;
  const cases = await casesOf(reader, message, chatId);
  for (const c of cases) {
    if (c.who.id && ourIds.has(c.who.id)) continue;
    const rule = findRule(rules, c.who);
    if (!rule) continue;
    if (!guard) {
      await record(chat, rule, c, message.id, [], 'The guard account is offline, so nothing was removed.', 'failed');
      continue;
    }
    if (c.who.id && (await admins(guard, chatId)).has(c.who.id)) continue;
    await act(chat, guard, rule, c, message.id);
  }
}

// ── Acting ────────────────────────────────────────────────────

/** The guard's own handle on a person, fetching the message first when the guard has not seen them yet. */
async function participant(guard: Live, chatPeer: Api.TypeInputPeer, c: Case, messageId: number): Promise<Api.TypeInputPeer> {
  try {
    return await guard.client.getInputEntity(c.peer);
  } catch {
    await guard.client.getMessages(chatPeer, { ids: [messageId] });
    return guard.client.getInputEntity(c.peer);
  }
}

async function act(chat: SecurityChatRow, guard: Live, rule: RuleRow, c: Case, messageId: number) {
  const chatId = String(chat.chat_id);
  const done: string[] = [];
  const failed: string[] = [];
  const attempt = async (label: string, task: () => Promise<unknown>) => {
    try {
      await task();
      done.push(label);
    } catch (e) {
      failed.push(`${label === 'deleted' ? 'delete' : label === 'kicked' ? 'kick' : 'ban'}: ${friendly(e)}`);
    }
  };
  const peer = await peerFor(guard, chatId);
  const isChannel = peer instanceof Api.InputPeerChannel;

  await attempt('deleted', () => isChannel
    ? guard.client.invoke(new Api.channels.DeleteMessages({ channel: peer, id: [messageId] }))
    : guard.client.invoke(new Api.messages.DeleteMessages({ id: [messageId], revoke: true })));

  if (rule.action !== 'delete') {
    const label = rule.action === 'ban' ? 'banned' : 'kicked';
    await attempt(label, async () => {
      const who = await participant(guard, peer, c, messageId);
      if (isChannel) {
        await guard.client.invoke(new Api.channels.EditBanned({ channel: peer, participant: who, bannedRights: new Api.ChatBannedRights({ untilDate: 0, viewMessages: true }) }));
        if (rule.action === 'kick') {
          // Kick = remove, then lift the ban so they could come back later.
          await sleep(800);
          await guard.client.invoke(new Api.channels.EditBanned({ channel: peer, participant: who, bannedRights: new Api.ChatBannedRights({ untilDate: 0 }) }));
        } else {
          // A banned spammer's other messages go too.
          await guard.client.invoke(new Api.channels.DeleteParticipantHistory({ channel: peer, participant: who })).catch(() => undefined);
        }
      } else if (peer instanceof Api.InputPeerChat && who instanceof Api.InputPeerUser) {
        await guard.client.invoke(new Api.messages.DeleteChatUser({ chatId: peer.chatId, userId: who, revokeHistory: rule.action === 'ban' }));
      } else {
        throw new Error('Only people can be removed.');
      }
    });
  }
  log('security', `${chat.title || chatId}: ${c.who.name || c.who.id} broke "${rule.pattern}" → ${done.join(', ') || 'nothing'}`);
  const reported = await report(guard, reportText({ chat: chat.title || chat.chat, who: c.who, rule, done, failed, joined: c.joined }));
  if (reported === true) done.push('reported');
  else if (reported) failed.push(`report: ${reported}`);
  // It worked when the removal worked; a report that could not be sent is noted but is not a failure.
  const removed = !failed.some((f) => !f.startsWith('report:'));
  await record(chat, rule, c, messageId, done, failed.join('; ') || null, removed ? 'ok' : 'failed');
}

async function record(chat: SecurityChatRow, rule: RuleRow, c: Case, messageId: number, actions: string[], detail: string | null, status: 'ok' | 'failed') {
  const { error } = await db.from('security_events').insert({
    security_chat_id: chat.id,
    chat_title: chat.title,
    rule_id: rule.id,
    rule_kind: rule.kind,
    pattern: rule.pattern,
    user_id: c.who.id ? Number(c.who.id) : null,
    user_name: c.who.name,
    username: c.who.username,
    message_id: messageId,
    preview: c.joined ? null : c.who.text?.slice(0, 500) ?? null,
    actions,
    status,
    detail,
  });
  if (error) logError('security events', error);
}

// Reports go out one at a time, a little apart, so a spam wave can't get the guard account limited.
const reports = new KeyedQueue();

/** True when sent; a reason when it failed; false when no team account is set. */
function report(from: Live, text: string): Promise<true | false | string> {
  if (!reportTo) return Promise.resolve(false);
  return reports.run(from.row.id, async () => {
    try {
      await from.client.sendMessage(/^-?\d+$/.test(reportTo) ? Number(reportTo) : reportTo.replace(/^@/, '').replace(/^https?:\/\/t\.me\//i, ''), { message: text });
      return true as const;
    } catch (e) {
      return friendly(e);
    } finally {
      await sleep(1500);
    }
  });
}

/** Sends a test report, so the team can see where reports will land. */
export async function testReport() {
  await refreshSecurity();
  if (!reportTo) throw new Error('Set the team account that receives reports first.');
  const guardId = chats.find((c) => c.guard_id && connected(c.guard_id))?.guard_id;
  const from = (guardId && connected(guardId)) || undefined;
  const sender = from ?? firstOnline();
  if (!sender) throw new Error('No account is online to send it.');
  const result = await report(sender, `🛡 Security · test\nReports from NS Trade will arrive here, sent by ${accountName(sender.row)}.`);
  if (result !== true) throw new Error(result || 'Not sent.');
  return { from: accountName(sender.row) };
}
