// Contact phases (owner-managed, can be cleared) and birthdays.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { before, test } from 'node:test';
import { addUser, as, makePg, rows, type Pg } from './support/db.ts';

let pg: Pg;
let owner: string, admin: string, agent: string, creator: string;
const one = async (sql: string, params: unknown[] = []) => (await rows(pg, sql, params))[0];
const phase = async (name: string) => (await one(`select id from phases where name = $1`, [name]))?.id as string;
let n = 0;
const contact = async () => one(`insert into contacts (telegram_id, name) values ($1, 'Test') returning *`, [++n]);
const move = (who: string, id: string, to: string) => as(pg, who, () => rows(pg, `update contacts set phase_id = $2 where id = $1 returning *`, [id, to]));

before(async () => {
  pg = await makePg();
  owner = await addUser(pg, 'owner@test.local');
  admin = await addUser(pg, 'admin@test.local', 'admin');
  agent = await addUser(pg, 'agent@test.local', 'agent');
  creator = await addUser(pg, 'creator@test.local', 'creator');
});

test('five phases to start with, and a new customer has none until someone sets it', async () => {
  assert.deepEqual((await rows(pg, `select name from phases order by position`)).map((r) => r.name), ['Leads', 'Warm', 'Interest', 'NDA', 'Buy product']);
  const c = await contact();
  assert.equal(c.phase_id, null);
  assert.equal(c.phase_at, null);
});

test('an agent moves a customer; who and when is noted', async () => {
  const c = await contact();
  const [first] = await move(agent, c.id, await phase('Leads'));
  assert.equal(first.phase_by, agent);
  assert.ok(first.phase_at);
  const [moved] = await move(admin, c.id, await phase('NDA'));
  assert.equal(moved.phase_id, await phase('NDA'));
  assert.equal(moved.phase_by, admin);
});

test('other changes to a customer do not set the phase', async () => {
  const c = await contact();
  const [after] = await as(pg, agent, () => rows(pg, `update contacts set name = 'New', last_seen_at = now() where id = $1 returning *`, [c.id]));
  assert.equal(after.phase_at, null);
});

test('any teammate can clear a phase, back to not set, and set it again', async () => {
  const c = await contact();
  await move(agent, c.id, await phase('NDA'));
  const [cleared] = await as(pg, agent, () => rows(pg, `update contacts set phase_id = null where id = $1 returning *`, [c.id]));
  assert.deepEqual([cleared.phase_id, cleared.phase_at, cleared.phase_by], [null, null, null]);
  const [again] = await move(admin, c.id, await phase('Leads'));
  assert.equal(again.phase_by, admin);
});

test('only the owner adds, renames, reorders and removes phases', async () => {
  for (const who of [admin, agent, creator]) {
    await assert.rejects(as(pg, who, () => rows(pg, `insert into phases (name) values ('X')`)), /row-level security/);
    assert.equal((await as(pg, who, () => rows(pg, `update phases set name = 'X' returning id`))).length, 0);
    const [from, to] = [await phase('Warm'), await phase('Leads')];
    await assert.rejects(as(pg, who, () => rows(pg, `select delete_phase($1, $2)`, [from, to])), /Only the owner/);
  }
  for (const who of [owner, admin, agent]) await assert.rejects(as(pg, who, () => rows(pg, `delete from phases`)), /permission denied/);
  await as(pg, owner, () => rows(pg, `insert into phases (name, position) values ('VIP', 9)`));
  await as(pg, owner, () => rows(pg, `update phases set name = 'VIP member' where name = 'VIP'`));
  assert.ok(await phase('VIP member'));
  await assert.rejects(as(pg, owner, () => rows(pg, `insert into phases (name) values ('leads')`)), /phases_name/);
  await assert.rejects(as(pg, owner, () => rows(pg, `insert into phases (name) values ('  ')`)), /check constraint/);
});

test('removing a phase moves its customers and keeps who checked them', async () => {
  const [warm, interest] = [await phase('Warm'), await phase('Interest')];
  const a = await contact();
  await move(agent, a.id, warm);
  const b = await contact();
  await pg.query(`update contacts set phase_id = $2 where id = $1`, [b.id, warm]); // not by a teammate: no name noted
  for (const to of [null, warm, '00000000-0000-0000-0000-000000000001']) {
    await assert.rejects(as(pg, owner, () => rows(pg, `select delete_phase($1, $2)`, [warm, to])), /Choose another phase/);
  }
  await as(pg, owner, () => rows(pg, `select delete_phase($1, $2)`, [warm, interest]));
  assert.equal(await phase('Warm'), undefined);
  const after = async (id: string) => one(`select phase_id, phase_by, phase_at from contacts where id = $1`, [id]);
  assert.deepEqual([(await after(a.id)).phase_id, (await after(a.id)).phase_by], [interest, agent]);
  assert.deepEqual([(await after(b.id)).phase_id, (await after(b.id)).phase_by], [interest, null]);
});

