import { testMeta } from './crm/meta.ts';
import { runAI } from './ai/router.ts';
import { runAnalysis } from './content/analysis.ts';
import { generateContent, generateIdeas } from './content/generate.ts';
import { suggest, summarize, testKnowledge } from './crm/ai.ts';
import { db, must, onChange } from './db.ts';
import { env } from './env.ts';
import { inviteTeammate } from './team.ts';
import { botById, syncBotProfile } from './telegram/manager.ts';
import type { JobRow } from './types.ts';
import { errText, every, log, safely } from './util.ts';
import { runWorkflow } from './workflows/registry.ts';

type Handler = (job: JobRow) => Promise<unknown>;

const text = (job: JobRow, key: string): string => {
  const value = job.payload[key];
  if (typeof value !== 'string' || !value) throw new Error(`"${key}" is required`);
  return value;
};

/** Every kind of work the dashboard can ask for. A new job type is one new line here. */
const handlers: Record<string, Handler> = {
  'crm.summarize': async (job) => ({ summary: await summarize(text(job, 'conversation_id')) }),
  'crm.suggest': async (job) => ({ draft: await suggest(text(job, 'conversation_id')) }),
  'kb.test': (job) => testKnowledge(text(job, 'question')),
  'bot.sync': (job) => syncBotProfile(text(job, 'bot_id')),
  'team.invite': inviteTeammate,
  'content.ideas': (job) => generateIdeas(job.payload),
  'content.generate': (job) => generateContent(job.payload),
  'analysis.run': (job) => runAnalysis(job.payload),
  'workflow.run': async (job) => ({ result: await runWorkflow(text(job, 'workflow_id'), botById) }),
  'meta.test': (job) => testMeta(typeof job.payload.link_id === 'string' ? job.payload.link_id : undefined),
  'ai.test': async (job) => {
    const started = Date.now();
    const answer = await runAI({ service: text(job, 'service'), prompt: 'Reply with one short friendly sentence confirming you are working.' });
    return { text: answer, ms: Date.now() - started };
  },
};

let active = 0;

async function runJob(job: JobRow) {
  const finish = (patch: Record<string, unknown>) =>
    db.from('jobs').update({ ...patch, finished_at: new Date().toISOString() }).eq('id', job.id);
  try {
    const handler = handlers[job.type];
    if (!handler) throw new Error(`Unknown job type "${job.type}"`);
    const result = await handler(job);
    await finish({ status: 'done', result: result ?? {} });
  } catch (e) {
    log('jobs', `${job.type} failed: ${errText(e)}`);
    await finish({ status: 'failed', error: errText(e).slice(0, 2000) });
  }
}

async function drain() {
  const room = env.jobConcurrency - active;
  if (room <= 0) return;
  const queued = must(
    await db.from('jobs').select('id').eq('status', 'queued').lte('run_at', new Date().toISOString()).order('created_at').limit(room),
  ) as { id: string }[];

  for (const { id } of queued) {
    if (active >= env.jobConcurrency) break;
    // The status check makes the claim atomic: a job can only ever be picked up once.
    const claimed = must(
      await db
        .from('jobs')
        .update({ status: 'running', started_at: new Date().toISOString() })
        .eq('id', id)
        .eq('status', 'queued')
        .select('id, type, payload, created_by'),
    ) as JobRow[];
    const job = claimed[0];
    if (!job) continue;
    active++;
    void runJob(job).finally(() => {
      active--;
      safely('jobs', drain);
    });
  }
}

export async function startJobs() {
  must(
    await db.from('jobs').update({ status: 'failed', error: 'engine restarted', finished_at: new Date().toISOString() }).eq('status', 'running'),
  );
  onChange('jobs', 'INSERT', () => safely('jobs', drain));
  return every('jobs', 5_000, drain);
}
