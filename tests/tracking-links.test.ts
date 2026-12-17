// Tracking links, as a visitor's browser meets them: counting the click, where it sends them, which Meta pixel hears about it.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { addUser, as, makePg, rows, type Pg } from './support/db.ts';

let pg: Pg;
let owner: string;
const VISITOR = { 'x-forwarded-for': '203.0.113.9, 10.0.0.1', 'user-agent': 'Phone UA' };
let n = 0;
const clickId = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;

/** What /l/<slug> does in the browser: one call, as an anonymous visitor. */
async function open(slug: string, id = clickId(), extra: { fbc?: string; utm?: object } = {}) {
  const [row] = await as(pg, 'anon', () =>
    rows(pg, `select open_link($1, $2, 'https://site.test/', 'https://ref.test/', $3, null, $4) as r`, [id, slug, extra.fbc ?? null, JSON.stringify(extra.utm ?? {})]),
    VISITOR,
  );
  return { id, result: row.r };
}
const click = async (id: string) => (await rows(pg, `select * from link_clicks where id = $1`, [id]))[0];
const setting = (key: string, value: string) => pg.query(`update settings set value = to_jsonb($2::text) where key = $1`, [key, value]);

before(async () => {
  pg = await makePg();
  owner = await addUser(pg, 'owner@test.local');
  await pg.query(`insert into bots (name, username) values ('Shop', 'shop_bot')`);
  await pg.query(`insert into links (slug, name, target, message, meta_event) values ('join', 'Join', 'business', 'Hi, I want to join', 'Lead')`);
  await pg.query(`insert into links (slug, name, target, meta_event) values ('promo', 'Promo', 'bot', 'Lead')`);
  await setting('tracking.business_username', 'myshop');
});

test('a business link opens the business account with the message typed in', async () => {
  const { id, result } = await open('JOIN', undefined, { fbc: 'fb.1.1.abc', utm: { utm_source: 'ig' } });
  assert.equal(result.target, 'business');
  assert.equal(result.username, 'myshop');
  assert.equal(result.message, 'Hi, I want to join');
  const c = await click(id);
  assert.equal(c.ip, '203.0.113.9', 'the real visitor IP, not the proxy');
  assert.equal(c.user_agent, 'Phone UA');
  assert.equal(c.fbc, 'fb.1.1.abc');
  assert.deepEqual(c.utm, { utm_source: 'ig' });
});

test('a bot link opens the bot', async () => {
  const { result } = await open('promo');
  assert.equal(result.target, 'bot');
  assert.equal(result.username, 'shop_bot');
});

test('reloading the page counts as one click', async () => {
  const id = clickId();
  await open('promo', id);
  await open('promo', id);
  assert.equal((await rows(pg, `select count(*)::int n from link_clicks where id = $1`, [id]))[0].n, 1);
});

test('unknown and switched-off links lead nowhere', async () => {
  assert.equal((await open('nope')).result, null);
  await pg.query(`update links set enabled = false where slug = 'promo'`);
  assert.equal((await open('promo')).result, null);
  await pg.query(`update links set enabled = true where slug = 'promo'`);
});

test('nothing goes to Meta until a pixel and token are set', async () => {
  const { id, result } = await open('join');
  assert.equal(result.pixel_id, '');
  assert.equal((await click(id)).capi_status, 'none');
});

test('with the default pixel set, clicks queue for Meta', async () => {
  await setting('tracking.pixel_id', '111');
  await pg.query(`insert into secrets (key, value) values ('meta.capi_token', 'default-token')`);
  const { id, result } = await open('join');
  assert.equal(result.pixel_id, '111');
  assert.equal(result.event, 'Lead');
  assert.equal((await click(id)).capi_status, 'pending');
});

test('a link with its own pixel reports there, and only once its own token is set', async () => {
  const [link] = await rows(pg, `insert into links (slug, name, message, meta_event, pixel_id) values ('own', 'Own', 'hi', 'Lead', '222') returning id`);
  const first = await open('own');
  assert.equal(first.result.pixel_id, '222');
  assert.equal((await click(first.id)).capi_status, 'none', 'the default token must not be used for another pixel');
  await pg.query(`insert into secrets (key, value) values ($1, 'own-token')`, [`meta.capi_token:${link.id}`]);
  const second = await open('own');
  assert.equal((await click(second.id)).capi_status, 'pending');
});

test('deleting a link deletes its own Meta token', async () => {
  const [link] = await rows(pg, `select id from links where slug = 'own'`);
  await pg.query(`delete from links where id = $1`, [link.id]);
  assert.equal((await rows(pg, `select count(*)::int n from secrets where key = $1`, [`meta.capi_token:${link.id}`]))[0].n, 0);
  assert.equal((await rows(pg, `select count(*)::int n from secrets where key = 'meta.capi_token'`))[0].n, 1, 'the default token stays');
});

test('visitors cannot read clicks or stats', async () => {
  await assert.rejects(as(pg, 'anon', () => rows(pg, `select * from link_clicks`)), /permission denied/);
  await assert.rejects(as(pg, 'anon', () => rows(pg, `select link_stats(30)`)), /permission denied/);
  await assert.rejects(as(pg, 'anon', () => rows(pg, `select * from links`)), /permission denied/);
});

test('stats count clicks and the chats they started', async () => {
  const [link] = await rows(pg, `select id from links where slug = 'join'`);
  const [bot] = await rows(pg, `select id from bots limit 1`);
  const [contact] = await rows(pg, `insert into contacts (telegram_id, name) values (5, 'C') returning id`);
  await pg.query(`insert into conversations (bot_id, contact_id, chat_id, link_id) values ($1, $2, 5, $3)`, [bot.id, contact.id, link.id]);
  const total = (await rows(pg, `select count(*)::int n from link_clicks`))[0].n;
  const [{ s }] = await as(pg, owner, () => rows(pg, `select link_stats(7) as s`));
  assert.equal(s.clicks, total);
  assert.equal(s.chats, 1);
  assert.equal(s.days.length, 7);
});