test('counts per phase, for the CRM team only', async () => {
  const total = (await one(`select count(*)::int as n from contacts`)).n;
  const counts = await as(pg, agent, () => rows(pg, `select * from phase_counts()`));
  assert.equal(counts.reduce((s, r) => s + r.contacts, 0), total);
  const ndaId = await phase('NDA');
  const nda = counts.find((r) => r.phase_id === ndaId);
  assert.deepEqual([nda.contacts, nda.unchecked], [1, 0]);
  const none = counts.find((r) => r.phase_id === null);
  assert.ok(none.contacts > 0 && none.unchecked === none.contacts);
  assert.equal(counts.reduce((s, r) => s + r.unchecked, 0), none.unchecked);
  assert.deepEqual(await as(pg, creator, () => rows(pg, `select * from phase_counts()`)), []);
  assert.deepEqual(await as(pg, creator, () => rows(pg, `select * from phases`)), []);
});

test('an agent saves a birthday; impossible years are refused', async () => {
  const c = await contact();
  const [saved] = await as(pg, agent, () => rows(pg, `update contacts set birthday = '1994-03-12' where id = $1 returning birthday::text`, [c.id]));
  assert.equal(saved.birthday, '1994-03-12');
  await assert.rejects(as(pg, agent, () => rows(pg, `update contacts set birthday = '0194-03-12' where id = $1`, [c.id])), /check constraint/);
});

test('existing customers get their phase from the tags they already had', async () => {
  const old = await makePg('0011');
  const run = async (sql: string, p: unknown[] = []) => (await rows(old, sql, p))[0];
  const bot = await run(`insert into bots (name) values ('B') returning id`);
  const make = async (id: number, tags: string[], marks: string[] = []) => {
    const c = await run(`insert into contacts (telegram_id, name) values ($1, 'Old') returning id`, [id]);
    for (const t of tags) await old.query(`insert into contact_tags (contact_id, tag_id) select $1, id from tags where name = $2`, [c.id, t]);
    if (marks.length) {
      const v = await run(`insert into conversations (bot_id, contact_id, chat_id) values ($1, $2, $3) returning id`, [bot.id, c.id, id]);
      const m = await run(`insert into messages (conversation_id, direction, sender_type, text) values ($1, 'in', 'contact', 'hi') returning id`, [v.id]);
      for (const t of marks) await old.query(`insert into chat_marks (conversation_id, message_id, kind, tag_id) select $1, $2, 'tag', id from tags where name = $3`, [v.id, m.id, t]);
    }
    return c.id;
  };
  await old.exec(`insert into tags (name) values ('New Leads'), ('iseng')`);
  // NDA, then Interest again later: "Stage" keeps one tag, but the customer did reach NDA.
  const ids = [await make(1, ['New Leads', 'Interest']), await make(2, ['iseng']), await make(3, [], ['NDA', 'Interest']), await make(4, ['New Leads'])];
  await old.exec(readFileSync(new URL('../supabase/migrations/0012_contact_phases.sql', import.meta.url), 'utf8'));
  const got = await Promise.all(ids.map((id) => run(`select p.name, c.phase_at is not null as checked from contacts c join phases p on p.id = c.phase_id where c.id = $1`, [id])));
  assert.deepEqual(got.map((g) => [g.name, g.checked]), [['Interest', true], ['Leads', false], ['NDA', true], ['Leads', true]]);

  // 0013: the ones only the database had put in Leads become "not set"; the rest keep their phase and date.
  const before = await rows(old, `select id, phase_at::text from contacts where phase_at is not null order by id`);
  await old.exec(readFileSync(new URL('../supabase/migrations/0013_phase_not_set.sql', import.meta.url), 'utf8'));
  const now = await Promise.all(ids.map((id) => run(`select p.name from contacts c left join phases p on p.id = c.phase_id where c.id = $1`, [id])));
  assert.deepEqual(now.map((g) => g.name), ['Interest', null, 'NDA', 'Leads']);
  assert.deepEqual(await rows(old, `select id, phase_at::text from contacts where phase_id is not null order by id`), before);
});
