import { db, must } from '../db.ts';
import type { ConversationRow } from '../types.ts';
import { logError } from '../util.ts';
import { generateReply, queueOutbound } from './ai.ts';

interface Followup {
  id: string;
  conversation_id: string;
  body: string;
  rule_id: string | null;
  created_by: string | null;
  created_at: string;
}

interface Rule {
  id: string;
  after_hours: number;
  max_times: number;
  instruction: string;
  mode: 'suggest' | 'auto';
}

type QuietConversation = Pick<ConversationRow, 'id' | 'last_inbound_at' | 'last_outbound_at'>;

/** Sends follow-ups whose time has come, unless the customer already wrote back. */
async function sendDue() {
  const due = must(
    await db
      .from('followups')
      .select('id, conversation_id, body, rule_id, created_by, created_at')
      .eq('status', 'scheduled')
      .lte('due_at', new Date().toISOString())
      .order('due_at')
      .limit(50),
  ) as Followup[];

  for (const followup of due) {
    try {
      const conv = must(
        await db.from('conversations').select('last_inbound_at').eq('id', followup.conversation_id).single(),
      ) as Pick<ConversationRow, 'last_inbound_at'>;
      const replied = conv.last_inbound_at !== null && Date.parse(conv.last_inbound_at) > Date.parse(followup.created_at);
      // Claim first: if two runs ever overlap, only one of them wins the row.
      const claimed = must(
        await db.from('followups').update({ status: replied ? 'skipped' : 'sent' }).eq('id', followup.id).eq('status', 'scheduled').select('id'),
      ) as unknown[];
      if (replied || !claimed.length) continue;

      if (followup.body) {
        await queueOutbound(followup.conversation_id, { text: followup.body, sender_type: 'agent', sender_id: followup.created_by });
        continue;
      }
      const rule = followup.rule_id
        ? (must(await db.from('followup_rules').select('instruction').eq('id', followup.rule_id).maybeSingle()) as { instruction: string } | null)
        : null;
      const text = await generateReply(followup.conversation_id, 'followup', rule?.instruction);
      await queueOutbound(followup.conversation_id, { text, sender_type: 'ai' });
    } catch (e) {
      logError('followup', e);
      await db.from('followups').update({ status: 'skipped' }).eq('id', followup.id);
    }
  }
}

/** Smart follow-up: finds open chats where we spoke last and the customer has been quiet long enough. */
async function applyRules() {
  const rules = must(await db.from('followup_rules').select('id, after_hours, max_times, instruction, mode').eq('enabled', true)) as Rule[];
  for (const rule of rules) {
    const quietSince = new Date(Date.now() - rule.after_hours * 3_600_000).toISOString();
    const candidates = must(
      await db
        .from('conversations')
        .select('id, last_inbound_at, last_outbound_at')
        .eq('status', 'open')
        .not('last_inbound_at', 'is', null)
        .lte('last_outbound_at', quietSince)
        .order('last_outbound_at')
        .limit(200),
    ) as QuietConversation[];
    const quiet = candidates.filter((c) => c.last_outbound_at! > c.last_inbound_at!);
    if (!quiet.length) continue;

    const history = must(
      await db
        .from('followups')
        .select('conversation_id, created_at')
        .eq('rule_id', rule.id)
        .in('conversation_id', quiet.map((c) => c.id)),
    ) as { conversation_id: string; created_at: string }[];

    for (const conv of quiet) {
      // Only nudges since the customer's last message count, and each nudge waits the full quiet period again.
      const nudges = history.filter((f) => f.conversation_id === conv.id && f.created_at > conv.last_inbound_at!);
      if (nudges.length >= rule.max_times || nudges.some((f) => f.created_at > quietSince)) continue;
      try {
        if (rule.mode === 'auto') {
          must(await db.from('followups').insert({ conversation_id: conv.id, due_at: new Date().toISOString(), rule_id: rule.id, created_by: null }));
        } else {
          const draft = await generateReply(conv.id, 'followup', rule.instruction);
          must(await db.from('conversations').update({ ai_draft: draft }).eq('id', conv.id));
          must(
            await db.from('followups').insert({ conversation_id: conv.id, due_at: new Date().toISOString(), rule_id: rule.id, status: 'skipped', created_by: null }),
          );
        }
      } catch (e) {
        logError('followup rule', e);
      }
    }
  }
}

export async function runFollowups() {
  await applyRules();
  await sendDue();
}
