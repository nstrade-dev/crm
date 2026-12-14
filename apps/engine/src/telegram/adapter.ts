// The only file that knows about grammY / the Telegram Bot API. Everything else talks to
// TelegramBot and Incoming, so another transport (webhooks, Telegram Serverless) can replace this file.
import { autoRetry } from '@grammyjs/auto-retry';
import { Bot, InlineKeyboard, InputFile, type Context } from 'grammy';
import type { Message, ReactionTypeEmoji } from 'grammy/types';
import { errText, logError, sleep } from '../util.ts';

export interface IncomingMedia {
  type: 'photo' | 'video' | 'voice' | 'audio' | 'document' | 'sticker' | 'animation' | 'video_note';
  fileId: string;
  name: string;
  size: number;
}

export interface Incoming {
  kind: 'message' | 'business_message' | 'channel_post' | 'callback';
  edited: boolean;
  chatId: number;
  chatType: 'private' | 'group' | 'supergroup' | 'channel';
  messageId: number;
  businessConnectionId?: string;
  /** True when the business account owner (not the customer) wrote this message in a business chat. */
  fromOwner: boolean;
  from?: { id: number; name: string; username?: string; language?: string };
  text: string;
  media?: IncomingMedia;
}

export interface Button {
  text: string;
  url?: string;
  /** What a tap reports back (at most 64 bytes). Defaults to the button's own text. */
  data?: string;
}

export interface SendOptions {
  businessConnectionId?: string;
  buttons?: Button[][];
}

export interface OutgoingMedia {
  type: string;
  name: string;
  data: Buffer;
}

export interface BotProfile {
  name?: string;
  description?: string;
  about?: string;
  commands?: { command: string; description: string }[];
}

const ALLOWED_UPDATES = [
  'message',
  'edited_message',
  'callback_query',
  'business_connection',
  'business_message',
  'edited_business_message',
  'channel_post',
  'my_chat_member',
] as const;

const TEXT_LIMIT = 4096;
const CAPTION_LIMIT = 1024;
const MAX_DOWNLOAD = 20 * 1024 * 1024;

/** Keeps us under Telegram's limits: ~25 messages/second per bot and 1 message/second per chat. */
class Throttle {
  private nextGlobal = 0;
  private nextChat = new Map<number | string, number>();

  async wait(chatId: number | string) {
    const now = Date.now();
    const at = Math.max(now, this.nextGlobal, this.nextChat.get(chatId) ?? 0);
    this.nextGlobal = at + 40;
    this.nextChat.set(chatId, at + 1000);
    if (this.nextChat.size > 5000) {
      for (const [id, t] of this.nextChat) if (t < now) this.nextChat.delete(id);
    }
    if (at > now) await sleep(at - now);
  }
}

function mediaOf(msg: Message): IncomingMedia | undefined {
  const photo = msg.photo?.at(-1);
  if (photo) return { type: 'photo', fileId: photo.file_id, name: 'photo.jpg', size: photo.file_size ?? 0 };
  if (msg.video) return { type: 'video', fileId: msg.video.file_id, name: msg.video.file_name ?? 'video.mp4', size: msg.video.file_size ?? 0 };
  if (msg.voice) return { type: 'voice', fileId: msg.voice.file_id, name: 'voice.ogg', size: msg.voice.file_size ?? 0 };
  if (msg.audio) return { type: 'audio', fileId: msg.audio.file_id, name: msg.audio.file_name ?? 'audio.mp3', size: msg.audio.file_size ?? 0 };
  if (msg.animation) return { type: 'animation', fileId: msg.animation.file_id, name: msg.animation.file_name ?? 'animation.mp4', size: msg.animation.file_size ?? 0 };
  if (msg.document) return { type: 'document', fileId: msg.document.file_id, name: msg.document.file_name ?? 'file', size: msg.document.file_size ?? 0 };
  if (msg.video_note) return { type: 'video_note', fileId: msg.video_note.file_id, name: 'video.mp4', size: msg.video_note.file_size ?? 0 };
  if (msg.sticker) return { type: 'sticker', fileId: msg.sticker.file_id, name: msg.sticker.is_animated || msg.sticker.is_video ? 'sticker' : 'sticker.webp', size: msg.sticker.file_size ?? 0 };
  return undefined;
}

