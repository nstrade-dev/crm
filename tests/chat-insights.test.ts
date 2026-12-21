// Marks on messages, topics, tag groups, source codes, and the day-by-day numbers built from them.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { addUser, as, makePg, rows, type Pg } from './support/db.ts';

let pg: Pg;
let owner: string, agent: string, creator: string;
let bot: string;
const one = async (sql: string, params: unknown[] = []) => (await rows(pg, sql, params))[0];
const tagId = async (name: string) => (await one(`select id from tags where lower(name) = lower($1)`, [name])).id as string;

/** A customer with a chat. */
async function chat(telegramId: number, name: string) {
  const contact = await one(`insert into contacts (telegram_id, name) values ($1, $2) returning id`, [telegramId, name]);
  const conv = await one(`insert into conversations (bot_id, contact_id, chat_id) values ($1, $2, $3) returning id`, [bot, contact.id, telegramId]);
  return { contact: contact.id as string, conv: conv.id as string };
}
/** A message at a Jakarta time, e.g. '2026-12-15 10:00'. */
async function msg(conv: string, direction: 'in' | 'out', at: string, text = 'hi', sender?: string) {
  const row = await one(
    `insert into messages (conversation_id, direction, sender_type, sender_id, text, status, created_at)
     values ($1, $2, $3, $4, $5, $6, ($7::timestamp at time zone 'Asia/Jakarta')) returning id`,
    [conv, direction, direction === 'in' ? 'contact' : 'agent', sender ?? null, text, direction === 'in' ? 'received' : 'sent', at],
  );
  return row.id as string;
}
/** A mark by a teammate; resolving ("close") always comes with a topic title. */
const mark = (conv: string, message: string, kind: string, tag?: string, title = kind === 'close' ? 'Deposit question' : null) =>
  as(pg, agent, () => rows(pg, `insert into chat_marks (conversation_id, message_id, kind, tag_id, title) values ($1, $2, $3, $4, $5) returning id`, [conv, message, kind, tag ?? null, title]));
const status = async (conv: string) => (await one(`select status from conversations where id = $1`, [conv])).status;
const contactTags = async (contact: string) => (await rows(pg, `select t.name from contact_tags ct join tags t on t.id = ct.tag_id where ct.contact_id = $1`, [contact])).map((r) => r.name as string).sort((x, y) => x.localeCompare(y, 'en', { sensitivity: 'base' }));
const day = async (d: string, who = agent) => (await as(pg, who, () => rows(pg, `select day_report($1::date) as r`, [d])))[0].r;
const calendar = async (from: string, to: string) => (await as(pg, agent, () => rows(pg, `select calendar_stats($1::date, $2::date) as r`, [from, to])))[0].r;

before(async () => {
  pg = await makePg();
  owner = await addUser(pg, 'owner@test.local');
  agent = await addUser(pg, 'agent@test.local', 'agent');
  creator = await addUser(pg, 'creator@test.local', 'creator');
  bot = (await one(`insert into bots (name) values ('B') returning id`)).id;
  await pg.query(`insert into tags (name, color) values ('iseng', 'gray'), ('pindah ib', 'purple')`);
});

test('starting setup: a Stage group with NDA and Interest, offered on messages', async () => {
  const stage = await one(`select * from tag_groups where name = 'Stage'`);
  assert.equal(stage.on_messages, true);
  assert.deepEqual((await rows(pg, `select name from tags where group_id = $1 order by position`, [stage.id])).map((r) => r.name), ['NDA', 'Interest']);
  assert.match((await one(`select value from settings where key = 'report.template'`)).value, /\{\{total_chats\}\}/);
});

test('tag names are unique within a group, whatever the capitals', async () => {
  await assert.rejects(pg.query(`insert into tags (name) values ('ISENG')`), /tags_name/);
  const source = await one(`select id from tag_groups where name = 'Source'`);
  await pg.query(`insert into tags (name, group_id) values ('Iseng', $1)`, [source.id]); // same word, other group: fine
  await pg.query(`delete from tags where group_id = $1`, [source.id]);
});

