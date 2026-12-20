// The Reactor: a separate background service that runs the Reaction accounts (Bot → Reaction in the dashboard).
// It shares the engine's settings file but runs on its own, so a Telegram hiccup here never touches the CRM.
//   npm run start:reactor
import { hostname } from 'node:os';
import { db, must, onChange, startRealtime } from '../db.ts';
import { REACTION_JOBS, startQueue, text, type Handler } from '../queue.ts';
import { every, log, logError, safely } from '../util.ts';
import { loginCode, loginPassword, loginStart } from './login.ts';
import { checkChat, refreshSecurity, testReport } from './security.ts';
import { changedByDashboard, checkTarget, joinTarget, onlineCount, reactToLatest, refreshTargets, saveReactionList, stopAll, syncAccounts } from './runtime.ts';

process.on('unhandledRejection', (e) => logError('unhandled', e));
process.on('uncaughtException', (e) => logError('uncaught', e));

const handlers: Record<string, Handler> = {
  'reaction.login.start': loginStart,
  'reaction.login.code': loginCode,
  'reaction.login.password': loginPassword,
  'reaction.target.check': (job) => checkTarget(text(job, 'target_id')),
  'reaction.target.join': (job) => joinTarget(text(job, 'target_id')),
  'reaction.target.test': (job) => reactToLatest(text(job, 'target_id')),
  'reaction.security.check': (job) => checkChat(text(job, 'chat_id')),
  'reaction.security.test': () => testReport(),
  'reaction.sync': async () => {
    await syncAccounts();
    return { online: onlineCount() };
  },
};

/** Tells the dashboard the Reactor is alive. */
async function beat() {
  must(await db.from('engine_status').upsert({
    id: 'reactor',
    heartbeat_at: new Date().toISOString(),
    version: '1.0',
    host: hostname(),
    backends: { online: onlineCount() },
  }));
}

/** Activity older than two weeks is not needed. */
async function prune() {
  const cutoff = new Date(Date.now() - 14 * 86_400_000).toISOString();
  await db.from('reaction_events').delete().lt('created_at', cutoff);
  await db.from('security_events').delete().lt('created_at', new Date(Date.now() - 60 * 86_400_000).toISOString());
}

let pendingSync: ReturnType<typeof setTimeout> | undefined;
const soon = (task: () => Promise<unknown>) => {
  clearTimeout(pendingSync);
  pendingSync = setTimeout(() => safely('reaction sync', task), 800);
};

log('reactor', 'starting');
const timers = [
  every('reactor heartbeat', 15_000, beat),
  await startQueue({ handlers, concurrency: 8, mine: (q) => q.like('type', `${REACTION_JOBS}%`) }, 'reactor'),
  every('reaction sync', 60_000, syncAccounts),
  every('reaction prune', 6 * 3_600_000, prune),
  every('security', 60_000, refreshSecurity),
];
onChange('reaction_accounts', '*', (change) => {
  // The Reactor writes statuses itself; only follow what the dashboard changes.
  if (change.eventType !== 'UPDATE' || changedByDashboard(change.new as Record<string, unknown>)) soon(syncAccounts);
});
onChange('reaction_targets', '*', () => soon(refreshTargets));
let pendingSecurity: ReturnType<typeof setTimeout> | undefined;
const securitySoon = () => {
  clearTimeout(pendingSecurity);
  pendingSecurity = setTimeout(() => safely('security', refreshSecurity), 600);
};
onChange('security_chats', '*', securitySoon);
onChange('security_rules', '*', securitySoon);
onChange('settings', '*', (change) => (change.new as { key?: string })?.key === 'security.report_to' && securitySoon());
const stopRealtime = startRealtime();
setTimeout(() => safely('reaction list', saveReactionList), 20_000);

let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  log('reactor', `${signal} received, shutting down`);
  timers.forEach(clearInterval);
  await Promise.race([Promise.allSettled([stopAll(), stopRealtime()]), new Promise((r) => setTimeout(r, 8_000))]);
  await db.from('engine_status').delete().eq('id', 'reactor');
  process.exit(0);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
