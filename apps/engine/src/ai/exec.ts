import { spawn } from 'node:child_process';
import { delimiter, join } from 'node:path';
import { repoRoot } from '../env.ts';

export interface ExecOptions {
  cwd?: string;
  stdin?: string;
  timeoutMs?: number;
  env?: Record<string, string>;
}

export interface ExecResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

const binPath = [join(repoRoot, 'node_modules', '.bin'), process.env.PATH ?? ''].join(delimiter);

/** Runs a command and collects its output. Rejects only when it cannot start or times out. */
export function exec(cmd: string, args: string[], opts: ExecOptions = {}): Promise<ExecResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: { ...process.env, PATH: binPath, ...opts.env },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    const timeoutMs = opts.timeoutMs ?? 120_000;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 5_000).unref();
    }, timeoutMs);

    child.stdout.on('data', (d: Buffer) => (stdout += d.toString()));
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    child.stdin.on('error', () => undefined);
    child.on('error', (e: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      reject(new Error(e.code === 'ENOENT' ? `"${cmd}" is not installed on the engine machine` : e.message));
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (timedOut) reject(new Error(`"${cmd}" took longer than ${Math.round(timeoutMs / 1000)}s and was stopped`));
      else resolve({ stdout, stderr, code });
    });
    child.stdin.end(opts.stdin ?? '');
  });
}

/** Like exec, but a non-zero exit becomes an error carrying the tail of stderr. */
export async function execOk(cmd: string, args: string[], opts: ExecOptions = {}): Promise<string> {
  const res = await exec(cmd, args, opts);
  if (res.code !== 0) throw new Error(`"${cmd}" failed: ${tail(res.stderr || res.stdout)}`);
  return res.stdout;
}

export function tail(text: string, max = 600): string {
  const t = text.trim();
  return t.length > max ? `…${t.slice(-max)}` : t;
}
