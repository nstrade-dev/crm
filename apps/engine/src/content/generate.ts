import { mkdir, readdir, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { runAI } from '../ai/router.ts';
import { db, must } from '../db.ts';
import type { ChannelRow, ContentRow } from '../types.ts';
import { errText, extractJson, truncate } from '../util.ts';
import { publishFile, renderVideo, scaffoldVideo, screenshot } from './render.ts';
import { syncProject } from './workspace.ts';

type Platform = ChannelRow['platform'];
type Format = ContentRow['format'];

const FORMATS: Record<Platform, Format[]> = {
  instagram: ['reel', 'carousel', 'image'],
  tiktok: ['video'],
  youtube: ['video'],
  x: ['post', 'thread'],
  threads: ['post', 'thread'],
};

const PLATFORM_NOTES: Record<Platform, string> = {
  instagram: 'Instagram: visual first, a strong hook in the first line of the caption.',
  tiktok: 'TikTok: vertical short video, the hook lands in the first second, fast pacing.',
  youtube: 'YouTube Shorts: vertical short video under 60 seconds, a clear payoff.',
  x: 'X: text timeline, sharp and concise, at most 280 characters per post.',
  threads: 'Threads: conversational text, at most 500 characters per post.',
};

const TEXT_LIMIT: Partial<Record<Platform, number>> = { x: 280, threads: 500 };
const SLIDE = { width: 1080, height: 1350 };

export async function generateIdeas(payload: Record<string, unknown>) {
  const { project_id, channel_id, hint } = payload as { project_id: string; channel_id: string; hint?: string };
  const count = Math.min(Math.max(Number(payload.count) || 5, 1), 20);
  const channel = must(await db.from('channels').select('*').eq('id', channel_id).eq('project_id', project_id).single()) as ChannelRow;
  const allowed = FORMATS[channel.platform];
  const formats = allowed.includes(payload.format as Format) ? [payload.format as Format] : allowed;
  const { system } = await syncProject(project_id);

  const recent = must(
    await db.from('content').select('brief').eq('channel_id', channel_id).order('created_at', { ascending: false }).limit(30),
  ) as { brief: string }[];

  const answer = await runAI({
    service: 'content.ideas',
    system,
    prompt: [
      `Come up with ${count} content ideas for this brand's ${channel.platform} account${channel.handle ? ` (${channel.handle})` : ''}.`,
      PLATFORM_NOTES[channel.platform],
      `Allowed formats: ${formats.join(', ')}.`,
      hint && `Direction from the team: ${hint}`,
      recent.length > 0 && `Already made, do not repeat:\n${recent.map((r) => `- ${truncate(r.brief, 140)}`).join('\n')}`,
      'Answer with only a JSON array like [{"format":"...","brief":"..."}]. Each brief is 1 to 3 sentences: the angle, the hook and the takeaway.',
    ]
      .filter(Boolean)
      .join('\n\n'),
  });

  const ideas = extractJson<{ format?: string; brief?: string }[]>(answer, 'array')
    .filter((i) => typeof i.brief === 'string' && i.brief.trim())
    .slice(0, count);
  if (!ideas.length) throw new Error('The AI returned no usable ideas');
  must(
    await db.from('content').insert(
      ideas.map((i) => ({
        project_id,
        channel_id,
        platform: channel.platform,
        format: formats.includes(i.format as Format) ? i.format : formats[0],
        status: 'idea',
        brief: i.brief!.trim(),
      })),
    ),
  );
  return { created: ideas.length };
}

async function writeText(item: ContentRow, system: string) {
  const limit = TEXT_LIMIT[item.platform] ?? 2200;
  const base = `${PLATFORM_NOTES[item.platform]}\n\nBrief: ${item.brief}`;
  if (item.format === 'post') {
    const caption = await runAI({
      service: 'content.text',
      system,
      prompt: `Write one ${item.platform} post, at most ${limit} characters.\n\n${base}\n\nOutput only the post text.`,
    });
    return { caption: truncate(caption, limit), body: [] as string[] };
  }
  const answer = await runAI({
    service: 'content.text',
    system,
    prompt: `Write a ${item.platform} thread of 3 to 8 posts, each at most ${limit} characters. The first post is the hook.\n\n${base}\n\nAnswer with only a JSON array of strings, one per post.`,
  });
  const posts = extractJson<unknown[]>(answer, 'array')
    .filter((p): p is string => typeof p === 'string' && p.trim() !== '')
    .map((p) => truncate(p.trim(), limit));
  if (!posts.length) throw new Error('The AI returned an empty thread');
  return { caption: '', body: posts };
}

async function readCaption(dir: string): Promise<string> {
  return (await readFile(join(dir, 'caption.txt'), 'utf8').catch(() => '')).trim();
}

async function makeSlides(item: ContentRow, dir: string, slug: string) {
  const many = item.format === 'carousel';
  await runAI({
    service: 'content.video',
    agentic: true,
    cwd: dir,
    prompt: [
      `Create ${many ? 'an Instagram carousel of 4 to 8 slides (a hook slide, the value slides, a closing call to action)' : 'one social media image'} for this brief:`,
      item.brief,
      `Write ${many ? 'slide-1.html, slide-2.html, … in order' : 'a single file slide-1.html'} in the current folder. Each file is a complete, self-contained HTML page whose body is exactly ${SLIDE.width}x${SLIDE.height}px with no scrolling: inline CSS only, no JavaScript, no external images (use CSS shapes, gradients, inline SVG and typography). Fonts may come from Google Fonts.`,
      'Follow the brand design system and tone from your instructions. Large, legible type. Keep at least 80px of empty margin on every side and make sure everything fits inside the page: nothing may be cut off or touch an edge.',
      'Also write caption.txt with the caption for the post. Do not render or screenshot anything; that is done for you afterwards.',
    ].join('\n\n'),
  });

  const slides = (await readdir(dir))
    .filter((f) => /^slide-\d+\.html$/.test(f))
    .sort((a, b) => Number.parseInt(a.slice(6), 10) - Number.parseInt(b.slice(6), 10))
    .slice(0, many ? 10 : 1);
  if (!slides.length) throw new Error('The agent did not produce any slides');

  const stamp = Date.now();
  const media: ContentRow['media'] = [];
  for (const [i, slide] of slides.entries()) {
    const png = join(dir, slide.replace('.html', '.png'));
    await screenshot(join(dir, slide), png, SLIDE.width, SLIDE.height);
    media.push({ type: 'image', url: await publishFile(png, `${slug}/${item.id}/${stamp}-${i + 1}.png`, 'image/png') });
  }
  return { media, caption: await readCaption(dir) };
}

async function makeVideo(item: ContentRow, dir: string, slug: string) {
  await scaffoldVideo(dir);
  await runAI({
    service: 'content.video',
    agentic: true,
    cwd: dir,
    prompt: [
      'This folder is a HyperFrames project: a video written as HTML and animated with a GSAP timeline. Read AGENTS.md in this folder first and follow its authoring rules exactly.',
      `Rewrite index.html into a finished vertical 1080x1920 short video, 15 to 30 seconds long, for ${item.platform}, based on this brief:`,
      item.brief,
      'Set the real length on the root data-duration. Build it as several scenes with motion throughout: a hook in the first second, then the payoff. Keep text large and inside the safe area (leave the top 220px and bottom 420px free of text, the apps cover them). Follow the brand design system and tone from your instructions. Use no external video, audio or image files.',
      'When done you may check your work with `hyperframes lint .` and fix what it reports. Do not render; that is done for you afterwards.',
      'Also write caption.txt with the caption for the post.',
    ].join('\n\n'),
  });
  const out = await renderVideo(dir);
  const stamp = Date.now();
  const url = await publishFile(out.video, `${slug}/${item.id}/${stamp}.mp4`, 'video/mp4');
  const poster = await publishFile(out.poster, `${slug}/${item.id}/${stamp}.jpg`, 'image/jpeg');
  return { media: [{ type: 'video' as const, url, poster }], caption: await readCaption(dir) };
}

export async function generateContent(payload: Record<string, unknown>) {
  const contentId = String(payload.content_id ?? '');
  if (!/^[0-9a-f-]{36}$/i.test(contentId)) throw new Error('content_id is required');
  const item = must(await db.from('content').select('*').eq('id', contentId).single()) as ContentRow;

  try {
    if (!item.brief.trim()) throw new Error('Add a brief first: what should this piece be about?');
    must(await db.from('content').update({ status: 'generating', error: null }).eq('id', item.id));
    const { project, dir: brandDir, system } = await syncProject(item.project_id);

    let result: { caption: string; body?: string[]; media?: ContentRow['media'] };
    if (item.format === 'post' || item.format === 'thread') {
      result = await writeText(item, system);
    } else {
      // Every piece gets a clean folder of its own inside the brand's folder.
      const dir = join(brandDir, 'content', item.id);
      await rm(dir, { recursive: true, force: true });
      await mkdir(dir, { recursive: true });
      result = item.format === 'image' || item.format === 'carousel' ? await makeSlides(item, dir, project.slug) : await makeVideo(item, dir, project.slug);
    }
    must(await db.from('content').update({ ...result, caption: result.caption || item.caption, status: 'ready' }).eq('id', item.id));
    return { status: 'ready' };
  } catch (e) {
    await db.from('content').update({ status: 'failed', error: errText(e).slice(0, 1000) }).eq('id', item.id);
    throw e;
  }
}
