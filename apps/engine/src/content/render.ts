import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { exec, execOk, tail } from '../ai/exec.ts';
import { db, must } from '../db.ts';
import { env } from '../env.ts';

const HF_ENV = { HYPERFRAMES_NO_TELEMETRY: '1', HYPERFRAMES_SKIP_SKILLS: '1' };

let chrome: string | undefined;
async function findChrome(): Promise<string> {
  if (chrome) return chrome;
  for (const candidate of [env.chromePath, 'google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser']) {
    if (!candidate) continue;
    const ok = await exec(candidate, ['--version'], { timeoutMs: 15_000 }).then((r) => r.code === 0, () => false);
    if (ok) return (chrome = candidate);
  }
  throw new Error('Chrome is not installed on the engine machine (needed to render images)');
}

/** Turns an HTML page into a PNG of exactly width x height. */
export async function screenshot(htmlFile: string, pngFile: string, width: number, height: number) {
  await execOk(
    await findChrome(),
    [
      '--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1',
      `--window-size=${width},${height}`, '--virtual-time-budget=5000', `--screenshot=${pngFile}`, pathToFileURL(htmlFile).href,
    ],
    { timeoutMs: 90_000 },
  );
  await access(pngFile);
}

/** Lays down an empty vertical HyperFrames video project (with its own authoring rules for the agent). */
export async function scaffoldVideo(dir: string) {
  await execOk('hyperframes', ['init', '.', '--non-interactive', '--example', 'blank', '--resolution', 'portrait', '--skip-skills'], {
    cwd: dir,
    env: HF_ENV,
    timeoutMs: 120_000,
  });
}

export async function renderVideo(dir: string): Promise<{ video: string; poster: string }> {
  const video = join(dir, 'out.mp4');
  const poster = join(dir, 'poster.jpg');
  const res = await exec('hyperframes', ['render', '.', '-o', video, '-q', env.renderQuality, '--quiet'], {
    cwd: dir,
    env: HF_ENV,
    timeoutMs: 30 * 60_000,
  });
  const rendered = await access(video).then(() => true, () => false);
  if (res.code !== 0 || !rendered) throw new Error(`Video render failed: ${tail(res.stderr || res.stdout) || `exit ${res.code}`}`);
  await execOk('ffmpeg', ['-y', '-ss', '1', '-i', video, '-frames:v', '1', '-q:v', '3', poster], { timeoutMs: 60_000 });
  return { video, poster };
}

/** Uploads a finished file to public storage and returns its address. */
export async function publishFile(file: string, path: string, contentType: string): Promise<string> {
  must(await db.storage.from('content').upload(path, await readFile(file), { contentType, upsert: true }));
  return db.storage.from('content').getPublicUrl(path).data.publicUrl;
}
