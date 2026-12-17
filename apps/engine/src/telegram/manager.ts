import { db, must, onChange } from '../db.ts';
import { handleInbound } from '../crm/inbound.ts';
import type { BotRow, MessageRow } from '../types.ts';
import { errText, every, KeyedQueue, log, logError, safely } from '../util.ts';
import { dispatchEvent } from '../workflows/registry.ts';
import { TelegramBot, type Incoming } from './adapter.ts';
import { flushOutbox } from './outbox.ts';

interface Running {
  row: BotRow;
  token: string;
  tg: TelegramBot;
}

const running = new Map<string, Running>();
const perChat = new KeyedQueue();
const syncQueue = new KeyedQueue();
const failed = new Map<string, { token: string; at: number }>();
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
    if ((change.new as Partial<MessageRow>).status === 'pending') safely('outbox', () => flushOutbox(botById));
  });
  const timers = [every('bots', 10_000, requestSync), every('outbox', 3_000, () => flushOutbox(botById))];
  return async () => {
    timers.forEach(clearInterval);
    await Promise.all([...running.keys()].map(stopBot));
  };
}
