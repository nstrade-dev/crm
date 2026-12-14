import { db, must } from '../db.ts';
import type { ContactRow, ConversationRow } from '../types.ts';
import { safely, sleep } from '../util.ts';
import { autoReply, queueOutbound, systemMessage } from './ai.ts';

interface Trigger {
  type: 'command' | 'keyword' | 'first_message' | 'any_message';
  value?: string;
}

type Step =
  | { type: 'message'; text: string; buttons?: unknown }
  | { type: 'tag'; tag: string }
  | { type: 'assign'; profile_id: string }
  | { type: 'ticket'; title: string }
  | { type: 'ai_reply' }
  | { type: 'handoff' }
  | { type: 'wait'; seconds: number };

interface Flow {
  id: string;
  name: string;
  trigger: Trigger;
  steps: Step[];
}

async function matches(trigger: Trigger, text: string, conversationId: string): Promise<boolean> {
  const value = (trigger.value ?? '').trim().toLowerCase();
  switch (trigger.type) {
    case 'command': {
      const command = text.trim().split(/\s+/)[0]?.split('@')[0]?.toLowerCase();
      return Boolean(value) && command === `/${value.replace(/^\//, '')}`;
    }
    case 'keyword': {
      const haystack = text.toLowerCase();
      return value
        .split(',')
        .map((k) => k.trim())
        .filter(Boolean)
        .some((k) => haystack.includes(k));
    }
    case 'first_message': {
      const { count } = await db
        .from('messages')
        .select('id', { count: 'exact', head: true })
        .eq('conversation_id', conversationId)
        .eq('direction', 'in');
      return count === 1;
    }
    case 'any_message':
      return true;
    default:
      return false;
  }
}

/** Puts a tag on a customer, creating the tag the first time it is used. */
export async function tagContact(contactId: string, tagName: string) {
  const name = tagName.trim();
  if (!name) return;
  must(await db.from('tags').upsert({ name }, { onConflict: 'name', ignoreDuplicates: true }));
  const tag = must(await db.from('tags').select('id').eq('name', name).single()) as { id: string };
  must(await db.from('contact_tags').upsert({ contact_id: contactId, tag_id: tag.id }, { ignoreDuplicates: true }));
}

async function runStep(step: Step, conv: ConversationRow, contact: ContactRow) {
  switch (step.type) {
    case 'message':
      await queueOutbound(conv.id, {
        text: step.text.replaceAll('{name}', contact.name || 'there'),
        sender_type: 'bot',
        buttons: step.buttons,
      });
      break;
    case 'tag':
      await tagContact(contact.id, step.tag);
      break;
    case 'assign':
      must(await db.from('conversations').update({ assignee_id: step.profile_id }).eq('id', conv.id));
      break;
    case 'ticket':
      must(
        await db.from('tickets').insert({
          title: step.title.replaceAll('{name}', contact.name || 'customer'),
          conversation_id: conv.id,
          contact_id: contact.id,
        }),
      );
      break;
    case 'ai_reply':
      await autoReply(conv.id);
      break;
    case 'handoff':
      must(await db.from('conversations').update({ ai_mode: 'off', status: 'open', handler: 'team' }).eq('id', conv.id));
      await systemMessage(conv.id, 'Handed off to the team');
      break;
    case 'wait':
      await sleep(Math.min(Math.max(Number(step.seconds) || 0, 0), 60) * 1000);
      break;
  }
}

/** Runs the first chatbot flow whose trigger fits this message. Returns true when one took over. */
export async function runFlows(conv: ConversationRow, contact: ContactRow, text: string): Promise<boolean> {
  const flows = must(
    await db
      .from('flows')
      .select('id, name, trigger, steps')
      .eq('enabled', true)
      .or(`bot_id.is.null,bot_id.eq.${conv.bot_id}`)
      .order('position'),
  ) as Flow[];

  for (const flow of flows) {
    if (!(await matches(flow.trigger, text, conv.id))) continue;
    // Steps run in the background so a "wait" never holds up the customer's next message.
    safely(`flow ${flow.name}`, async () => {
      for (const step of flow.steps ?? []) await runStep(step, conv, contact);
    });
    return true;
  }
  return false;
}
