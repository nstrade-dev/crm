// The chatbot menu, end to end through the engine: a customer writes or taps, and we check what they get back
// and who ends up in charge of the chat (the menu, the AI, or the team).
import assert from 'node:assert/strict';
import { before, mock, test } from 'node:test';
import { engineUrl, makePg, mockEngineDb, rows, type Pg } from './support/db.ts';

let pg: Pg;
let handleInbound: (bot: any, tg: any, event: any) => Promise<void>;
let bot: any;
const aiCalls: unknown[] = [];
const tg = { typing: async () => undefined };
let nextId = 100;

const WELCOME = 'Hi Alex Doe\nHow can we help?';
const tree = {
  id: 'root', label: '', type: 'menu', text: 'Hi {name}\nHow can we help?', children: [
    { id: 'join', label: 'I want to join', type: 'menu', text: 'Great!', children: [
      { id: 'plans', label: 'Plans', type: 'menu', text: 'Our plans', children: [] },
      { id: 'site', label: 'Website', type: 'link', url: 'https://example.com', children: [] },
      { id: 'half', label: '', type: 'menu', text: 'unfinished', children: [] },
    ] },
    { id: 'products', label: 'Ask about products', type: 'ai', text: 'Ask me anything', children: [] },
    { id: 'team', label: 'Chat with team', type: 'team', text: 'A teammate will reply shortly.', tag: 'wants-human', children: [] },
  ],
};

const event = (text: string, kind = 'message', messageId = nextId++) => ({
  kind, edited: false, chatId: 555, chatType: 'private', messageId, fromOwner: false, from: { id: 555, name: 'Alex Doe', username: 'alex' }, text,
});
const say = (text: string) => handleInbound(bot, tg, event(text));
const tap = (data: string, onMessage = 9001) => handleInbound(bot, tg, event(data, 'callback', onMessage));
/** Messages the bot queued since the last call. Marks them sent, as the outbox would. */
async function outbox() {
  const out = await rows(pg, `select * from messages where status = 'pending' order by created_at`);
  await pg.query(`update messages set status = 'sent', telegram_message_id = coalesce(edit_message_id, 9000) where status = 'pending'`);
  return out;
}
const conv = async () => (await rows(pg, 'select * from conversations'))[0];
const buttons = (m: any) => m.buttons.map((row: any[]) => row.map((b) => b.data ?? b.url));
const lastInbound = async () => (await rows(pg, `select text from messages where direction = 'in' order by created_at desc limit 1`))[0].text;
const count = async (sql: string) => (await rows(pg, sql))[0].n;
/** Skips the few seconds in which the menu is not repeated, so tests need not wait. */
const menuShownEarlier = () => pg.query(`update conversations set menu_shown_at = now() - interval '1 minute'`);

before(async () => {
  pg = await makePg();
  mockEngineDb(pg);
  mock.module(engineUrl('ai/router.ts'), { namedExports: { runAI: async (call: unknown) => (aiCalls.push(call), 'It costs 10.') } });
  ({ handleInbound } = await import(engineUrl('crm/inbound.ts')));
  [bot] = await rows(pg, `insert into bots (name) values ('Support') returning *`);
  await pg.query(`insert into menus (bot_id, enabled, tree) values (null, true, $1)`, [tree]);
});

test('the first message gets the welcome screen, once', async () => {
  await say('hi');
  await say('hello?');
  const out = await outbox();
  assert.equal(out.length, 1);
  assert.equal(out[0].text, WELCOME);
  assert.equal(out[0].sender_type, 'bot');
  assert.deepEqual(buttons(out[0]), [['m:join'], ['m:products'], ['m:team']]);
  assert.equal((await conv()).handler, 'bot');
});

test('a tap rewrites the same message, and the inbox shows the button label', async () => {
  await tap('m:join');
  const out = await outbox();
  assert.equal(out.length, 1);
  assert.equal(Number(out[0].edit_message_id), 9001);
  assert.equal(out[0].text, 'Great!');
  assert.deepEqual(buttons(out[0]), [['m:plans'], ['https://example.com'], ['m:root:b']], 'unfinished button left out, Back added');
  assert.equal(await lastInbound(), 'I want to join');
});

