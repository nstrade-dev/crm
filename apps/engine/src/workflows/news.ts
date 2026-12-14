import { runAI } from '../ai/router.ts';
import { db, must } from '../db.ts';
import { errText } from '../util.ts';
import { fetchFeed, type FeedItem } from './rss.ts';
import type { Plugin } from './types.ts';

interface NewsConfig {
  feeds?: string[];
  target_chat_id?: string | number;
  language?: string;
  max_per_run?: number;
  seen?: string[];
}

const SEEN_LIMIT = 500;

export const news: Plugin = {
  kind: 'news',
  label: 'News to channel',
  config: {
    feeds: 'List of RSS/Atom feed addresses',
    target_chat_id: 'Channel to post to (the bot must be an admin there)',
    language: 'Language to translate into, e.g. Indonesian',
    max_per_run: 'Most posts per run (default 3)',
  },
  async run(workflow, tg) {
    const config = workflow.config as NewsConfig;
    if (!tg) return 'No bot attached, or the bot is offline';
    if (!config.feeds?.length || !config.target_chat_id) return 'Add at least one feed and a target channel';

    const seen = new Set(config.seen ?? []);
    const fresh: FeedItem[] = [];
    const problems: string[] = [];
    for (const url of config.feeds) {
      try {
        fresh.push(...(await fetchFeed(url)).filter((item) => !seen.has(item.link)));
      } catch (e) {
        problems.push(errText(e));
      }
    }
    const picked = fresh.sort((a, b) => b.date - a.date).slice(0, Math.max(1, Number(config.max_per_run) || 3));

    let posted = 0;
    for (const item of picked.reverse()) {
      const text = await runAI({
        service: 'workflow.text',
        system: `You write posts for a Telegram news channel in ${config.language || 'English'}. Given a headline and excerpt, write: the headline on the first line, a blank line, then a 2 to 3 sentence summary. Plain text only, no markdown, no hashtags, no link. Stay faithful to the source.`,
        prompt: `Headline: ${item.title}\n\nExcerpt: ${item.summary || '(none)'}`,
      });
      await tg.sendText(config.target_chat_id, `${text}\n\n${item.link}`);
      seen.add(item.link);
      posted++;
      // Saved after every post so a crash mid-run can never post the same story twice.
      const remembered = [...seen].slice(-SEEN_LIMIT);
      must(await db.from('workflows').update({ config: { ...config, seen: remembered } }).eq('id', workflow.id));
    }
    return [`Posted ${posted} of ${fresh.length} new`, ...problems].join(' · ');
  },
};
