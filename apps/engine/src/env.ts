import { config as loadDotenv } from 'dotenv';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const engineDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const repoRoot = resolve(engineDir, '../..');

loadDotenv({ path: [join(engineDir, '.env'), join(repoRoot, '.env')], quiet: true });

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`Missing ${name}. Set it in apps/engine/.env (see .env.example).`);
    process.exit(1);
  }
  return value;
}

function int(name: string, fallback: number): number {
  const n = Number.parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export const env = {
  supabaseUrl: required('SUPABASE_URL'),
  serviceKey: required('SUPABASE_SERVICE_KEY'),
  workspaceDir: resolve(repoRoot, process.env.WORKSPACE_DIR?.trim() || 'workspace'),
  openrouterKey: process.env.OPENROUTER_API_KEY?.trim() || '',
  cliConcurrency: int('AI_CLI_CONCURRENCY', 2),
  jobConcurrency: int('JOB_CONCURRENCY', 6),
  renderQuality: process.env.RENDER_QUALITY?.trim() || 'looks',
  chromePath: process.env.CHROME_PATH?.trim() || '',
};
