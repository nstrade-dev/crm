// The outbox: everything written to a customer is saved first, then sent to Telegram here.
// The promises that matter: a message is never sent twice, and a message that cannot go out says why.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { engineUrl, makePg, mockEngineDb, rows, type FakeDb, type Pg } from './support/db.ts';

let pg: Pg;
let db: FakeDb;
let deliver: (message: any, botFor: (id: string | null) => any) => Promise<void>;
let conv: any;

/** A stand-in Telegram bot that records what it was asked to send. */
function fakeTelegram() {
  const calls: { kind: string; chatId: number; text: string; opts: any; messageId?: number }[] = [];
  let next = 500;
  let refuse: string | null = null;
  return {
    calls,
    refuse(reason: string | null) { refuse = reason; },
    async sendText(chatId: number, text: string, opts: any) {
      if (refuse) throw new Error(refuse);
      calls.push({ kind: 'send', chatId, text, opts });
      return next++;
    },
    async editText(chatId: number, messageId: number, text: string, opts: any) {
      calls.push({ kind: 'edit', chatId, text, opts, messageId });
      return messageId !== 404;
    },
    async sendMedia() { throw new Error('not used'); },
  };
}

async function queue(fields: Record<string, unknown>) {
  const [m] = await rows(pg, `insert into messages (conversation_id, direction, status, sender_type, text, buttons, edit_message_id, created_at)
    values ($1, 'out', 'pending', $2, $3, $4, $5, coalesce($6::timestamptz, now())) returning *`,
    [conv.id, fields.sender_type ?? 'agent', fields.text ?? '', fields.buttons ? JSON.stringify(fields.buttons) : null, fields.edit_message_id ?? null, fields.created_at ?? null]);
  return m;
}
const reload = async (id: string) => (await rows(pg, `select * from messages where id = $1`, [id]))[0];

before(async () => {
  pg = await makePg();
  db = mockEngineDb(pg);
  ({ deliver } = await import(engineUrl('telegram/outbox.ts')));
  const [bot] = await rows(pg, `insert into bots (name) values ('B') returning id`);
  const [contact] = await rows(pg, `insert into contacts (telegram_id, name) values (42, 'C') returning id`);
  [conv] = await rows(pg, `insert into conversations (bot_id, contact_id, chat_id, business_connection_id) values ($1, $2, 42, 'bc-9') returning *`, [bot.id, contact.id]);
});

test('a reply is sent through the right chat and business account, then marked sent', async () => {
  const tg = fakeTelegram();
  const m = await queue({ text: 'Hello!', buttons: [[{ text: 'Menu', data: 'm:root' }]] });
  await deliver(m, () => tg);
  assert.equal(tg.calls.length, 1);
  assert.equal(tg.calls[0]!.chatId, 42);
  assert.equal(tg.calls[0]!.opts.businessConnectionId, 'bc-9');
  assert.deepEqual(tg.calls[0]!.opts.buttons, [[{ text: 'Menu', data: 'm:root' }]]);
  const after = await reload(m.id);
  assert.equal(after.status, 'sent');
  assert.equal(Number(after.telegram_message_id), 500);
});

test('if saving "sent" fails, the retry does not message the customer again', async () => {
  const tg = fakeTelegram();
  const m = await queue({ text: 'Only once please' });
  db.failNext.set('update:messages', 'database hiccup');
  await assert.rejects(deliver(m, () => tg), /database hiccup/);
  assert.equal((await reload(m.id)).status, 'pending');
  await deliver(m, () => tg);
  assert.equal(tg.calls.length, 1, 'Telegram was asked once');
  assert.equal((await reload(m.id)).status, 'sent');
});

test('a menu tap edits the message in place', async () => {
  const tg = fakeTelegram();
  const m = await queue({ sender_type: 'bot', text: 'Screen 2', edit_message_id: 321 });
  await deliver(m, () => tg);
  assert.deepEqual(tg.calls.map((c) => c.kind), ['edit']);
  assert.equal(Number((await reload(m.id)).telegram_message_id), 321);
});

test('when the old message can no longer be edited, a new one is sent', async () => {
  const tg = fakeTelegram();
  const m = await queue({ sender_type: 'bot', text: 'Screen 3', edit_message_id: 404 });
  await deliver(m, () => tg);
  assert.deepEqual(tg.calls.map((c) => c.kind), ['edit', 'send']);
  assert.equal((await reload(m.id)).status, 'sent');
});

test('when Telegram refuses, the message shows as failed with the reason', async () => {
  const tg = fakeTelegram();
  tg.refuse('Bad Request: BUSINESS_PEER_INVALID');
  const m = await queue({ text: 'Hi' });
  await deliver(m, () => tg);
  const after = await reload(m.id);
  assert.equal(after.status, 'failed');
  assert.match(after.error, /BUSINESS_PEER_INVALID/);
});

test('with the bot offline, a message waits a little, then fails', async () => {
  const fresh = await queue({ text: 'Soon' });
  await deliver(fresh, () => null);
  assert.equal((await reload(fresh.id)).status, 'pending', 'a quick restart should not lose it');
  const old = await queue({ text: 'Late', created_at: new Date(Date.now() - 5 * 60_000).toISOString() });
  await deliver(old, () => null);
  const after = await reload(old.id);
  assert.equal(after.status, 'failed');
  assert.equal(after.error, 'The bot is offline');
});

test('internal team notes never reach the customer', async () => {
  const tg = fakeTelegram();
  const m = await queue({ sender_type: 'system', text: 'AI handed off to the team' });
  await deliver(m, () => tg);
  assert.equal(tg.calls.length, 0);
  assert.equal((await reload(m.id)).status, 'sent');
});
