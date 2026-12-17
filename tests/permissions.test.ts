// Who may see and change what. These rules live in the database, so the dashboard cannot get around them.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { addUser, as, makePg, rows, type Pg } from './support/db.ts';

let pg: Pg;
let owner: string, admin: string, agent: string, creator: string, waiting: string;

before(async () => {
  pg = await makePg();
  owner = await addUser(pg, 'owner@test.local');
  admin = await addUser(pg, 'admin@test.local', 'admin');
  agent = await addUser(pg, 'agent@test.local', 'agent');
  creator = await addUser(pg, 'creator@test.local', 'creator');
  waiting = await addUser(pg, 'new@test.local');
  await pg.query(`insert into secrets (key, value) values ('bot:x', 'secret-token')`);
  const [bot] = await rows(pg, `insert into bots (name) values ('B') returning id`);
  const [contact] = await rows(pg, `insert into contacts (telegram_id, name) values (1, 'C') returning id`);
  await pg.query(`insert into conversations (bot_id, contact_id, chat_id) values ($1, $2, 1)`, [bot.id, contact.id]);
});

const count = async (who: string, table: string) => (await as(pg, who, () => rows(pg, `select count(*)::int n from ${table}`)))[0].n;

test('the first account is the owner; later sign-ups wait for approval', async () => {
  const [o] = await rows(pg, `select role, active from profiles where id = $1`, [owner]);
  assert.deepEqual(o, { role: 'owner', active: true });
  const [w] = await rows(pg, `select role, active from profiles where id = $1`, [waiting]);
  assert.deepEqual(w, { role: 'agent', active: false });
});

test('an account waiting for approval sees no customer data', async () => {
  assert.equal(await count(waiting, 'conversations'), 0);
  assert.equal(await count(waiting, 'contacts'), 0);
});

test('nobody can read secrets from the dashboard, not even the owner', async () => {
  for (const who of [owner, admin, agent]) assert.equal(await count(who, 'secrets'), 0);
  const keys = await as(pg, owner, () => rows(pg, `select secret_keys() as k`));
  assert.deepEqual(keys.map((r) => r.k), ['bot:x'], 'admins only learn which secrets exist');
  assert.deepEqual(await as(pg, agent, () => rows(pg, `select secret_keys() as k`)), []);
});

test('only admins can save secrets', async () => {
  await assert.rejects(as(pg, agent, () => rows(pg, `select set_secret('bot:x', 'stolen')`)), /Admins only/);
  await as(pg, admin, () => rows(pg, `select set_secret('meta.capi_token', 'abc')`));
  assert.equal((await rows(pg, `select value from secrets where key = 'meta.capi_token'`))[0].value, 'abc');
});

test('people cannot promote or approve themselves', async () => {
  await assert.rejects(as(pg, agent, () => rows(pg, `update profiles set role = 'owner' where id = $1`, [agent])), /Only admins/);
  await assert.rejects(as(pg, waiting, () => rows(pg, `update profiles set active = true where id = $1`, [waiting])), /Only admins/);
  await as(pg, agent, () => rows(pg, `update profiles set name = 'Agent A' where id = $1`, [agent]));
  assert.equal((await rows(pg, `select name from profiles where id = $1`, [agent]))[0].name, 'Agent A', 'but can change their own name');
});

test('signing up cannot fake an invite', async () => {
  const [u] = await rows(pg, `insert into auth.users (email, raw_user_meta_data, raw_app_meta_data) values ('sneaky@test.local', '{"role":"admin","invited":true}', '{}') returning id`);
  assert.deepEqual((await rows(pg, `select role, active from profiles where id = $1`, [u.id]))[0], { role: 'agent', active: false });
});

test('there is always an owner', async () => {
  await assert.rejects(as(pg, owner, () => rows(pg, `update profiles set role = 'admin' where id = $1`, [owner])), /always be one owner/);
});

test('agents work the CRM; content creators do not see it', async () => {
  assert.equal(await count(agent, 'conversations'), 1);
  assert.equal(await count(creator, 'conversations'), 0);
  assert.equal(await count(creator, 'contacts'), 0);
  assert.equal(await count(creator, 'link_clicks'), 0);
});

test('only admins change bots and settings', async () => {
  await assert.rejects(as(pg, agent, () => rows(pg, `insert into bots (name) values ('X')`)), /row-level security/);
  await as(pg, agent, () => rows(pg, `update settings set value = '"hacked"' where key = 'tracking.business_username'`));
  assert.notEqual((await rows(pg, `select value from settings where key = 'tracking.business_username'`))[0].value, 'hacked');
  await as(pg, admin, () => rows(pg, `update settings set value = '"shop"' where key = 'tracking.business_username'`));
  assert.equal((await rows(pg, `select value from settings where key = 'tracking.business_username'`))[0].value, 'shop');
});

test('visitors who are not signed in get nothing', async () => {
  for (const table of ['conversations', 'contacts', 'messages', 'profiles', 'settings', 'bots']) {
    await assert.rejects(as(pg, 'anon', () => rows(pg, `select * from ${table}`)), /permission denied/, table);
  }
});
