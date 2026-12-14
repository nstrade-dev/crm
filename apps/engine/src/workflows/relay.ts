import { sameChat, type Plugin } from './types.ts';

export const relay: Plugin = {
  kind: 'relay',
  label: 'Relay messages',
  config: {
    source_chat_id: 'Chat, group or channel to listen to',
    target_chat_id: 'Where each message is copied to',
  },
  async onEvent(workflow, event, tg) {
    const { source_chat_id, target_chat_id } = workflow.config as { source_chat_id?: string | number; target_chat_id?: string | number };
    if (event.edited || event.kind === 'callback' || !target_chat_id || !sameChat(source_chat_id, event.chatId)) return;
    await tg.copyMessage(target_chat_id, event.chatId, event.messageId);
  },
};
