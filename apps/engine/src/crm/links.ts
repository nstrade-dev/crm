// Tracking links: works out which link brought a customer into a chat, and which chatbot screen they should see first.
// A bot link arrives as "/start c<click id>". A business link arrives as its pre-filled message, sent unchanged.
import { db, must } from '../db.ts';
import type { ConversationRow } from '../types.ts';
import { metaReady, queueMetaDrain } from './meta.ts';

interface LinkRow { id: string; target: 'business' | 'bot'; message: string; screen_id: string | null }

const START = /^\/start\s+c([0-9a-f]{32})\s*$/i;
const normal = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();

/** "/start c<hex>" → the click id, as a uuid. */
export function clickFrom(text: string): string | null {
  const hex = START.exec(text)?.[1]?.toLowerCase();
  return hex ? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` : null;
}

async function remember(conv: ConversationRow, linkId: string) {
  // The first link wins: a returning customer who taps another link later still belongs to the one that found them.
  must(await db.from('conversations').update({ link_id: linkId }).eq('id', conv.id).is('link_id', null));
}

/**
 * Returns the link that started this message, or null. `screen` is the chatbot screen to open, if the link names one.
 * Only a chat's first message can match a business link: later on, the same words are just the customer talking.
 */
export async function fromLink(conv: ConversationRow & { link_id?: string | null }, text: string, business: boolean): Promise<{ screen: string | null; bot: boolean } | null> {
  const clickId = clickFrom(text);
  if (clickId) {
    const click = must(await db.from('link_clicks').select('id, conversation_id, links(id, screen_id)').eq('id', clickId).maybeSingle()) as
      | { id: string; conversation_id: string | null; links: { id: string; screen_id: string | null } | null }
      | null;
    if (!click?.links) return { screen: null, bot: true };
    await remember(conv, click.links.id);
    if (!click.conversation_id) {
      const lead = await metaReady(click.links.id);
      must(await db.from('link_clicks').update({ conversation_id: conv.id, ...(lead ? { lead_status: 'pending' } : {}) }).eq('id', click.id));
      if (lead) queueMetaDrain();
    }
    return { screen: click.links.screen_id, bot: true };
  }

  if (!business || conv.last_inbound_at || conv.link_id || !text.trim()) return null;
  const links = must(await db.from('links').select('id, target, message, screen_id').eq('target', 'business').eq('enabled', true).neq('message', '')) as LinkRow[];
  const match = links.find((l) => normal(l.message) === normal(text));
  if (!match) return null;
  await remember(conv, match.id);
  return { screen: match.screen_id, bot: false };
}
