// The outbox: every message the team, the bot or the AI writes is saved as "pending" first; this sends it to Telegram.
import { db, must } from '../db.ts';
import type { ConversationRow, MessageRow } from '../types.ts';
import { errText, KeyedQueue, logError } from '../util.ts';
import type { TelegramBot } from './adapter.ts';

type BotLookup = (botId: string | null) => TelegramBot | null;

const perConversation = new KeyedQueue();
const sending = new Set<string>();
/** Sent to Telegram but not yet marked as sent in the database, so a database hiccup can never cause a double send. */
const delivered = new Map<string, number>();
const OFFLINE_GRACE_MS = 2 * 60_000;

/** Sends one outbox message, then records the result on it. */
export async function deliver(message: MessageRow, botFor: BotLookup) {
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
  const tg = botFor(conv.bot_id);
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
export async function flushOutbox(botFor: BotLookup) {
  const pending = must(
    await db.from('messages').select('*').eq('status', 'pending').eq('direction', 'out').order('created_at').limit(100),
  ) as MessageRow[];
  for (const message of pending) {
    if (sending.has(message.id)) continue;
    sending.add(message.id);
    perConversation
      .run(message.conversation_id, () => deliver(message, botFor))
      .catch((e) => logError('outbox', e))
      .finally(() => sending.delete(message.id));
  }
}
