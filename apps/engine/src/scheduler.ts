import { Cron } from 'croner';
import { publishDue } from './content/publishers/index.ts';
import { runFollowups } from './crm/followups.ts';
import { db, must } from './db.ts';
import { every, log, logError, safely } from './util.ts';
import { scheduledWorkflows } from './workflows/registry.ts';

interface Timer {
  pattern: string;
  cron: Cron;
}

const timers = new Map<string, Timer>();

/**
 * Keeps one clock per scheduled analysis / workflow. When a clock rings it only drops a job
 * in the queue, so scheduled runs show up in the dashboard exactly like manual ones.
 */
async function syncSchedules() {
  const analyses = must(
    await db.from('analyses').select('id, schedule').eq('enabled', true).not('schedule', 'is', null),
  ) as { id: string; schedule: string }[];

  const wanted = new Map<string, { pattern: string; type: string; payload: Record<string, string> }>();
  for (const a of analyses) wanted.set(`analysis:${a.id}`, { pattern: a.schedule.trim(), type: 'analysis.run', payload: { analysis_id: a.id } });
  for (const w of scheduledWorkflows()) wanted.set(`workflow:${w.id}`, { pattern: w.schedule!.trim(), type: 'workflow.run', payload: { workflow_id: w.id } });

  for (const [key, timer] of timers) {
    if (wanted.get(key)?.pattern === timer.pattern) continue;
    timer.cron.stop();
    timers.delete(key);
  }
  for (const [key, want] of wanted) {
    if (timers.has(key) || !want.pattern) continue;
    try {
      const cron = new Cron(want.pattern, { protect: true }, () =>
        safely('schedule', async () => must(await db.from('jobs').insert({ type: want.type, payload: want.payload }))),
      );
      timers.set(key, { pattern: want.pattern, cron });
    } catch (e) {
      logError(`schedule ${key} ("${want.pattern}")`, e);
    }
  }
}

export function startScheduler() {
  const loops = [
    every('followups', 60_000, runFollowups),
    every('publish', 60_000, publishDue),
    every('schedules', 60_000, syncSchedules),
  ];
  log('scheduler', 'started');
  return () => {
    loops.forEach(clearInterval);
    for (const timer of timers.values()) timer.cron.stop();
  };
}
