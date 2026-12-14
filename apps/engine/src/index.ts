import { mkdir } from 'node:fs/promises';
import { startRealtime } from './db.ts';
import { env } from './env.ts';
import { startMeta } from './crm/meta.ts';
import { startHeartbeat } from './heartbeat.ts';
import { startJobs } from './jobs.ts';
import { startScheduler } from './scheduler.ts';
import { startTelegram } from './telegram/manager.ts';
import { log, logError } from './util.ts';
import { startWorkflows } from './workflows/registry.ts';

// One failing handler must never take the whole engine down.
process.on('unhandledRejection', (e) => logError('unhandled', e));
process.on('uncaughtException', (e) => logError('uncaught', e));

await mkdir(env.workspaceDir, { recursive: true });
log('engine', `starting · workspace ${env.workspaceDir}`);

const heartbeat = startHeartbeat();
const workflows = startWorkflows();
const stopTelegram = startTelegram();
const jobs = await startJobs();
const meta = startMeta();
const stopScheduler = startScheduler();
const stopRealtime = startRealtime();

let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  log('engine', `${signal} received, shutting down`);
  [heartbeat, workflows, jobs, meta].forEach(clearInterval);
  stopScheduler();
  await Promise.race([Promise.allSettled([stopTelegram(), stopRealtime()]), new Promise((r) => setTimeout(r, 8_000))]);
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
