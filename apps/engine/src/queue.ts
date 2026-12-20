import { db, must, onChange } from './db.ts';
import type { JobRow } from './types.ts';
import { errText, every, log, safely } from './util.ts';

export type Handler = (job: JobRow) => Promise<unknown>;

/** Work orders whose type starts with this belong to the Reactor service (reaction/main.ts); the engine leaves them alone. */
export const REACTION_JOBS = 'reaction.';

// A Supabase query builder. Kept loose on purpose: `mine` only adds a filter to it.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Query = any;

export interface Queue {
  handlers: Record<string, Handler>;
  concurrency: number;
  /** Narrows the jobs this process is responsible for. */
  mine: (query: Query) => Query;
}

export const text = (job: JobRow, key: string): string => {
  const value = job.payload[key];
  if (typeof value !== 'string' || !value) throw new Error(`"${key}" is required`);
  return value;
};

async function runJob(handlers: Record<string, Handler>, job: JobRow) {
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

function drainer({ handlers, concurrency, mine }: Queue) {
  let active = 0;
  async function drain() {
    const room = concurrency - active;
    if (room <= 0) return;
    const queued = must(
      await mine(db.from('jobs').select('id').eq('status', 'queued').lte('run_at', new Date().toISOString())).order('created_at').limit(room),
    ) as { id: string }[];

    for (const { id } of queued) {
      if (active >= concurrency) break;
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
      void runJob(handlers, job).finally(() => {
        active--;
        safely('jobs', drain);
      });
    }
  }
  return drain;
}

/** Picks up this process's work orders as they arrive. Call before startRealtime(). */
export async function startQueue(queue: Queue, who: string) {
  must(
    await queue.mine(db.from('jobs').update({ status: 'failed', error: `${who} restarted`, finished_at: new Date().toISOString() }).eq('status', 'running')),
  );
  const drain = drainer(queue);
  onChange('jobs', 'INSERT', () => safely('jobs', drain));
  return every('jobs', 5_000, drain);
}