test('in a one-at-a-time group a new value replaces the old one', async () => {
  const { contact } = await chat(1, 'Ann');
  await pg.query(`insert into contact_tags (contact_id, tag_id) values ($1, $2), ($1, $3)`, [contact, await tagId('Interest'), await tagId('iseng')]);
  await pg.query(`insert into contact_tags (contact_id, tag_id) values ($1, $2)`, [contact, await tagId('NDA')]);
  assert.deepEqual(await contactTags(contact), ['iseng', 'NDA']);
});

test('closing at the last message closes the chat; the next customer message reopens it', async () => {
  const { conv } = await chat(2, 'Bo');
  await msg(conv, 'in', '2026-12-15 10:00');
  const last = await msg(conv, 'out', '2026-12-15 10:05', 'done', agent);
  await mark(conv, last, 'close');
  assert.equal(await status(conv), 'closed');
  await msg(conv, 'in', '2026-12-16 09:00');
  assert.equal(await status(conv), 'open');
});

test('closing at an older message leaves the chat open when the customer wrote after it', async () => {
  const { conv } = await chat(3, 'Cy');
  const old = await msg(conv, 'in', '2026-12-15 10:00');
  await msg(conv, 'in', '2026-12-16 10:00');
  await mark(conv, old, 'close');
  assert.equal(await status(conv), 'open');
});

test('undoing a close works the state out again', async () => {
  const { conv } = await chat(4, 'Di');
  const m = await msg(conv, 'in', '2026-12-15 10:00');
  const [k] = await mark(conv, m, 'close');
  assert.equal(await status(conv), 'closed');
  await as(pg, agent, () => rows(pg, `delete from chat_marks where id = $1`, [k.id]));
  assert.equal(await status(conv), 'closed', 'no marks left: the state is left as it was');
  await mark(conv, m, 'reopen');
  assert.equal(await status(conv), 'open');
});

test('marking NDA on a message tags the customer; undoing removes it', async () => {
  const { conv, contact } = await chat(5, 'Ed');
  const m = await msg(conv, 'in', '2026-12-15 11:00', 'ok I pay');
  const [k] = await mark(conv, m, 'tag', await tagId('NDA'));
  assert.deepEqual(await contactTags(contact), ['NDA']);
  await mark(conv, m, 'tag', await tagId('NDA')).then(() => assert.fail('marked twice'), (e) => assert.match(e.message, /chat_marks_once/));
  await as(pg, agent, () => rows(pg, `delete from chat_marks where id = $1`, [k.id]));
  assert.deepEqual(await contactTags(contact), []);
});

test("a message can only be marked in its own chat, and only by the CRM team", async () => {
  const a = await chat(6, 'Fa');
  const b = await chat(7, 'Gi');
  const m = await msg(a.conv, 'in', '2026-12-15 12:00');
  await assert.rejects(mark(b.conv, m, 'close'), /another chat/);
  await assert.rejects(as(pg, creator, () => rows(pg, `insert into chat_marks (conversation_id, message_id, kind, title) values ($1, $2, 'close', 'x')`, [a.conv, m])), /row-level security/);
});

test('a source code at the end of a message tags where the customer came from', async () => {
  const group = await one(`select id from tag_groups where name = 'Source'`);
  const ig = await one(`insert into tags (name, group_id) values ('Instagram', $1) returning id`, [group.id]);
  const tt = await one(`insert into tags (name, group_id) values ('TikTok', $1) returning id`, [group.id]);
  await pg.query(`insert into source_codes (code, tag_ids) values ('IG', $1), ('tt-bio', $2)`, [[ig.id, await tagId('pindah ib')], [tt.id]]);
  const { conv, contact } = await chat(8, 'Hu');
  await msg(conv, 'in', '2026-12-15 13:00', 'Halo, mau join NS Trade\n\n[ig] ');
  assert.deepEqual(await contactTags(contact), ['Instagram', 'pindah ib']);
  await msg(conv, 'in', '2026-12-15 13:01', 'the code [tt-bio] in the middle does nothing');
  await msg(conv, 'out', '2026-12-15 13:02', 'our own message [tt-bio]');
  await msg(conv, 'in', '2026-12-15 13:03', 'unknown [zz]');
  assert.deepEqual(await contactTags(contact), ['Instagram', 'pindah ib']);
  await msg(conv, 'in', '2026-12-16 08:00', 'again [TT-BIO]');
  assert.deepEqual(await contactTags(contact), ['pindah ib', 'TikTok'], 'one source at a time');
  const anchored = await one(`select message_id from contact_tags where contact_id = $1 and tag_id = $2`, [contact, tt.id]);
  assert.ok(anchored.message_id, 'the tag remembers the message it came from');
});

