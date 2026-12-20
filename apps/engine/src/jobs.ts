import { testMeta } from './crm/meta.ts';
import { runAI } from './ai/router.ts';
import { runAnalysis } from './content/analysis.ts';
import { generateContent, generateIdeas } from './content/generate.ts';
import { suggest, summarize, testKnowledge } from './crm/ai.ts';
import { env } from './env.ts';
import { inviteTeammate } from './team.ts';
import { botById, syncBotProfile } from './telegram/manager.ts';
import { runWorkflow } from './workflows/registry.ts';
import { REACTION_JOBS, startQueue, text, type Handler } from './queue.ts';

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

export function startJobs() {
  return startQueue({ handlers, concurrency: env.jobConcurrency, mine: (q) => q.not('type', 'like', `${REACTION_JOBS}%`) }, 'engine');
}
