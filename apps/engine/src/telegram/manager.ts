import { db, must, onChange } from '../db.ts';
import { handleInbound } from '../crm/inbound.ts';
import type { BotRow, ConversationRow, MessageRow } from '../types.ts';
import { errText, every, KeyedQueue, log, logError, safely } from '../util.ts';
import { dispatchEvent } from '../workflows/registry.ts';
import { TelegramBot, type Incoming } from './adapter.ts';

interface Running {
  row: BotRow;
  token: string;
  tg: TelegramBot;
}

const running = new Map<string, Running>();
const perChat = new KeyedQueue();
const perConversation = new KeyedQueue();
const syncQueue = new KeyedQueue();
const sending = new Set<string>();
/** Sent to Telegram but not yet marked as sent in the database, so a database hiccup can never cause a double send. */
const delivered = new Map<string, number>();
const failed = new Map<string, { token: string; at: number }>();
const OFFLINE_GRACE_MS = 2 * 60_000;
const RETRY_AFTER_MS = 5 * 60_000;

export function botById(botId: string | null): TelegramBot | null {
  return (botId && running.get(botId)?.tg) || null;
}

async function setStatus(row: BotRow, patch: Partial<Pick<BotRow, 'status' | 'status_detail' | 'username' | 'telegram_id'>>) {
  const changed = (Object.keys(patch) as (keyof typeof patch)[]).some((k) => patch[k] !== row[k]);
  if (!changed) return;
  Object.assign(row, patch);
  await db.from('bots').update(patch).eq('id', row.id);
}

function onIncoming(botId: string, event: Incoming) {
  const bot = running.get(botId);
  if (!bot) return;
  dispatchEvent(botId, event, bot.tg);
  // One chat at a time, in order, so a customer's messages are stored in the order they were sent.
  perChat.run(`${botId}:${event.chatId}`, () => handleInbound(bot.row, bot.tg, event)).catch((e) => logError(`inbound ${bot.row.name}`, e));
}

async function startBot(row: BotRow, token: string) {
  const tg = new TelegramBot(token, {
    onIncoming: (event) => onIncoming(row.id, event),
    onStopped: (error) => {
      if (running.get(row.id)?.tg !== tg) return;
      running.delete(row.id);
      if (!error) return;
      failed.set(row.id, { token, at: Date.now() });
      safely('bots', () => setStatus(row, { status: 'error', status_detail: error }));
    },
  });
  try {
    const me = await tg.start();
    running.set(row.id, { row, token, tg });
    failed.delete(row.id);
    await setStatus(row, { status: 'online', status_detail: null, username: me.username, telegram_id: me.id });
    log('bots', `@${me.username} online`);
  } catch (e) {
    failed.set(row.id, { token, at: Date.now() });
    await setStatus(row, { status: 'error', status_detail: errText(e) });
  }
}

async function stopBot(botId: string) {
  const bot = running.get(botId);
  if (!bot) return;
  running.delete(botId);
  await bot.tg.stop();
}

/** Makes the set of running bots match the dashboard: start, restart on a new token, or stop. */
async function syncBots() {
  const rows = must(await db.from('bots').select('*')) as BotRow[];
  const secrets = must(await db.from('secrets').select('key, value').like('key', 'bot:%')) as { key: string; value: string }[];
  const tokens = new Map(secrets.map((s) => [s.key.slice(4), s.value]));

  for (const id of [...running.keys()]) {
    if (!rows.some((r) => r.id === id)) await stopBot(id);
  }
  for (const row of rows) {
    const token = tokens.get(row.id);
    const current = running.get(row.id);
    if (!row.enabled || !token) {
      failed.delete(row.id);
      await stopBot(row.id);
      await setStatus(row, { status: 'offline', status_detail: row.enabled ? 'No token yet' : null });
    } else if (!current) {
      // After a failure (bad token, another server using the same bot) wait before trying the same token again.
      const failure = failed.get(row.id);
      if (failure?.token === token && Date.now() - failure.at < RETRY_AFTER_MS) continue;
      await startBot(row, token);
    } else if (current.token !== token) {
      await stopBot(row.id);
      await startBot(row, token);
    } else {
      current.row = row;
      await setStatus(row, { status: 'online', status_detail: null });
    }
  }
}

