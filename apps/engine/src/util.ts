export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function errText(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (e && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message);
  return String(e);
}

export function log(scope: string, ...args: unknown[]) {
  console.log(`${new Date().toISOString()} [${scope}]`, ...args);
}

export function logError(scope: string, e: unknown) {
  console.error(`${new Date().toISOString()} [${scope}] ERROR`, errText(e));
}

/** Run a task without letting its failure reach the process. */
export function safely(scope: string, task: () => Promise<unknown>) {
  task().catch((e) => logError(scope, e));
}

/** Runs tasks that share a key strictly one after another. */
export class KeyedQueue {
  private tails = new Map<string, Promise<unknown>>();

  run<T>(key: string, task: () => Promise<T>): Promise<T> {
    const next = (this.tails.get(key) ?? Promise.resolve()).then(task, task);
    const tail = next.catch(() => undefined);
    this.tails.set(key, tail);
    void tail.then(() => {
      if (this.tails.get(key) === tail) this.tails.delete(key);
    });
    return next;
  }
}

export class Semaphore {
  private waiting: (() => void)[] = [];
  private active = 0;
  constructor(private readonly limit: number) {}

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.active >= this.limit) await new Promise<void>((r) => this.waiting.push(r));
    this.active++;
    try {
      return await task();
    } finally {
      this.active--;
      this.waiting.shift()?.();
    }
  }
}

/** Pulls the first JSON array or object out of a model answer that may wrap it in prose or code fences. */
export function extractJson<T>(text: string, kind: 'array' | 'object'): T {
  const [open, close] = kind === 'array' ? ['[', ']'] : ['{', '}'];
  const start = text.indexOf(open);
  const end = text.lastIndexOf(close);
  if (start === -1 || end <= start) throw new Error('The AI did not return the expected JSON');
  return JSON.parse(text.slice(start, end + 1)) as T;
}

export function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;
}

/** Guards an interval tick so a slow run never overlaps the next one. */
export function every(scope: string, ms: number, task: () => Promise<unknown>): NodeJS.Timeout {
  let busy = false;
  const tick = () => {
    if (busy) return;
    busy = true;
    task()
      .catch((e) => logError(scope, e))
      .finally(() => {
        busy = false;
      });
  };
  tick();
  return setInterval(tick, ms);
}