function toIncoming(msg: Message, kind: Incoming['kind'], edited: boolean): Incoming {
  const from = msg.from;
  return {
    kind,
    edited,
    chatId: msg.chat.id,
    chatType: msg.chat.type,
    messageId: msg.message_id,
    businessConnectionId: msg.business_connection_id,
    // In a business chat the chat id is the customer's id, so any other sender is the account owner.
    fromOwner: kind === 'business_message' && msg.chat.type === 'private' && from?.id !== msg.chat.id,
    from: from && {
      id: from.id,
      name: [from.first_name, from.last_name].filter(Boolean).join(' '),
      username: from.username,
      language: from.language_code,
    },
    text: msg.text ?? msg.caption ?? '',
    media: mediaOf(msg),
  };
}

function keyboard(buttons?: Button[][]): InlineKeyboard | undefined {
  if (!buttons?.length) return undefined;
  const kb = new InlineKeyboard();
  for (const row of buttons) {
    for (const b of row) {
      if (b.url) kb.url(b.text, b.url);
      else kb.text(b.text, b.data ?? Buffer.from(b.text).subarray(0, 64).toString());
    }
    kb.row();
  }
  return kb;
}

function splitText(text: string): string[] {
  const parts: string[] = [];
  let rest = text;
  while (rest.length > TEXT_LIMIT) {
    const cut = rest.lastIndexOf('\n', TEXT_LIMIT);
    const at = cut > TEXT_LIMIT / 2 ? cut : TEXT_LIMIT;
    parts.push(rest.slice(0, at));
    rest = rest.slice(at).trimStart();
  }
  if (rest) parts.push(rest);
  return parts;
}

export interface BotEvents {
  onIncoming(event: Incoming): void;
  onStopped(error?: string): void;
}

export class TelegramBot {
  private readonly bot: Bot;
  private readonly throttle = new Throttle();
  private stopping = false;

  constructor(
    private readonly token: string,
    private readonly events: BotEvents,
  ) {
    this.bot = new Bot(token);
    this.bot.api.config.use(autoRetry({ maxRetryAttempts: 3, maxDelaySeconds: 60 }));
    this.bot.catch((e) => logError('telegram', e.error));

    const emit = (msg: Message | undefined, kind: Incoming['kind'], edited = false) => {
      // Messages our own bot sent through a business connection come back as updates; we already have them.
      if (!msg || msg.sender_business_bot) return;
      this.events.onIncoming(toIncoming(msg, kind, edited));
    };
    this.bot.on('message', (ctx) => emit(ctx.message, 'message'));
    this.bot.on('edited_message', (ctx) => emit(ctx.editedMessage, 'message', true));
    this.bot.on('business_message', (ctx) => emit(ctx.businessMessage, 'business_message'));
    this.bot.on('edited_business_message', (ctx) => emit(ctx.editedBusinessMessage, 'business_message', true));
    this.bot.on('channel_post', (ctx) => emit(ctx.channelPost, 'channel_post'));
    this.bot.on('callback_query:data', (ctx) => this.onCallback(ctx));
  }

  /** A tapped button arrives like a message whose text is what the button carries (its label, or a menu address). */
  private async onCallback(ctx: Context) {
    const query = ctx.callbackQuery;
    const msg = query?.message;
    await ctx.answerCallbackQuery().catch(() => undefined);
    if (!query?.data || !msg) return;
    this.events.onIncoming({
      kind: 'callback',
      edited: false,
      chatId: msg.chat.id,
      chatType: msg.chat.type,
      messageId: msg.message_id,
      businessConnectionId: 'business_connection_id' in msg ? msg.business_connection_id : undefined,
      fromOwner: false,
      from: {
        id: query.from.id,
        name: [query.from.first_name, query.from.last_name].filter(Boolean).join(' '),
        username: query.from.username,
        language: query.from.language_code,
      },
      text: query.data,
    });
  }

  /** Verifies the token, then starts listening. Resolves once the bot's identity is known. */
  async start(): Promise<{ id: number; username: string; name: string }> {
    await this.bot.init();
    this.bot
      .start({ allowed_updates: [...ALLOWED_UPDATES] })
      .then(() => this.events.onStopped())
      .catch((e) => this.events.onStopped(this.stopping ? undefined : errText(e)));
    const me = this.bot.botInfo;
    return { id: me.id, username: me.username ?? '', name: me.first_name };
  }