let syncWaiting = false;
/** Bot changes arrive in bursts; run one sync at a time and fold extra requests into the next run. */
function requestSync(): Promise<void> {
  if (syncWaiting) return Promise.resolve();
  syncWaiting = true;
  return syncQueue.run('sync', () => {
    syncWaiting = false;
    return syncBots();
  });
}


async function deliver(message: MessageRow) {
  const fail = async (error: string) =>
    void (await db.from('messages').update({ status: 'failed', error: error.slice(0, 500) }).eq('id', message.id).eq('status', 'pending'));

  const markSent = async (telegramId: number) => {
    delivered.set(message.id, telegramId);
    must(await db.from('messages').update({ status: 'sent', telegram_message_id: telegramId, error: null }).eq('id', message.id));
    delivered.delete(message.id);
  };
  const already = delivered.get(message.id);
  if (already !== undefined) return markSent(already);

  if (message.sender_type === 'system') {
    await db.from('messages').update({ status: 'sent' }).eq('id', message.id);
    return;
  }
  const conv = must(
    await db.from('conversations').select('bot_id, chat_id, business_connection_id').eq('id', message.conversation_id).single(),
  ) as Pick<ConversationRow, 'bot_id' | 'chat_id' | 'business_connection_id'>;
  const tg = botById(conv.bot_id);
  if (!tg) {
    if (Date.now() - Date.parse(message.created_at) > OFFLINE_GRACE_MS) await fail('The bot is offline');
    return;
  }

  let telegramId: number;
  try {
    const opts = { businessConnectionId: conv.business_connection_id ?? undefined, buttons: message.buttons ?? undefined };
    if (message.media?.path) {
      const file = await db.storage.from('chat').download(message.media.path);
      if (file.error) throw new Error(`Attachment not found: ${file.error.message}`);
      const data = Buffer.from(await file.data.arrayBuffer());
      telegramId = await tg.sendMedia(conv.chat_id, { type: message.media.type, name: message.media.name, data }, message.text, opts);
    } else if (message.text) {
      const edited = message.edit_message_id && (await tg.editText(conv.chat_id, message.edit_message_id, message.text, opts));
      telegramId = edited ? message.edit_message_id! : await tg.sendText(conv.chat_id, message.text, opts);
    } else {
      return fail('Nothing to send');
    }
    delivered.set(message.id, telegramId);
  } catch (e) {
    return fail(errText(e));
  }
  await markSent(telegramId);
}

/** Sends every message waiting in the outbox, in order within each conversation. */
async function flushOutbox() {
  const pending = must(
    await db.from('messages').select('*').eq('status', 'pending').eq('direction', 'out').order('created_at').limit(100),
  ) as MessageRow[];
  for (const message of pending) {
    if (sending.has(message.id)) continue;
    sending.add(message.id);
    perConversation
      .run(message.conversation_id, () => deliver(message))
      .catch((e) => logError('outbox', e))
      .finally(() => sending.delete(message.id));
  }
}

export async function syncBotProfile(botId: string) {
  // A bot that was added seconds ago may not have been started yet: pick up its token now.
  if (!botById(botId)) await syncQueue.run('sync', syncBots);
  const tg = botById(botId);
  if (!tg) throw new Error('The bot is not online. Check its token and that it is switched on.');
  const row = must(await db.from('bots').select('*').eq('id', botId).single()) as BotRow;
  const me = await tg.syncProfile({ name: row.name, description: row.description, about: row.about, commands: row.commands });
  must(await db.from('bots').update({ username: me.username, telegram_id: me.id }).eq('id', botId));
  return { username: me.username };
}

export function startTelegram() {
  onChange('bots', '*', () => safely('bots', requestSync));
  onChange('messages', 'INSERT', (change) => {
    if ((change.new as Partial<MessageRow>).status === 'pending') safely('outbox', flushOutbox);
  });
  const timers = [every('bots', 10_000, requestSync), every('outbox', 3_000, flushOutbox)];
  return async () => {
    timers.forEach(clearInterval);
    await Promise.all([...running.keys()].map(stopBot));
  };
}
