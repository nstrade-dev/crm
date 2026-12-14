import { db, must, onChange } from '../db.ts';
import type { Incoming, TelegramBot } from '../telegram/adapter.ts';
import type { WorkflowRow } from '../types.ts';
import { errText, every, safely } from '../util.ts';
import { news } from './news.ts';
import { reaction } from './reaction.ts';
import { relay } from './relay.ts';
import type { Plugin } from './types.ts';

const plugins = new Map<string, Plugin>([relay, reaction, news].map((p) => [p.kind, p]));

let active: WorkflowRow[] = [];
const lastNoted = new Map<string, number>();

async function reload() {
  active = must(await db.from('workflows').select('id, kind, name, enabled, bot_id, config, schedule').eq('enabled', true)) as WorkflowRow[];
}

async function note(workflowId: string, result: string) {
  await db.from('workflows').update({ last_run_at: new Date().toISOString(), last_result: result.slice(0, 500) }).eq('id', workflowId);
}

/** Hands a Telegram event to every enabled workflow attached to that bot. */
export function dispatchEvent(botId: string, event: Incoming, tg: TelegramBot) {
  for (const workflow of active) {
    const plugin = plugins.get(workflow.kind);
    if (workflow.bot_id !== botId || !plugin?.onEvent) continue;
    plugin
      .onEvent(workflow, event, tg)
      .then(() => {
        // Event-driven workflows can fire many times a second; record "last ran" at most once a minute.
        if (Date.now() - (lastNoted.get(workflow.id) ?? 0) < 60_000) return;
        lastNoted.set(workflow.id, Date.now());
        return note(workflow.id, 'OK');
      })
      .catch((e) => note(workflow.id, `Failed: ${errText(e)}`));
  }
}

export async function runWorkflow(workflowId: string, botFor: (botId: string | null) => TelegramBot | null): Promise<string> {
  const workflow = must(
    await db.from('workflows').select('id, kind, name, enabled, bot_id, config, schedule').eq('id', workflowId).single(),
  ) as WorkflowRow;
  const plugin = plugins.get(workflow.kind);
  if (!plugin) throw new Error(`Unknown workflow kind "${workflow.kind}"`);
  if (!plugin.run) return 'This workflow reacts to messages on its own; there is nothing to run';
  try {
    const result = await plugin.run(workflow, botFor(workflow.bot_id));
    await note(workflow.id, result);
    return result;
  } catch (e) {
    await note(workflow.id, `Failed: ${errText(e)}`);
    throw e;
  }
}

export function scheduledWorkflows(): WorkflowRow[] {
  return active.filter((w) => w.schedule && plugins.get(w.kind)?.run);
}

export function startWorkflows() {
  onChange('workflows', '*', () => safely('workflows', reload));
  return every('workflows', 30_000, reload);
}