  async stop() {
    this.stopping = true;
    await this.bot.stop().catch(() => undefined);
  }

  /** Sends text (split when too long). Returns the id of the last Telegram message. */
  async sendText(chatId: number | string, text: string, opts: SendOptions = {}): Promise<number> {
    const parts = splitText(text);
    let lastId = 0;
    for (const [i, part] of parts.entries()) {
      await this.throttle.wait(chatId);
      const sent = await this.bot.api.sendMessage(chatId, part, {
        business_connection_id: opts.businessConnectionId,
        reply_markup: i === parts.length - 1 ? keyboard(opts.buttons) : undefined,
      });
      lastId = sent.message_id;
    }
    return lastId;
  }

  /** Rewrites a message the bot sent earlier. False when Telegram refuses (too old, deleted, not a text message). */
  async editText(chatId: number | string, messageId: number, text: string, opts: SendOptions = {}): Promise<boolean> {
    if (text.length > TEXT_LIMIT) return false;
    try {
      await this.bot.api.editMessageText(chatId, messageId, text, {
        business_connection_id: opts.businessConnectionId,
        reply_markup: keyboard(opts.buttons),
      });
      return true;
    } catch (e) {
      // Tapping a button that leads to the screen already shown changes nothing, which Telegram reports as an error.
      return /not modified/i.test(errText(e));
    }
  }

  async sendMedia(chatId: number | string, media: OutgoingMedia, caption: string, opts: SendOptions = {}): Promise<number> {
    const fitsCaption = caption.length <= CAPTION_LIMIT;
    const file = new InputFile(media.data, media.name);
    const extra = {
      business_connection_id: opts.businessConnectionId,
      caption: fitsCaption && caption ? caption : undefined,
      reply_markup: fitsCaption ? keyboard(opts.buttons) : undefined,
    };
    await this.throttle.wait(chatId);
    const sent =
      media.type === 'photo' || media.type === 'image'
        ? await this.bot.api.sendPhoto(chatId, file, extra)
        : media.type === 'video'
          ? await this.bot.api.sendVideo(chatId, file, extra)
          : await this.bot.api.sendDocument(chatId, file, extra);
    return fitsCaption ? sent.message_id : this.sendText(chatId, caption, opts);
  }

  async typing(chatId: number, businessConnectionId?: string) {
    await this.bot.api.sendChatAction(chatId, 'typing', { business_connection_id: businessConnectionId }).catch(() => undefined);
  }

  /** Downloads a file a customer sent. Returns null when it is over Telegram's 20 MB bot limit. */
  async download(media: IncomingMedia): Promise<Buffer | null> {
    if (media.size > MAX_DOWNLOAD) return null;
    const file = await this.bot.api.getFile(media.fileId);
    if (!file.file_path) return null;
    const res = await fetch(`https://api.telegram.org/file/bot${this.token}/${file.file_path}`);
    if (!res.ok) throw new Error(`Telegram file download failed (HTTP ${res.status})`);
    return Buffer.from(await res.arrayBuffer());
  }

  async copyMessage(toChatId: number | string, fromChatId: number | string, messageId: number) {
    await this.throttle.wait(toChatId);
    await this.bot.api.copyMessage(toChatId, fromChatId, messageId);
  }

  async react(chatId: number | string, messageId: number, emoji: string) {
    await this.bot.api.setMessageReaction(chatId, messageId, [{ type: 'emoji', emoji } as ReactionTypeEmoji]);
  }

  /** Pushes the bot's public profile (name, texts, command menu) to Telegram. */
  async syncProfile(profile: BotProfile) {
    const me = await this.bot.api.getMe();
    if (profile.name && profile.name !== me.first_name) await this.bot.api.setMyName(profile.name);
    if (profile.description !== undefined) await this.bot.api.setMyDescription(profile.description);
    if (profile.about !== undefined) await this.bot.api.setMyShortDescription(profile.about);
    if (profile.commands) {
      await this.bot.api.setMyCommands(
        profile.commands
          .map((c) => ({ command: c.command.replace(/^\//, '').toLowerCase(), description: c.description || c.command }))
          .filter((c) => /^[a-z0-9_]{1,32}$/.test(c.command)),
      );
    }
    return { id: me.id, username: me.username ?? '' };
  }
}
