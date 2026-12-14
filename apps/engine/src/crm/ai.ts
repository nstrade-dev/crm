import { runAI } from '../ai/router.ts';
import { db, getSetting, must } from '../db.ts';
import type { ContactRow, ConversationRow, MessageRow } from '../types.ts';
import { truncate } from '../util.ts';

export const HANDOFF = 'HANDOFF';

const KB_INLINE_LIMIT = 12_000;
const KB_DOC_LIMIT = 2_500;

interface KbDoc {
  title: string;
  content: string;
}

/** Small knowledge bases go in whole; large ones are searched for the docs matching the customer's words. */
async function knowledge(query: string): Promise<string> {
  const docs = must(await db.from('kb_docs').select('title, content').eq('enabled', true)) as KbDoc[];
  let picked = docs;
  if (docs.reduce((n, d) => n + d.content.length, 0) > KB_INLINE_LIMIT) {
    const words = [...new Set(query.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [])].slice(0, 12);
    if (!words.length) return '';
    const found = must(
      await db
        .from('kb_docs')
        .select('title, content')
        .eq('enabled', true)
        .textSearch('search', words.join(' or '), { type: 'websearch', config: 'simple' })
        .limit(5),
    ) as KbDoc[];
    picked = found.map((d) => ({ title: d.title, content: truncate(d.content, KB_DOC_LIMIT) }));
  }
  return picked.map((d) => `## ${d.title}\n${d.content}`).join('\n\n');
}

type ReplyKind = 'auto' | 'suggest' | 'followup';

const RULES: Record<ReplyKind, string> = {
  auto: `Write the next reply to the customer. If the knowledge below does not contain the answer, or the customer asks for a human, reply with exactly ${HANDOFF} and nothing else.`,
  suggest: 'Draft the next reply for a human teammate to review and send. If the knowledge below does not cover it, draft a short, honest holding reply instead of guessing.',
  followup: 'The customer has gone quiet. Write one short, friendly follow-up message that moves the conversation forward without pressure.',
};

async function systemPrompt(kind: ReplyKind, query: string, extra = ''): Promise<string> {
  const persona = (await getSetting('crm.persona')) || 'You are a member of our customer support team, replying to a customer on Telegram.';
  const kb = await knowledge(query);
  return [
    persona,
    RULES[kind],
    'Reply in the language the customer writes in. Keep it brief and natural, plain text only (no markdown). Never invent facts, prices or promises. Output only the message text.',
    extra,
    kb ? `# Knowledge\n${kb}` : '# Knowledge\n(none yet)',
  ]
    .filter(Boolean)
    .join('\n\n');
}

async function transcript(conversationId: string): Promise<{ lines: string; lastInbound: string; contactName: string }> {
  const conv = must(
    await db.from('conversations').select('contact_id').eq('id', conversationId).single(),
  ) as Pick<ConversationRow, 'contact_id'>;
  const contact = must(await db.from('contacts').select('name').eq('id', conv.contact_id).single()) as Pick<ContactRow, 'name'>;
  const rows = must(
    await db
      .from('messages')
      .select('direction, sender_type, text, media')
      .eq('conversation_id', conversationId)
      .neq('sender_type', 'system')
      .order('created_at', { ascending: false })
      .limit(20),
  ) as Pick<MessageRow, 'direction' | 'sender_type' | 'text' | 'media'>[];
  rows.reverse();
  const lines = rows
    .map((m) => `${m.direction === 'in' ? 'Customer' : 'Us'}: ${m.text || `[${m.media?.type ?? 'attachment'}]`}`)
    .join('\n');
  const lastInbound = rows.findLast((m) => m.direction === 'in')?.text ?? '';
  return { lines, lastInbound, contactName: contact.name };
}

const SERVICES: Record<ReplyKind, string> = { auto: 'crm.auto_reply', suggest: 'crm.suggest', followup: 'crm.followup' };

export async function generateReply(conversationId: string, kind: ReplyKind, instruction = ''): Promise<string> {
  const t = await transcript(conversationId);
  return runAI({
    service: SERVICES[kind],
    system: await systemPrompt(kind, t.lastInbound, instruction),
    prompt: `Customer name: ${t.contactName || 'unknown'}\n\nConversation so far:\n${t.lines}`,
  });
}

export async function suggest(conversationId: string): Promise<string> {
  const draft = await generateReply(conversationId, 'suggest');
  must(await db.from('conversations').update({ ai_draft: draft }).eq('id', conversationId));
  return draft;
}

export async function summarize(conversationId: string): Promise<string> {
  const t = await transcript(conversationId);
  const summary = await runAI({
    service: 'crm.summary',
    system: 'You summarize customer support chats for teammates. Write 3 to 5 short bullet points starting with "• ": what the customer wants, what was agreed or answered, and what is still open. Plain text, no preamble.',
    prompt: t.lines || '(no messages yet)',
  });
  must(await db.from('conversations').update({ summary, summary_at: new Date().toISOString() }).eq('id', conversationId));
  return summary;
}

const isHandoff = (reply: string) => !reply || reply.replace(/[^A-Z]/g, '') === HANDOFF;

/** Answers a question exactly as the auto-reply would, without touching any conversation. Powers the Knowledge "Try it" box. */
export async function testKnowledge(question: string): Promise<{ text: string; handoff: boolean }> {
  const reply = await runAI({
    service: 'crm.auto_reply',
    system: await systemPrompt('auto', question),
    prompt: `Customer name: unknown\n\nConversation so far:\nCustomer: ${question}`,
  });
  return isHandoff(reply)
    ? { text: 'Not covered by the knowledge base. The AI would hand this chat to the team.', handoff: true }
    : { text: reply, handoff: false };
}

/** A note in the thread that only the team sees. It is never sent to Telegram. */
export async function systemMessage(conversationId: string, text: string) {
  must(await db.from('messages').insert({ conversation_id: conversationId, direction: 'out', sender_type: 'system', text, status: 'sent' }));
}

export async function queueOutbound(
  conversationId: string,
  message: { text: string; sender_type: 'bot' | 'ai' | 'agent'; sender_id?: string | null; buttons?: unknown; edit_message_id?: number },
) {
  must(
    await db.from('messages').insert({
      conversation_id: conversationId,
      direction: 'out',
      status: 'pending',
      sender_type: message.sender_type,
      sender_id: message.sender_id ?? null,
      text: message.text,
      buttons: message.buttons ?? null,
      edit_message_id: message.edit_message_id ?? null,
    }),
  );
}

/** Generates and sends an automatic reply, or hands the chat to the team when the AI is unsure. */
export async function autoReply(conversationId: string, isStale: () => boolean = () => false) {
  const reply = await generateReply(conversationId, 'auto');
  if (isStale()) return;
  if (isHandoff(reply)) {
    must(await db.from('conversations').update({ ai_mode: 'suggest', status: 'open', handler: 'team' }).eq('id', conversationId));
    await systemMessage(conversationId, 'AI handed off to the team');
    return;
  }
  await queueOutbound(conversationId, { text: reply, sender_type: 'ai' });
}
