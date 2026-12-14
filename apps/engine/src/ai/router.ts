import { db, must, onChange } from '../db.ts';
import { runBackend, type BackendName } from './backends.ts';

export interface AICall {
  /** Which feature is asking, e.g. "crm.auto_reply". Settings decide the backend and model. */
  service: string;
  prompt: string;
  system?: string;
  cwd?: string;
  agentic?: boolean;
  timeoutMs?: number;
}

interface Route {
  backend: BackendName;
  model: string;
}

let routes = new Map<string, Route>();
let loadedAt = 0;
// A change in Settings applies to the very next request.
onChange('ai_routes', '*', () => void (loadedAt = 0));

async function routeFor(service: string): Promise<Route> {
  if (Date.now() - loadedAt > 30_000) {
    const rows = must(await db.from('ai_routes').select('service, backend, model')) as (Route & { service: string })[];
    routes = new Map(rows.map((r) => [r.service, { backend: r.backend, model: r.model }]));
    loadedAt = Date.now();
  }
  const route = routes.get(service);
  if (!route) throw new Error(`No AI route configured for "${service}"`);
  return route;
}

export async function runAI(call: AICall): Promise<string> {
  const route = await routeFor(call.service);
  const text = await runBackend(route.backend, {
    model: route.model,
    prompt: call.prompt,
    system: call.system,
    cwd: call.cwd,
    agentic: call.agentic,
    timeoutMs: call.timeoutMs ?? (call.agentic ? 20 * 60_000 : 120_000),
  });
  return text.trim();
}
