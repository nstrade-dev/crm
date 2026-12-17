// After the click: matching the chat to the link that brought it, and reporting to Meta from the server.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { before, mock, test } from 'node:test';
import { as, engineUrl, makePg, mockEngineDb, rows, type Pg } from './support/db.ts';

let pg: Pg;
let handleInbound: (bot: any, tg: any, event: any) => Promise<void>;
let drain: () => Promise<void>;
let bot: any;
const tg = { typing: async () => undefined };
let nextId = 1;

/** Everything sent to Meta, with a way to make Meta refuse. */
const meta: { url: string; body: any }[] = [];
let metaRefuses = false;
mock.method(globalThis, 'fetch', async (url: string, init: { body: string }) => {
  meta.push({ url: String(url), body: JSON.parse(init.body) });
  return metaRefuses
    ? new Response(JSON.stringify({ error: { message: 'Invalid OAuth access token' } }), { status: 400 })
    : new Response(JSON.stringify({ events_received: 1 }));
});

const tree = { id: 'root', label: '', type: 'menu', text: 'Welcome', children: [{ id: 'vip', label: 'VIP', type: 'menu', text: 'VIP screen', children: [] }] };

const message = (chatId: number, text: string, business = false) =>
  handleInbound(bot, tg, {
    kind: business ? 'business_message' : 'message', edited: false, chatId, chatType: 'private', messageId: nextId++,
    businessConnectionId: business ? 'bc-1' : undefined, fromOwner: false, from: { id: chatId, name: 'Customer' }, text,
  });
async function click(slug: string, id: string) {
  await as(pg, 'anon', () => rows(pg, `select open_link($1, $2, 'https://site.test/page', '', 'fb.1.1.abc', null, '{}')`, [id, slug]), {
    'x-forwarded-for': '203.0.113.9', 'user-agent': 'Phone UA',
  });
}
const convOf = async (chatId: number) => (await rows(pg, `select * from conversations where chat_id = $1`, [chatId]))[0];
const clickRow = async (id: string) => (await rows(pg, `select * from link_clicks where id = $1`, [id]))[0];
const pending = async () => rows(pg, `select text from messages where status = 'pending' order by created_at`);
const sent = async () => pg.query(`update messages set status = 'sent' where status = 'pending'`);

before(async () => {
  pg = await makePg();
  mockEngineDb(pg);
  mock.module(engineUrl('ai/router.ts'), { namedExports: { runAI: async () => 'AI reply' } });
  ({ handleInbound } = await import(engineUrl('crm/inbound.ts')));
  ({ drain } = await import(engineUrl('crm/meta.ts')));
  [bot] = await rows(pg, `insert into bots (name, username) values ('Shop', 'shop_bot') returning *`);
  await pg.query(`insert into menus (enabled, tree) values (true, $1)`, [tree]);
  await pg.query(`update settings set value = '"myshop"' where key = 'tracking.business_username'`);
  await pg.query(`update settings set value = '"111"' where key = 'tracking.pixel_id'`);
  await pg.query(`update settings set value = '"TEST42"' where key = 'tracking.test_code'`);
  await pg.query(`insert into secrets (key, value) values ('meta.capi_token', 'default-token')`);
  await pg.query(`insert into links (slug, name, target, meta_event, screen_id) values ('promo', 'Promo', 'bot', 'Lead', 'vip')`);
  await pg.query(`insert into links (slug, name, target, message, meta_event) values ('join', 'Join', 'business', 'Halo, mau join NS Trade', 'Contact')`);
});

test('the server reports each click to Meta with the same id as the browser Pixel', async () => {
  const id = '00000000-0000-4000-8000-000000000001';
  await click('promo', id);
  await drain();
  assert.equal(meta.length, 1);
  assert.match(meta[0]!.url, /\/111\/events\?access_token=default-token$/);
  const [event] = meta[0]!.body.data;
  assert.equal(event.event_id, id, 'same id as the browser, so Meta counts it once');
  assert.equal(event.event_name, 'Lead');
  assert.equal(event.action_source, 'website');
  assert.equal(event.user_data.client_ip_address, '203.0.113.9');
  assert.equal(event.user_data.fbc, 'fb.1.1.abc');
  assert.equal(meta[0]!.body.test_event_code, 'TEST42');
  assert.equal((await clickRow(id)).capi_status, 'sent');
  await drain();
  assert.equal(meta.length, 1, 'never sent twice');
});

test('a bot link opens its own screen and is credited with the chat, which Meta hears about as a Lead', async () => {
  const id = '00000000-0000-4000-8000-000000000002';
  await click('promo', id);
  await drain();
  meta.length = 0;
  await message(700, `/start c${id.replaceAll('-', '')}`);
  assert.deepEqual((await pending()).map((m) => m.text), ['VIP screen'], 'the screen the link points to, not the welcome');
  await sent();
  const conv = await convOf(700);
  const [link] = await rows(pg, `select id from links where slug = 'promo'`);
  assert.equal(conv.link_id, link.id);
  assert.equal((await clickRow(id)).conversation_id, conv.id);
  const [stored] = await rows(pg, `select text from messages where conversation_id = $1 and direction = 'in'`, [conv.id]);
  assert.equal(stored.text, '/start', 'the team sees a plain /start, not the code');

  await drain();
  const [event] = meta[0]!.body.data;
  assert.equal(event.event_name, 'Lead');
  assert.equal(event.action_source, 'chat');
  assert.equal(event.event_id, `${id}-chat`);
  assert.equal(event.user_data.external_id, createHash('sha256').update('700').digest('hex'));
});

test('a business link is recognised by its pre-filled first message', async () => {
  await message(800, '  halo,  mau JOIN ns trade ', true);
  const [link] = await rows(pg, `select id from links where slug = 'join'`);
  assert.equal((await convOf(800)).link_id, link.id, 'spacing and capitals do not matter');
  await sent();
});

test('the same words later in a chat are not a new link visit', async () => {
  await message(900, 'hello', true);
  await sent();
  await message(900, 'Halo, mau join NS Trade', true);
  assert.equal((await convOf(900)).link_id, null);
});

test('the first link keeps the credit', async () => {
  const id = '00000000-0000-4000-8000-000000000003';
  await pg.query(`insert into links (slug, name, target) values ('other', 'Other', 'bot')`);
  await click('other', id);
  await message(700, `/start c${id.replaceAll('-', '')}`);
  const [promo] = await rows(pg, `select id from links where slug = 'promo'`);
  assert.equal((await convOf(700)).link_id, promo.id);
});

test('when Meta refuses, the click is marked failed with the reason', async () => {
  const id = '00000000-0000-4000-8000-000000000004';
  await click('promo', id);
  metaRefuses = true;
  await drain();
  metaRefuses = false;
  const row = await clickRow(id);
  assert.equal(row.capi_status, 'failed');
  assert.match(row.capi_error, /Invalid OAuth/);
});
