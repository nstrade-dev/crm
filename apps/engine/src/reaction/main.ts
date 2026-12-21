// The Reactor: a separate background service that runs the Reaction accounts (Bot → Reaction in the dashboard).
// It shares the engine's settings file but runs on its own, so a Telegram hiccup here never touches the CRM.
//   npm run start:reactor
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { db, must, onChange, startRealtime } from '../db.ts';
import { REACTION_JOBS, startQueue, text, type Handler } from '../queue.ts';
import { every, log, logError, safely, sleep } from '../util.ts';
import { loginCode, loginPassword, loginStart } from './login.ts';
import { checkChat, refreshSecurity, testReport } from './security.ts';
import { changedByDashboard, checkTarget, joinTarget, onlineCount, reactToLatest, refreshTargets, saveReactionList, stopAll, syncAccounts } from './runtime.ts';

/** Says what is wrong with a key that Supabase refuses: the usual mix-ups, in plain words. */
function keyProblem(url: string, key: string): string | null {
  // Only *.supabase.co addresses carry the project name; a custom domain can't be compared.
  const ref = (() => { try { const h = new URL(url).hostname; return h.endsWith('.supabase.co') ? h.split('.')[0] : ''; } catch { return ''; } })();
  if (key.startsWith('sb_publishable_')) return 'This is the publishable (public) key. Use the service_role key instead.';
  if (key.startsWith('sb_secret_')) return null;
  if (!key.startsWith('eyJ')) {
    return `This is not a Supabase API key (it is ${key.length} characters and does not start with "eyJ"). It may be the "JWT Secret". ` +
      'In Supabase open Project Settings -> API Keys -> "Legacy API keys", and copy the service_role key (click Reveal). It starts with eyJ and is about 220 characters.';
  }
  try {
    const payload = JSON.parse(Buffer.from(key.split('.')[1] ?? '', 'base64url').toString()) as { role?: string; ref?: string };
    if (payload.role === 'anon') return 'This is the anon (public) key. Use the service_role key, the one right below it.';
    if (payload.role !== 'service_role') return `This key has the role "${payload.role}". Use the service_role key.`;
    if (ref && payload.ref && payload.ref !== ref) {
      return `The key is from Supabase project "${payload.ref}" but the URL is project "${ref}". Copy both from the same project: ` +
        `the one the NS Trade CRM dashboard uses (not the older NS Trade website project).`;
    }
  } catch {
    return `The key looks cut off or changed while pasting (${key.length} characters; it should be about 220). Copy it again.`;
  }
  return null;
}

// `--check`: used by the Windows installer to test the database connection, then exit.
if (process.argv.includes('--check')) {
  const problem = keyProblem(process.env.SUPABASE_URL ?? '', (process.env.SUPABASE_SERVICE_KEY ?? '').trim());
  if (problem) {
    console.log(problem);
    process.exit(1);
  }
  const res = await db.from('reaction_accounts').select('id').limit(100);
  const sec = await db.from('security_rules').select('id').limit(1);
  const missing = [res.error, sec.error].some((e) => e && /could not find the table|does not exist/i.test(e.message));
  const broken = [res.error, sec.error].find((e) => e && !/could not find the table|does not exist/i.test(e.message));
  if (broken) {
    console.log(/invalid api key/i.test(broken.message)
      ? `Supabase says the key is not valid (it is ${(process.env.SUPABASE_SERVICE_KEY ?? '').trim().length} characters). It may have been rotated, or the paste was cut off. Copy the service_role key again from Project Settings -> API Keys -> Legacy API keys.`
      : `Could not connect: ${broken.message}`);
    process.exit(1);
  }
  console.log(missing
    ? 'Connected. Note: run 0006_reactions.sql and 0007_security.sql in Supabase, then restart.bat.'
    : `Connected to ${process.env.SUPABASE_URL}. ${res.data?.length ?? 0} account(s) set up in the dashboard.`);
  process.exit(0);
}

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

const instance = randomUUID();
let timers: NodeJS.Timeout[] = [];
let closing = false;
type Beat = { heartbeat_at: string; host: string | null; backends: { instance?: string } } | null;
const reactorRow = async () => must(await db.from('engine_status').select('heartbeat_at, host, backends').eq('id', 'reactor').maybeSingle()) as Beat;
const fresh = (row: Beat) => Boolean(row && Date.now() - new Date(row.heartbeat_at).getTime() < 45_000);

/**
 * Only one Reactor may run: two would react twice and fight over the logins. If another one is alive
 * (on this machine or another VPS), wait until it stops, then take over.
 */
async function waitForOthers() {
  let told = false;
  for (;;) {
    const row = await reactorRow();
    if (!fresh(row) || row?.backends?.instance === instance) return;
    if (!told) {
      log('reactor', `another Reactor is already running on "${row?.host ?? 'another machine'}". This one waits and takes over if that one stops. Stop one of them.`);
      told = true;
    }
    await sleep(15_000);
  }
}

/** Tells the dashboard the Reactor is alive. */
async function beat() {
  const row = await reactorRow();
  if (fresh(row) && row?.backends?.instance && row.backends.instance !== instance) {
    log('reactor', `another Reactor started on "${row.host}". Stopping this one so they don't both react.`);
    await shutdown('duplicate', false);
    return;
  }
  must(await db.from('engine_status').upsert({
    id: 'reactor',
    heartbeat_at: new Date().toISOString(),
    version: '1.0',
    host: hostname(),
    backends: { online: onlineCount(), instance },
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

log('reactor', `starting on ${hostname()}`);
await waitForOthers();
timers = [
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

async function shutdown(signal: string, ownsStatus = true) {
  if (closing) return;
  closing = true;
  log('reactor', `${signal}: shutting down`);
  timers.forEach(clearInterval);
  await Promise.race([Promise.allSettled([stopAll(), stopRealtime()]), new Promise((r) => setTimeout(r, 8_000))]);
  if (ownsStatus) await db.from('engine_status').delete().eq('id', 'reactor').filter('backends->>instance', 'eq', instance);
  // A duplicate exits with an error so a service manager doesn't think all is fine, but waits a minute first
  // so it doesn't restart in a tight loop.
  if (!ownsStatus) await sleep(60_000);
  process.exit(ownsStatus ? 0 : 1);
}
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
