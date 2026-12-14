import { sameChat, type Plugin } from './types.ts';

export const reaction: Plugin = {
  kind: 'reaction',
  label: 'Auto reaction',
  config: {
    chat_id: 'Channel or group to react in',
    emoji: 'Reaction emoji, e.g. 🔥',
  },
  async onEvent(workflow, event, tg) {
    const { chat_id, emoji } = workflow.config as { chat_id?: string | number; emoji?: string };
    if (event.edited || event.kind === 'callback' || event.chatType === 'private' || !sameChat(chat_id, event.chatId)) return;
    await tg.react(event.chatId, event.messageId, emoji || '👍');
  },
};
