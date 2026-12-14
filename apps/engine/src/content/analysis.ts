import { runAI } from '../ai/router.ts';
import { db, must } from '../db.ts';
import type { ContentRow, ProjectRow } from '../types.ts';
import { truncate } from '../util.ts';
import { brandBrief, generalInstruction } from './workspace.ts';

interface Analysis {
  id: string;
  name: string;
  project_id: string | null;
  instruction: string;
  apply_learnings: boolean;
}

const LEARNINGS_MARK = '===LEARNINGS===';
const WINDOW_DAYS = 90;

type Piece = Pick<ContentRow, 'project_id' | 'platform' | 'format' | 'status' | 'brief' | 'caption' | 'metrics' | 'published_at'>;

/** Reads recent content and its numbers, writes a report, and (optionally) feeds the lessons back into the brand. */
export async function runAnalysis(payload: Record<string, unknown>) {
  const analysis = must(await db.from('analyses').select('*').eq('id', String(payload.analysis_id)).single()) as Analysis;
  const since = new Date(Date.now() - WINDOW_DAYS * 86_400_000).toISOString();

  let projectsQuery = db.from('projects').select('*').eq('archived', false);
  if (analysis.project_id) projectsQuery = projectsQuery.eq('id', analysis.project_id);
  const projects = must(await projectsQuery) as ProjectRow[];

  let contentQuery = db
    .from('content')
    .select('project_id, platform, format, status, brief, caption, metrics, published_at')
    .gte('created_at', since)
    .in('status', ['published', 'scheduled', 'ready'])
    .order('created_at', { ascending: false })
    .limit(400);
  if (analysis.project_id) contentQuery = contentQuery.eq('project_id', analysis.project_id);
  const pieces = must(await contentQuery) as Piece[];

  const data = projects.map((p) => ({
    brand: p.name,
    niche: p.niche,
    previous_learnings: p.learnings,
    content: pieces
      .filter((c) => c.project_id === p.id)
      .map((c) => ({
        platform: c.platform,
        format: c.format,
        status: c.status,
        published_at: c.published_at,
        brief: truncate(c.brief, 300),
        caption: truncate(c.caption, 300),
        metrics: c.metrics,
      })),
  }));

  const single = analysis.project_id ? projects[0] : undefined;
  const wantsLearnings = Boolean(single && analysis.apply_learnings);
  const report = await runAI({
    service: 'content.analysis',
    timeoutMs: 10 * 60_000,
    system: [await generalInstruction(), single && brandBrief(single)].filter(Boolean).join('\n\n'),
    prompt: [
      `You are the content analyst. Study the last ${WINDOW_DAYS} days of content and its engagement numbers below.`,
      analysis.instruction && `Focus requested by the team: ${analysis.instruction}`,
      'Write a concise markdown report with these sections: "What worked", "What didn\'t", "Next experiments" (specific, testable ideas). Base every claim on the data; where metrics are missing or too thin to conclude anything, say so plainly instead of guessing.',
      wantsLearnings &&
        `After the report, add a line containing only ${LEARNINGS_MARK} and then a compact list (at most 12 bullets) of durable lessons for this brand's future content. It replaces the previous learnings, so carry over the old ones that still hold.`,
      `Data:\n${JSON.stringify(data)}`,
    ]
      .filter(Boolean)
      .join('\n\n'),
  });

  const [body = '', learnings = ''] = report.split(LEARNINGS_MARK).map((part) => part.trim());
  must(
    await db.from('reports').insert({
      analysis_id: analysis.id,
      project_id: analysis.project_id,
      title: `${analysis.name} · ${new Date().toISOString().slice(0, 10)}`,
      body,
    }),
  );
  if (wantsLearnings && learnings && single) must(await db.from('projects').update({ learnings }).eq('id', single.id));
  must(await db.from('analyses').update({ last_run_at: new Date().toISOString() }).eq('id', analysis.id));
  return { pieces: pieces.length, learnings_updated: Boolean(wantsLearnings && learnings) };
}
