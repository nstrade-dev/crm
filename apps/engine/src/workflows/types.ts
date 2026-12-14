import type { Incoming, TelegramBot } from '../telegram/adapter.ts';
import type { WorkflowRow } from '../types.ts';

/**
 * A micro-workflow. To add one: create a file exporting a Plugin, then add it to the list in registry.ts.
 * The dashboard stores its settings in workflows.config, described here by `config`.
 */
export interface Plugin {
  kind: string;
  label: string;
  /** Config keys and what they mean, shown to whoever sets the workflow up. */
  config: Record<string, string>;
  /** Called for every message or channel post the attached bot sees. */
  onEvent?(workflow: WorkflowRow, event: Incoming, tg: TelegramBot): Promise<void>;
  /** Called on the workflow's schedule or when someone presses Run. Returns a one-line result. */
  run?(workflow: WorkflowRow, tg: TelegramBot | null): Promise<string>;
}

export const sameChat = (a: unknown, b: number | string) => a !== undefined && a !== null && a !== '' && String(a) === String(b);