test('topics: a first message is new, the next day continues it, after a close it is new again', async () => {
  await pg.exec(`delete from chat_marks; delete from messages; delete from contact_tags; delete from conversations; delete from contacts`);
  const { conv, contact } = await chat(10, 'Ika');
  await msg(conv, 'in', '2026-12-14 23:50');          // late evening, Jakarta
  await msg(conv, 'out', '2026-12-14 23:55', 'hello', agent);
  await msg(conv, 'in', '2026-12-15 09:00');          // next day, never closed: continues
  const last15 = await msg(conv, 'out', '2026-12-15 09:10', 'bye', agent);
  await mark(conv, last15, 'close');
  await msg(conv, 'in', '2026-12-16 10:00');          // after the close: a new topic
  const [d14, d15, d16] = [await day('2026-12-14'), await day('2026-12-15'), await day('2026-12-16')];
  assert.equal(d14.chats[0].new_topic, true);
  assert.equal(d15.chats[0].new_topic, false);
  assert.equal(d15.chats[0].closed, true);
  assert.equal(d16.chats[0].new_topic, true);
  assert.deepEqual(d15.chats[0].agents, [agent]);
  assert.equal(d15.chats[0].contact.name, 'Ika');
  assert.equal(d15.chats[0].messages_in, 1);
  assert.equal(d15.chats[0].messages_out, 1);

  // "Reopen here" on a message makes it a new topic, even without a close before it.
  const second = await msg(conv, 'in', '2026-12-16 15:00', 'another question');
  await mark(conv, second, 'reopen');
  const k = await one(`select count(*)::int n from topic_starts('2026-12-16'::timestamptz - interval '1 day', '2026-12-18'::timestamptz) where conversation_id = $1`, [conv]);
  assert.equal(k.n, 2);
  void contact;
});