test('deeper screens get Back and Main menu', async () => {
  await tap('m:plans');
  assert.deepEqual(buttons((await outbox())[0]), [['m:join:b', 'm:root:h']]);
  await tap('m:root:h');
  assert.equal((await outbox())[0].text, WELCOME);
  assert.equal(await lastInbound(), 'Main menu');
});

test('a screen deleted since falls back to the first one', async () => {
  await tap('m:gone');
  assert.equal((await outbox())[0].text, WELCOME);
});

test('the AI button lets the AI answer typed questions', async () => {
  await tap('m:products');
  assert.equal((await outbox())[0].text, 'Ask me anything');
  assert.equal((await conv()).handler, 'ai');
  await menuShownEarlier();
  await say('how much is it?');
  await new Promise((r) => setTimeout(r, 4_600)); // the AI waits a moment in case the customer is still typing
  assert.equal(aiCalls.length, 1);
  const ai = await outbox();
  assert.equal(ai.length, 1);
  assert.equal(ai[0].sender_type, 'ai');
  assert.equal(ai[0].text, 'It costs 10.');
});

test('going back to a menu screen leaves the AI', async () => {
  await tap('m:root:b');
  await outbox();
  assert.equal((await conv()).handler, 'bot');
});

test('the team button hands the chat to people, and the bot stays quiet', async () => {
  await tap('m:team');
  assert.equal((await outbox())[0].text, 'A teammate will reply shortly.');
  const c = await conv();
  assert.equal(c.handler, 'team');
  assert.equal(c.status, 'open');
  assert.equal(c.unread, 1, 'it stands out in the inbox');
  assert.equal(await count(`select count(*)::int n from messages where sender_type = 'system' and text = 'Asked for the team'`), 1);
  assert.equal(await count(`select count(*)::int n from contact_tags ct join tags t on t.id = ct.tag_id where t.name = 'wants-human'`), 1);
  await say('my order is late');
  assert.equal((await outbox()).length, 0);
  assert.equal(aiCalls.length, 1, 'no AI either');
});

test('closing the chat gives it back to the bot', async () => {
  await pg.query(`update conversations set status = 'closed'`);
  assert.equal((await conv()).handler, 'bot');
  await say('hi again');
  const out = await outbox();
  assert.equal(out.length, 1);
  assert.equal(out[0].text, WELCOME);
  assert.equal((await conv()).status, 'open');
});

test('a teammate replying takes over, and the menu does not interrupt', async () => {
  const c = await conv();
  await pg.query(`insert into messages (conversation_id, direction, sender_type, text, status) values ($1, 'out', 'agent', 'Hello, I can help', 'sent')`, [c.id]);
  assert.equal((await conv()).handler, 'team');
  await menuShownEarlier();
  await say('thanks');
  assert.equal((await outbox()).length, 0);
});

test('/start always brings the menu back', async () => {
  await say('/start');
  assert.equal((await outbox()).length, 1);
  assert.equal((await conv()).handler, 'bot');
});

test('after a long silence the customer starts at the menu again', async () => {
  await pg.query(`update conversations set handler = 'team', last_inbound_at = now() - interval '2 days', last_outbound_at = now() - interval '2 days'`);
  await say('anyone there?');
  assert.equal((await outbox()).length, 1);
  assert.equal((await conv()).handler, 'bot');
});

test('typing can be sent to the team instead of repeating the menu', async () => {
  await pg.query(`update menus set fallback = 'team'`);
  await say('I have a question');
  assert.equal((await outbox()).length, 0);
  assert.equal((await conv()).handler, 'team');
  assert.equal(await count(`select count(*)::int n from messages where sender_type = 'system' and text = 'Sent to the team'`), 1);
});

test('typing repeats the menu when set to', async () => {
  await pg.query(`update menus set fallback = 'menu'`);
  await pg.query(`update conversations set handler = 'bot'`);
  await menuShownEarlier();
  await say('what?');
  assert.equal((await outbox()).length, 1);
});

test("a bot's own menu wins, and switching it off silences the bot", async () => {
  await pg.query(`insert into menus (bot_id, enabled, tree) values ($1, false, $2)`, [bot.id, tree]);
  const before = await count(`select count(*)::int n from messages`);
  await menuShownEarlier();
  await say('hello');
  await tap('m:join');
  assert.equal((await outbox()).length, 0);
  assert.equal(await count(`select count(*)::int n from messages`), before + 1, 'the typed message is kept, the stale tap ignored');
});
