import { hostname } from 'node:os';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { exec } from './ai/exec.ts';
import { openrouterKey } from './ai/backends.ts';
import { db, must } from './db.ts';
import { engineDir } from './env.ts';
import { every } from './util.ts';

interface BackendInfo {
  installed: boolean;
  version?: string;
  models: string[];
}

const version = (JSON.parse(readFileSync(join(engineDir, 'package.json'), 'utf8')) as { version?: string }).version ?? '0.1.0';

async function probe(cmd: string, args: string[]): Promise<string | null> {
  try {
    const res = await exec(cmd, args, { timeoutMs: 30_000 });
    return res.code === 0 ? res.stdout.trim() : null;
  } catch {
    return null;
  }
}

function lines(output: string | null): string[] {
  return (output ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^[\w.@:/-]+$/.test(l))
    .slice(0, 200);
}

async function cli(cmd: string, models: () => Promise<string[]>): Promise<BackendInfo> {
  const out = await probe(cmd, ['--version']);
  if (out === null) return { installed: false, models: [] };
  return { installed: true, version: out.split('\n')[0]?.trim(), models: await models() };
}

let cliCache: Record<'claude_code' | 'opencode' | 'antigravity', BackendInfo> | undefined;
let cliCheckedAt = 0;

async function detectClis() {
  if (!cliCache || Date.now() - cliCheckedAt > 10 * 60_000) {
    const [claude_code, opencode, antigravity] = await Promise.all([
      cli('claude', async () => ['fable', 'opus', 'sonnet', 'haiku']),
      cli('opencode', async () => lines(await probe('opencode', ['models']))),
      cli('agy', async () => lines(await probe('agy', ['models']))),
    ]);
    cliCache = { claude_code, opencode, antigravity };
    cliCheckedAt = Date.now();
  }
  return cliCache;
}

async function beat() {
  const backends = {
    ...(await detectClis()),
    openrouter: { installed: Boolean(await openrouterKey()), models: [] } satisfies BackendInfo,
  };
  must(
    await db
      .from('engine_status')
      .upsert({ id: 'main', heartbeat_at: new Date().toISOString(), version, host: hostname(), backends }),
  );
}

export function startHeartbeat() {
  return every('heartbeat', 15_000, beat);
}
