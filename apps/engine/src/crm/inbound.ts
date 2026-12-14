import { randomUUID } from 'node:crypto';
import { db, must } from '../db.ts';
import type { Incoming, TelegramBot } from '../telegram/adapter.ts';
import type { AiMode, BotRow, ContactRow, ConversationRow } from '../types.ts';
import { logError, safely } from '../util.ts';
import { autoReply, suggest } from './ai.ts';
import { runFlows } from './flows.ts';
import { clickFrom, fromLink } from './links.ts';
import { menuFor, onTyped, openScreen, parseTap, ROOT, tapLabel } from './menu.ts';

const AI_DEBOUNCE_MS = 4_000;
const aiTimers = new Map<string, NodeJS.Timeout>();

async function findOrCreateContact(event: Incoming): Promise<ContactRow> {
  // In a private chat the chat id is the customer's Telegram id, whoever sent this particular message.
  const telegramId = event.chatId;
  const seen = { last_seen_at: new Date().toISOString() };
  const existing = must(await db.from('contacts').select('*').eq('telegram_id', telegramId).maybeSingle()) as ContactRow | null;
  if (existing) {
    if (!event.fromOwner) {
      safely('contact', async () =>
        must(await db.from('contacts').update({ ...seen, username: event.from?.username ?? existing.username }).eq('id', existing.id)),
      );
    }
    return existing;
  }
  const profile = event.fromOwner ? undefined : event.from;
  return must(
    await db
      .from('contacts')
      .insert({ telegram_id: telegramId, name: profile?.name ?? '', username: profile?.username ?? null, language: profile?.language ?? null, ...seen })
      .select()
      .single(),
  ) as ContactRow;
}

async function findConversation(botId: string, event: Incoming): Promise<ConversationRow | null> {
  let query = db.from('conversations').select('*').eq('bot_id', botId).eq('chat_id', event.chatId);
  query = event.businessConnectionId
    ? query.eq('business_connection_id', event.businessConnectionId)
    : query.is('business_connection_id', null);
  return must(await query.maybeSingle()) as ConversationRow | null;
}

async function findOrCreateConversation(botId: string, contact: ContactRow, event: Incoming): Promise<ConversationRow> {
  const existing = await findConversation(botId, event);
  if (existing) return existing;
  const created = await db
    .from('conversations')
    .insert({ bot_id: botId, contact_id: contact.id, chat_id: event.chatId, business_connection_id: event.businessConnectionId ?? null })
    .select()
    .single();
  if (created.error) {
    const raced = await findConversation(botId, event);
    if (raced) return raced;
  }
  return must(created) as ConversationRow;
}

async function storeMedia(tg: TelegramBot, conversationId: string, event: Incoming) {
  const media = event.media;
  if (!media) return null;
  const stored: { type: string; name: string; path?: string } = { type: media.type, name: media.name };
  try {
    const data = await tg.download(media);
    if (data) {
      const path = `${conversationId}/${randomUUID()}-${media.name.replace(/[^\w.-]+/g, '_')}`;
      must(await db.storage.from('chat').upload(path, data));
      stored.path = path;
    }
  } catch (e) {
    logError('media', e);
  }
  return stored;
}

function scheduleAi(conv: ConversationRow, mode: AiMode, tg: TelegramBot) {
  if (mode === 'off') return;
  clearTimeout(aiTimers.get(conv.id));
  const timer = setTimeout(() => {
    aiTimers.delete(conv.id);
    safely('ai reply', async () => {
      if (mode === 'suggest') return void (await suggest(conv.id));
      await tg.typing(conv.chat_id, conv.business_connection_id ?? undefined);
      // If the customer wrote again while the AI was thinking, a newer timer owns the reply.
      await autoReply(conv.id, () => aiTimers.has(conv.id));
    });
  }, AI_DEBOUNCE_MS);
  aiTimers.set(conv.id, timer);
}

/** Stores a customer's message in the CRM, then lets the chatbot menu, flows and the AI react to it. */
export async function handleInbound(bot: BotRow, tg: TelegramBot, event: Incoming) {
  if (event.chatType !== 'private' || event.kind === 'channel_post') return;
  // Telegram also reports things like pinned-message notices; only real content belongs in the inbox.
  if (!event.text && !event.media) return;

  // A tap on a chatbot menu button. Taps on a menu that has since been switched off are ignored.
  const tap = event.kind === 'callback' ? parseTap(event.text) : null;
  const menu = await menuFor(bot.id);
  if (tap && !menu) return;

  const contact = await findOrCreateContact(event);
  if (contact.blocked) return;
  const conv = await findOrCreateConversation(bot.id, contact, event);

  if (event.edited) {
    const media = event.media ? await storeMedia(tg, conv.id, event) : undefined;
    must(
      await db
        .from('messages')
        .update({ text: event.text, ...(media ? { media } : {}) })
        .eq('conversation_id', conv.id)
        .eq('telegram_message_id', event.messageId),
    );
    return;
  }

  const fromOwner = event.fromOwner;
  // A tracking link's "/start c<click id>" is stored as a plain "/start": the id means nothing to the team.
  const text = !fromOwner && clickFrom(event.text) ? '/start' : event.text;
  must(
    await db.from('messages').insert({
      conversation_id: conv.id,
      direction: fromOwner ? 'out' : 'in',
      sender_type: fromOwner ? 'agent' : 'contact',
      status: fromOwner ? 'sent' : 'received',
      text: tap && menu ? tapLabel(menu, tap) : text,
      media: await storeMedia(tg, conv.id, event),
      // A tapped button reuses the id of the message it sits on, so it is not recorded as a Telegram message.
      telegram_message_id: event.kind === 'callback' ? null : event.messageId,
    }),
  );
  if (fromOwner) return;

  if (tap && menu) return openScreen(menu, conv, contact, tap.id, event.messageId);

  // Arrived through a tracking link: open the screen that link points to.
  const via = await fromLink(conv, event.text, Boolean(event.businessConnectionId));
  if (via && menu && (via.screen || via.bot)) {
    if (conv.handler !== 'bot') must(await db.from('conversations').update({ handler: 'bot' }).eq('id', conv.id));
    return openScreen(menu, { ...conv, handler: 'bot' }, contact, via.screen ?? ROOT);
  }

  if (await runFlows(conv, contact, text)) return;

  let mode = conv.ai_mode ?? bot.ai_mode;
  if (menu) {
    const next = await onTyped(menu, conv, contact, text);
    if (next === 'done') return;
    // With the team in charge the AI may still draft replies for them, but it never answers on its own.
    mode = next === 'ai' ? 'auto' : (conv.ai_mode ?? (bot.ai_mode === 'auto' ? 'suggest' : bot.ai_mode));
  }
  scheduleAi(conv, mode, tg);
}
