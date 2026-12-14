import { createClient, type RealtimePostgresChangesPayload } from '@supabase/supabase-js';
import { env } from './env.ts';
import { log, logError } from './util.ts';

export const db = createClient(env.supabaseUrl, env.serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

type Result<T> = { data: T | null; error: { message: string } | null };

/** Unwraps a Supabase response, turning its error into an exception. */
export function must<T>(res: Result<T>): T {
  if (res.error) throw new Error(res.error.message);
  return res.data as T;
}

export async function getSetting(key: string): Promise<string> {
  const row = must(await db.from('settings').select('value').eq('key', key).maybeSingle()) as { value: unknown } | null;
  return typeof row?.value === 'string' ? row.value : '';
}

export async function getSecret(key: string): Promise<string> {
  const row = must(await db.from('secrets').select('value').eq('key', key).maybeSingle()) as { value: string } | null;
  return row?.value ?? '';
}

export type Change = RealtimePostgresChangesPayload<Record<string, unknown>>;
type Listener = { table: string; event: 'INSERT' | 'UPDATE' | 'DELETE' | '*'; handler: (change: Change) => void };
const listeners: Listener[] = [];

/** Register interest in a table. Call before startRealtime(). Polling loops cover any gap if the socket drops. */
export function onChange(table: string, event: Listener['event'], handler: Listener['handler']) {
  listeners.push({ table, event, handler });
}

export function startRealtime() {
  let channel = db.channel('engine');
  for (const l of listeners) {
    channel = channel.on('postgres_changes' as never, { event: l.event, schema: 'public', table: l.table } as never, (change: Change) => {
      try {
        l.handler(change);
      } catch (e) {
        logError('realtime', e);
      }
    });
  }
  channel.subscribe((status) => log('realtime', status));
  return () => db.removeChannel(channel);
}
