import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { db, getSetting, must } from '../db.ts';
import { env } from '../env.ts';
import type { ProjectRow } from '../types.ts';

async function writeIfChanged(file: string, content: string) {
  const current = await readFile(file, 'utf8').catch(() => null);
  if (current !== content) await writeFile(file, content);
}

/** AGENTS.md is read by OpenCode and Antigravity; CLAUDE.md points Claude Code at the same text. */
async function writeInstructions(dir: string, content: string) {
  await mkdir(dir, { recursive: true });
  await writeIfChanged(join(dir, 'AGENTS.md'), content);
  await writeIfChanged(join(dir, 'CLAUDE.md'), '@AGENTS.md\n');
}

export function brandBrief(project: ProjectRow): string {
  return [
    `# Brand: ${project.name}`,
    project.niche && `## Niche\n${project.niche}`,
    project.tone && `## Tone of voice\n${project.tone}`,
    project.instructions && `## Instructions\n${project.instructions}`,
    project.learnings && `## What has worked so far (from past analysis)\n${project.learnings}`,
    Object.keys(project.design ?? {}).length > 0 && `## Design system\n\`\`\`json\n${JSON.stringify(project.design, null, 2)}\n\`\`\``,
  ]
    .filter(Boolean)
    .join('\n\n');
}

export async function generalInstruction(): Promise<string> {
  return getSetting('agent.instruction');
}

export function projectDir(project: Pick<ProjectRow, 'slug'>): string {
  // The slug becomes a folder name, so it must never be able to point outside the workspace.
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(project.slug)) throw new Error(`Invalid project folder name "${project.slug}"`);
  return join(env.workspaceDir, 'projects', project.slug);
}

/**
 * Refreshes the instruction files from the database right before a content job, so each brand
 * works in its own folder with the general instruction sitting one level above it.
 */
export async function syncProject(projectId: string): Promise<{ project: ProjectRow; dir: string; system: string }> {
  const project = must(await db.from('projects').select('*').eq('id', projectId).single()) as ProjectRow;
  const general = await generalInstruction();
  const dir = projectDir(project);
  const brief = brandBrief(project);
  await writeInstructions(env.workspaceDir, `# General instructions\n\n${general || '(none yet)'}\n`);
  await writeInstructions(dir, `${brief}\n`);
  return { project, dir, system: [general, brief].filter(Boolean).join('\n\n') };
}
