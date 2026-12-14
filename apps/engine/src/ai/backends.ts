import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getSecret } from '../db.ts';
import { env } from '../env.ts';
import { Semaphore } from '../util.ts';
import { exec, tail } from './exec.ts';

export type BackendName = 'claude_code' | 'opencode' | 'antigravity' | 'openrouter';

export interface AIRequest {
  model: string;
  prompt: string;
  system?: string;
  cwd?: string;
  /** The AI may read and write files and run commands inside cwd. */
  agentic?: boolean;
  timeoutMs: number;
}

const cliSlots = new Semaphore(env.cliConcurrency);
const MAX_ARG = 100_000;

/** Tools an agentic Claude Code run may use without asking: files in its folder, plus the video toolkit. */
const CLAUDE_AGENT_TOOLS = ['Read', 'Write', 'Edit', 'Glob', 'Grep', 'Bash(hyperframes *)', 'Bash(npx hyperframes *)'];

async function claudeCode(req: AIRequest): Promise<string> {
  const args = ['-p', '--output-format', 'json', '--no-session-persistence', '--strict-mcp-config'];
  if (req.model) args.push('--model', req.model);
  if (req.agentic) {
    args.push('--permission-mode', 'acceptEdits', '--allowedTools', ...CLAUDE_AGENT_TOOLS);
    if (req.system) args.push('--append-system-prompt', req.system);
  } else {
    args.push('--tools', '', '--system-prompt', req.system || 'Answer directly and concisely.');
  }
  const res = await exec('claude', args, { cwd: req.cwd ?? tmpdir(), stdin: req.prompt, timeoutMs: req.timeoutMs });
  let parsed: { result?: string; is_error?: boolean; subtype?: string };
  try {
    parsed = JSON.parse(res.stdout);
  } catch {
    throw new Error(`Claude Code failed: ${tail(res.stderr || res.stdout) || `exit ${res.code}`}`);
  }
  if (parsed.is_error || typeof parsed.result !== 'string') {
    throw new Error(`Claude Code failed: ${parsed.result || parsed.subtype || tail(res.stderr)}`);
  }
  return parsed.result;
}

/** CLIs without a system-prompt flag get the system text folded into the message. */
function withSystem(req: AIRequest): string {
  return req.system ? `${req.system}\n\n---\n\n${req.prompt}` : req.prompt;
}

async function opencode(req: AIRequest): Promise<string> {
  const cwd = req.cwd ?? tmpdir();
  const args = ['run', '--format', 'json', '--dir', cwd];
  if (req.model) args.push('-m', req.model);
  if (req.agentic) args.push('--auto');

  const message = withSystem(req);
  let scratch: string | undefined;
  if (message.length > MAX_ARG) {
    scratch = await mkdtemp(join(tmpdir(), 'alto-'));
    const file = join(scratch, 'instructions.md');
    await writeFile(file, message);
    args.push('-f', file, '--', 'Follow the instructions in the attached file exactly.');
  } else {
    args.push('--', message);
  }

  try {
    const res = await exec('opencode', args, { cwd, timeoutMs: req.timeoutMs });
    const texts = new Map<string, string>();
    let lastMessage = '';
    let failure = '';
    for (const line of res.stdout.split('\n')) {
      if (!line.startsWith('{')) continue;
      let event: { type?: string; part?: { messageID?: string; text?: string }; error?: { name?: string; data?: { message?: string } } };
      try {
        event = JSON.parse(line);
      } catch {
        continue;
      }
      if (event.type === 'error') failure = event.error?.data?.message || event.error?.name || 'unknown error';
      if (event.type === 'text' && event.part?.messageID && event.part.text) {
        lastMessage = event.part.messageID;
        texts.set(lastMessage, (texts.get(lastMessage) ?? '') + event.part.text);
      }
    }
    const answer = texts.get(lastMessage);
    if (!answer) throw new Error(`OpenCode failed: ${failure || tail(res.stderr) || `exit ${res.code}`}`);
    return answer;
  } finally {
    if (scratch) await rm(scratch, { recursive: true, force: true });
  }
}

async function antigravity(req: AIRequest): Promise<string> {
  const args = ['-p', withSystem(req), '--output-format', 'json', '--print-timeout', `${Math.ceil(req.timeoutMs / 1000)}s`];
  if (req.model) args.push('--model', req.model);
  if (req.agentic) args.push('--dangerously-skip-permissions');
  const res = await exec('agy', args, { cwd: req.cwd ?? tmpdir(), timeoutMs: req.timeoutMs + 10_000 });
  let parsed: { response?: string; status?: string; error?: unknown };
  try {
    parsed = JSON.parse(res.stdout);
  } catch {
    throw new Error(`Antigravity failed: ${tail(res.stderr || res.stdout) || `exit ${res.code}`}`);
  }
  if (typeof parsed.response !== 'string' || !parsed.response) {
    throw new Error(`Antigravity failed: ${parsed.status ?? ''} ${parsed.error ? JSON.stringify(parsed.error) : tail(res.stderr)}`.trim());
  }
  return parsed.response;
}

export async function openrouterKey(): Promise<string> {
  return (await getSecret('openrouter_api_key')) || env.openrouterKey;
}

async function openrouter(req: AIRequest): Promise<string> {
  if (req.agentic) throw new Error('OpenRouter cannot create files. Route this feature to a CLI backend in Settings.');
  const key = await openrouterKey();
  if (!key) throw new Error('No OpenRouter API key set');
  const messages = [...(req.system ? [{ role: 'system', content: req.system }] : []), { role: 'user', content: req.prompt }];
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model: req.model, messages }),
    signal: AbortSignal.timeout(req.timeoutMs),
  });
  const body = (await res.json().catch(() => null)) as {
    choices?: { message?: { content?: string } }[];
    error?: { message?: string };
  } | null;
  const text = body?.choices?.[0]?.message?.content;
  if (!res.ok || typeof text !== 'string') throw new Error(`OpenRouter failed: ${body?.error?.message ?? `HTTP ${res.status}`}`);
  return text;
}

export function runBackend(backend: BackendName, req: AIRequest): Promise<string> {
  switch (backend) {
    case 'claude_code':
      return cliSlots.run(() => claudeCode(req));
    case 'opencode':
      return cliSlots.run(() => opencode(req));
    case 'antigravity':
      return cliSlots.run(() => antigravity(req));
    case 'openrouter':
      return openrouter(req);
  }
}