test('day numbers: chats, new topics, tickets, and tags counted the right way', async () => {
  await pg.exec(`delete from chat_marks; delete from messages; delete from contact_tags; delete from conversations; delete from contacts`);
  const a = await chat(20, 'A');
  const b = await chat(21, 'B');
  const c = await chat(22, 'C');
  // A: curious ("iseng" since day 1), interested on the 15th, buys on the 16th.
  const a1 = await msg(a.conv, 'in', '2026-12-15 10:00');
  await pg.query(`insert into contact_tags (contact_id, tag_id, created_at) values ($1, $2, ('2026-12-15 10:01'::timestamp at time zone 'Asia/Jakarta'))`, [a.contact, await tagId('iseng')]);
  await mark(a.conv, a1, 'tag', await tagId('Interest'));
  const a2 = await msg(a.conv, 'in', '2026-12-16 10:00', 'ok deal');
  await mark(a.conv, a2, 'tag', await tagId('NDA'));
  // B: from "pindah ib", buys on the 16th.
  await pg.query(`insert into contact_tags (contact_id, tag_id, created_at) values ($1, $2, '2026-12-10')`, [b.contact, await tagId('pindah ib')]);
  const b1 = await msg(b.conv, 'in', '2026-12-16 11:00');
  await mark(b.conv, b1, 'tag', await tagId('NDA'));
  // C: only we wrote on the 16th — not a chat in.
  await msg(c.conv, 'out', '2026-12-16 12:00', 'follow up', agent);
  await pg.query(`insert into tickets (title, created_at) values ('t', ('2026-12-16 13:00'::timestamp at time zone 'Asia/Jakarta'))`);

  const cal = await calendar('2026-12-15', '2026-12-17');
  assert.deepEqual(cal.map((d: any) => d.day), ['2026-12-15', '2026-12-16', '2026-12-17']);
  const [d15, d16, d17] = cal;
  assert.equal(d15.chats, 1);
  assert.equal(d15.new_topics, 1);
  assert.equal(d16.chats, 2);
  assert.equal(d16.new_topics, 1, 'B is new, A continues');
  assert.equal(d16.tickets, 1);
  assert.equal(d17.chats, 0);
  const [nda, interest, iseng, ib] = [await tagId('NDA'), await tagId('Interest'), await tagId('iseng'), await tagId('pindah ib')];
  assert.equal(d15.tags[interest], 1, 'Interest counts on the day it was marked');
  assert.equal(d16.tags[interest], undefined, '…and not again the next day');
  assert.equal(d16.tags[nda], 2);
  assert.equal(d16.tags[iseng], 1, 'plain tags count on every day the customer chats');
  assert.equal(d16.tags[ib], 1);
  assert.equal(d15.tags[ib], undefined);
  await pg.query(`insert into contact_tags (contact_id, tag_id) values ($1, $2)`, [b.contact, await tagId('iseng')]);
  assert.equal((await calendar('2026-12-16', '2026-12-16'))[0].tags[iseng], 1, 'a tag added today does not change an earlier day');
});

test('the day can end before or after midnight', async () => {
  await pg.exec(`delete from chat_marks; delete from messages; delete from contact_tags; delete from conversations; delete from contacts; delete from tickets`);
  const a = await chat(30, 'Late');
  await msg(a.conv, 'in', '2026-12-15 21:30');   // before 22:00: the 15th
  await msg(a.conv, 'in', '2026-12-15 22:30');   // after 22:00: the 16th
  const b = await chat(31, 'Night owl');
  await msg(b.conv, 'in', '2026-12-16 01:30');
  await pg.query(`insert into tickets (title, created_at) values ('t', ('2026-12-15 23:00'::timestamp at time zone 'Asia/Jakarta'))`);
  const numbers = async () => (await calendar('2026-12-15', '2026-12-16')).map((d: any) => [d.chats, d.messages_in, d.tickets])
  const setEnd = (v: string) => pg.query(`update settings set value = to_jsonb($1::text) where key = 'crm.day_end'`, [v]);

  assert.deepEqual(await numbers(), [[1, 2, 1], [1, 1, 0]], 'midnight by default');

  await setEnd('22:00');
  assert.deepEqual(await numbers(), [[1, 1, 0], [2, 2, 1]], 'after 22:00 counts for the next day');
  const d16 = await day('2026-12-16');
  assert.equal(d16.tickets, 1);
  assert.equal(d16.chats.find((c: any) => c.contact.name === 'Late').messages_in, 1);
  assert.equal(d16.chats.find((c: any) => c.contact.name === 'Late').new_topic, false, 'the 21:30 message started the topic the day before');

  await setEnd('02:00');
  assert.deepEqual(await numbers(), [[2, 3, 1], [0, 0, 0]], 'before 02:00 still counts for the day before');

  await setEnd('00:00');
});

