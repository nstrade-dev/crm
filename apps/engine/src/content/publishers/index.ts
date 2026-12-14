import { db, must } from '../../db.ts';
import type { ChannelRow, ContentRow } from '../../types.ts';
import { log } from '../../util.ts';

export type PublishResult = { ok: true; url: string } | { ok: false; reason: string };

/** One of these per social platform. It posts a finished piece and returns its public link. */
export interface Publisher {
  publish(item: ContentRow, channel: ChannelRow): Promise<PublishResult>;
}

const notConnected: Publisher = {
  async publish(_item, channel) {
    return { ok: false, reason: `${channel.platform} is not connected yet` };
  },
};

/** Register real connections here as they are built, e.g. { instagram: instagramPublisher }. */
const publishers: Partial<Record<ChannelRow['platform'], Publisher>> = {};

const reported = new Set<string>();

/** Publishes scheduled pieces whose time has come. Pieces on unconnected platforms simply stay scheduled. */
export async function publishDue() {
  const due = must(
    await db.from('content').select('*').eq('status', 'scheduled').lte('scheduled_at', new Date().toISOString()).order('scheduled_at').limit(20),
  ) as ContentRow[];
  for (const item of due) {
    const channel = must(await db.from('channels').select('*').eq('id', item.channel_id).single()) as ChannelRow;
    const result = await (publishers[channel.platform] ?? notConnected).publish(item, channel);
    if (result.ok) {
      must(
        await db.from('content').update({ status: 'published', published_at: new Date().toISOString(), external_url: result.url }).eq('id', item.id),
      );
    } else if (!reported.has(item.id)) {
      reported.add(item.id);
      log('publish', `${item.id} left as scheduled: ${result.reason}`);
    }
  }
}
