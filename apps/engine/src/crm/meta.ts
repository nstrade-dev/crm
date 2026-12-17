// Meta Conversions API: tells Meta about each link click (and about each chat a link really started), from the server,
// so ad results still count when the visitor's browser blocks the Pixel. The browser Pixel sends the same click with
// the same event id, so Meta counts it once.
import { createHash } from 'node:crypto';
import { db, getSecret, getSetting, must, onChange } from '../db.ts';
import { errText, every, safely } from '../util.ts';

// Graph API versions live about two years. Bump this when Meta announces the end of it.
const GRAPH = 'https://graph.facebook.com/v23.0';
const BATCH = 25;

interface ClickRow {
  id: string;
  created_at: string;
  ip: string | null;
  user_agent: string | null;
  page_url: string | null;
  fbc: string | null;
  fbp: string | null;
  capi_status: string;
  lead_status: string;
  links: LinkMeta | null;
  conversations: { chat_id: number } | null;
}

interface LinkMeta { id: string; meta_event: string; pixel_id: string | null; test_code: string | null }
interface MetaConfig { pixel: string; token: string; testCode: string }

/** The pixel a link reports to: its own when it has one, otherwise the default from Tracking → Setup. */
async function config(link?: Pick<LinkMeta, 'id' | 'pixel_id' | 'test_code'> | null): Promise<MetaConfig> {
  if (link?.pixel_id?.trim()) {
    const token = await getSecret(`meta.capi_token:${link.id}`);
    return { pixel: link.pixel_id.trim(), token: token.trim(), testCode: (link.test_code ?? '').trim() };
  }
  const [pixel, token, testCode] = await Promise.all([getSetting('tracking.pixel_id'), getSecret('meta.capi_token'), getSetting('tracking.test_code')]);
  return { pixel: pixel.trim(), token: token.trim(), testCode: testCode.trim() };
}

async function linkMeta(linkId: string): Promise<LinkMeta | null> {
  return must(await db.from('links').select('id, meta_event, pixel_id, test_code').eq('id', linkId).maybeSingle()) as LinkMeta | null;
}

export async function metaReady(linkId: string): Promise<boolean> {
  const c = await config(await linkMeta(linkId));
  return Boolean(c.pixel && c.token);
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const seconds = (iso: string) => Math.floor(Date.parse(iso) / 1000);

async function post(c: MetaConfig, events: Record<string, unknown>[]) {
  const res = await fetch(`${GRAPH}/${encodeURIComponent(c.pixel)}/events?access_token=${encodeURIComponent(c.token)}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ data: events, ...(c.testCode ? { test_event_code: c.testCode } : {}) }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
  if (!res.ok || body.error) throw new Error(body.error?.message ?? `Meta answered ${res.status}`);
}

function userData(click: ClickRow) {
  return {
    ...(click.ip ? { client_ip_address: click.ip } : {}),
    ...(click.user_agent ? { client_user_agent: click.user_agent } : {}),
    ...(click.fbc ? { fbc: click.fbc } : {}),
    ...(click.fbp ? { fbp: click.fbp } : {}),
  };
}

function eventsFor(click: ClickRow) {
  const events: Record<string, unknown>[] = [];
  if (click.capi_status === 'pending' && click.links?.meta_event) {
    events.push({
      event_name: click.links.meta_event,
      event_time: seconds(click.created_at),
      event_id: click.id,
      action_source: 'website',
      event_source_url: click.page_url ?? undefined,
      user_data: userData(click),
    });
  }
  if (click.lead_status === 'pending') {
    events.push({
      event_name: 'Lead',
      event_time: Math.floor(Date.now() / 1000),
      event_id: `${click.id}-chat`,
      action_source: 'chat',
      user_data: { ...userData(click), ...(click.conversations ? { external_id: sha256(String(click.conversations.chat_id)) } : {}) },
    });
  }
  return events;
}

/** Sends every click (and chat) still waiting to be reported to Meta. */
export async function drain() {
  const rows = must(
    await db
      .from('link_clicks')
      .select('id, created_at, ip, user_agent, page_url, fbc, fbp, capi_status, lead_status, links(id, meta_event, pixel_id, test_code), conversations(chat_id)')
      .or('capi_status.eq.pending,lead_status.eq.pending')
      .order('created_at')
      .limit(BATCH),
  ) as unknown as ClickRow[];
  if (!rows.length) return;
  const configs = new Map<string, Promise<MetaConfig>>();

  for (const click of rows) {
    const key = click.links?.pixel_id?.trim() ? click.links.id : 'default';
    if (!configs.has(key)) configs.set(key, config(click.links));
    const c = await configs.get(key)!;
    const done = (status: 'sent' | 'failed', error: string | null) => ({
      ...(click.capi_status === 'pending' ? { capi_status: status } : {}),
      ...(click.lead_status === 'pending' ? { lead_status: status } : {}),
      capi_error: error,
    });
    let patch;
    try {
      if (!c.pixel || !c.token) throw new Error('Meta Pixel ID or Conversions API token is missing');
      const events = eventsFor(click);
      if (events.length) await post(c, events);
      patch = done('sent', null);
    } catch (e) {
      patch = done('failed', errText(e).slice(0, 300));
    }
    must(await db.from('link_clicks').update(patch).eq('id', click.id));
  }
}

/** Sends a test event (to one link's own pixel, or the default one), so the setup can be checked in Meta's "Test events". */
export async function testMeta(linkId?: string) {
  const c = await config(linkId ? await linkMeta(linkId) : null);
  if (!c.pixel || !c.token) throw new Error('Add the Pixel ID and the Conversions API token first');
  await post(c, [{ event_name: 'PageView', event_time: Math.floor(Date.now() / 1000), action_source: 'website', user_data: { client_user_agent: 'NS Trade test', client_ip_address: '127.0.0.1' } }]);
  return { ok: true, test_code: Boolean(c.testCode) };
}

export function queueMetaDrain() {
  safely('meta', drain);
}

export function startMeta() {
  onChange('link_clicks', 'INSERT', queueMetaDrain);
  return every('meta', 30_000, drain);
}