test('a plain tag set to count by message counts on the day of its message', async () => {
  await pg.exec(`delete from chat_marks; delete from messages; delete from contact_tags; delete from conversations; delete from contacts; delete from tickets`);
  const leads = (await one(`insert into tags (name, color, on_messages) values ('New Leads', 'blue', true) returning id`)).id as string;
  const iseng = await tagId('iseng');
  // Marked on a message late on the 15th; the customer writes again on the 16th.
  const a = await chat(40, 'Marked');
  const a1 = await msg(a.conv, 'in', '2026-12-15 21:50');
  await mark(a.conv, a1, 'tag', leads);
  await msg(a.conv, 'in', '2026-12-16 10:00');
  // Given from the profile at 00:30 on the 16th, after a 21:50 message on the 15th.
  const b = await chat(41, 'Profile');
  await msg(b.conv, 'in', '2026-12-15 21:50');
  await pg.query(`insert into contact_tags (contact_id, tag_id, created_at) values ($1, $2, ('2026-12-16 00:30'::timestamp at time zone 'Asia/Jakarta'))`, [b.contact, leads]);
  await msg(b.conv, 'in', '2026-12-16 09:00');
  // A plain tag without it still counts every day the customer chats.
  await pg.query(`insert into contact_tags (contact_id, tag_id, created_at) values ($1, $2, ('2026-12-15 22:00'::timestamp at time zone 'Asia/Jakarta'))`, [a.contact, iseng]);

  const [d15, d16] = await calendar('2026-12-15', '2026-12-16');
  assert.equal(d15.tags[leads], 2, 'both count on the day their message came in');
  assert.equal(d16.tags[leads], undefined, '…and not again the next day');
  assert.equal(d15.tags[iseng], 1);
  assert.equal(d16.tags[iseng], 1);
  await pg.query(`delete from tags where id = $1`, [leads]);
});

test('every CRM teammate can edit the report template, but no other setting', async () => {
  await as(pg, agent, () => rows(pg, `insert into settings (key, value) values ('report.template', '"Hi {{date}}"') on conflict (key) do update set value = excluded.value`));
  assert.equal((await one(`select value #>> '{}' as v from settings where key = 'report.template'`)).v, 'Hi {{date}}');
  await assert.rejects(as(pg, agent, () => rows(pg, `insert into settings (key, value) values ('crm.day_end', '"22:00"') on conflict (key) do update set value = excluded.value`)), /row-level security|permission/);
  await assert.rejects(as(pg, creator, () => rows(pg, `insert into settings (key, value) values ('report.template', '"x"') on conflict (key) do update set value = excluded.value`)), /row-level security|permission/);
});

test('resolving needs a topic title, and the next message continues the same chat', async () => {
  await pg.exec(`delete from chat_marks; delete from messages; delete from contact_tags; delete from conversations; delete from contacts`);
  const { conv } = await chat(50, 'Titled');
  const m = await msg(conv, 'in', '2026-12-15 10:00');
  await assert.rejects(mark(conv, m, 'close', undefined, null), /title/);
  await assert.rejects(mark(conv, m, 'close', undefined, '   '), /title/);
  const [k] = await mark(conv, m, 'close', undefined, '  Deposit question ');
  assert.equal((await one(`select title from chat_marks where id = $1`, [k.id])).title, 'Deposit question');
  assert.equal(await status(conv), 'closed');
  await msg(conv, 'in', '2026-12-16 09:00');
  assert.equal(await status(conv), 'open');
  assert.equal((await one(`select count(*)::int n from conversations where contact_id = (select contact_id from conversations where id = $1)`, [conv])).n, 1, 'still one chat');
  // Templates: the team manages them; a creator cannot.
  await as(pg, agent, () => rows(pg, `insert into topic_templates (title) values ('Bonus question')`));
  await assert.rejects(as(pg, creator, () => rows(pg, `insert into topic_templates (title) values ('x')`)), /row-level security/);
});

test('reports are for the CRM team only', async () => {
  assert.deepEqual(await day('2026-12-16', creator), {});
  await assert.rejects(as(pg, 'anon', () => rows(pg, `select day_report('2026-12-16')`)), /permission denied/);
  await assert.rejects(as(pg, 'anon', () => rows(pg, `select * from chat_days('2026-12-16', '2026-12-16')`)), /permission denied/);
  assert.equal((await as(pg, creator, () => rows(pg, `select * from chat_days('2026-12-16', '2026-12-16')`))).length, 0);
  assert.ok((await day('2026-12-16', owner)).chats.length > 0);
});
