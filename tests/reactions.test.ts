// Bot → Reaction: which posts count, who reacts with what and when, and who may see the accounts.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { cleanName, friendly, matches, parseChat, parseProxy, planReactions, type AccountRow, type Post, type TargetRow } from '../apps/engine/src/reaction/plan.ts';
import { addUser, as, makePg, rows, type Pg } from './support/db.ts';

const account = (id: string, patch: Partial<AccountRow> = {}): AccountRow => ({
  id, label: id, phone: '', telegram_id: null, username: null, name: '', reactions: ['👍'], enabled: true,
  status: 'online', status_detail: null, proxy: '', position: 0, ...patch,
});
const target = (patch: Partial<TargetRow> = {}): TargetRow => ({
  id: 't1', chat: '@news', chat_id: '-1001234567890', title: 'News', from_users: [], accounts: [], delay_min: 5, delay_max: 90,
  chance: 100, enabled: true, status: 'ready', status_detail: null, ...patch,
});
const post = (patch: Partial<Post> = {}): Post => ({ chatId: '-1001234567890', messageId: 7, senderId: null, senderUsername: null, isPrivate: false, ...patch });
/** A dice that always rolls the same number, so the plan is predictable. */
const fixed = (n: number) => () => n;

test('the chat box accepts @names, links, invite links and ids', () => {
  assert.deepEqual(parseChat('@NSTrade_Signal'), { kind: 'username', username: 'nstrade_signal' });
  assert.deepEqual(parseChat('https://t.me/nstrade_signal'), { kind: 'username', username: 'nstrade_signal' });
  assert.deepEqual(parseChat('t.me/nstrade_signal/120'), { kind: 'username', username: 'nstrade_signal' });
  assert.deepEqual(parseChat('https://t.me/+AbCdEf123456'), { kind: 'invite', hash: 'AbCdEf123456' });
  assert.deepEqual(parseChat('https://t.me/joinchat/AbCdEf123456'), { kind: 'invite', hash: 'AbCdEf123456' });
  assert.deepEqual(parseChat('-1001234567890'), { kind: 'id', id: '-1001234567890' });
  assert.deepEqual(parseChat('https://t.me/c/1234567890/55'), { kind: 'id', id: '-1001234567890' });
  assert.equal(parseChat('my channel name'), null);
  assert.equal(parseChat(''), null);
  assert.equal(cleanName(' @Ade_Trader '), 'ade_trader');
});

test('a post counts when it is in the target chat', () => {
  assert.equal(matches(target(), post()), true);
  assert.equal(matches(target(), post({ chatId: '-1009999' })), false);
  assert.equal(matches(target({ enabled: false }), post()), false);
  assert.equal(matches(target({ chat_id: null }), post()), false, 'a chat that was not found yet matches nothing');
  assert.equal(matches(target(), post({ isPrivate: true })), false, 'private chats never count');
});

test('"only posts from" narrows it to certain people, by id or by username', () => {
  const t = target({ from_users: ['@Ade_Trader', '555'] });
  assert.equal(matches(t, post({ senderId: '1', senderUsername: 'ade_trader' })), true);
  assert.equal(matches(t, post({ senderId: '555' })), true);
  assert.equal(matches(t, post({ senderId: '2', senderUsername: 'someone' })), false);
  assert.equal(matches(t, post()), false, 'a channel post has no author, so a people filter skips it');
  // No chat: those people anywhere the accounts can see them.
  const anywhere = target({ chat: '', chat_id: null, from_users: ['555'] });
  assert.equal(matches(anywhere, post({ chatId: '-100777', senderId: '555' })), true);
  assert.equal(matches(anywhere, post({ chatId: '-100777', senderId: '1' })), false);
});

test('each account picks one of its own reactions at random, after a delay in the range', () => {
  const accounts = [account('a', { reactions: ['👍', '🔥', '🎉'] }), account('b', { reactions: ['❤'] })];
  const low = planReactions(post(), [target()], accounts, null, fixed(0));
  assert.deepEqual(low.map((p) => [p.accountId, p.emoji, p.delayMs]), [['a', '👍', 5000], ['b', '❤', 5000]]);
  const high = planReactions(post(), [target()], accounts, null, fixed(0.99));
  assert.deepEqual(high.map((p) => p.emoji), ['🎉', '❤']);
  assert.ok(high.every((p) => p.delayMs > 89_000 && p.delayMs <= 90_000));
});

test('only chosen, switched-on, online accounts react', () => {
  const accounts = [account('a'), account('b'), account('c', { enabled: false }), account('d', { status: 'error' }), account('e', { reactions: [] })];
  assert.deepEqual(planReactions(post(), [target()], accounts, null, fixed(0)).map((p) => p.accountId), ['a', 'b']);
  assert.deepEqual(planReactions(post(), [target({ accounts: ['b', 'c'] })], accounts, null, fixed(0)).map((p) => p.accountId), ['b']);
});

test('"chance" lets only part of the accounts react, and nobody reacts twice to one post', () => {
  const accounts = [account('a'), account('b')];
  assert.equal(planReactions(post(), [target({ chance: 50 })], accounts, null, fixed(0.6)).length, 0);
  assert.equal(planReactions(post(), [target({ chance: 50 })], accounts, null, fixed(0.4)).length, 2);
  const twice = planReactions(post(), [target(), target({ id: 't2' })], accounts, null, fixed(0));
  assert.deepEqual(twice.map((p) => p.accountId), ['a', 'b']);
});

test('reactions the chat does not accept are left out', () => {
  const accounts = [account('a', { reactions: ['👍', '🔥'] }), account('b', { reactions: ['🤡'] })];
  const plan = planReactions(post(), [target()], accounts, new Set(['🔥', '❤']), fixed(0));
  assert.deepEqual(plan.map((p) => [p.accountId, p.emoji]), [['a', '🔥'], ['b', null]]);
});

test('proxies can be written with or without the scheme', () => {
  assert.equal(parseProxy(''), null);
  assert.deepEqual(parseProxy('socks5://u:p%40ss@1.2.3.4:1080'), { host: '1.2.3.4', port: 1080, version: 5, username: 'u', password: 'p@ss' });
  assert.deepEqual(parseProxy('1.2.3.4:1080'), { host: '1.2.3.4', port: 1080, version: 5, username: undefined, password: undefined });
  assert.throws(() => parseProxy('http://1.2.3.4'), /socks5:\/\//);
});

test('Telegram errors are explained in plain words', () => {
  assert.match(friendly({ errorMessage: 'PHONE_CODE_INVALID', message: '400: PHONE_CODE_INVALID' }), /code is not right/);
  assert.match(friendly(new Error('CHANNEL_PRIVATE')), /not in that chat/);
  assert.equal(friendly(new Error('REACTION_INVALID: This channel only allows 👍 ❤.')), 'This channel only allows 👍 ❤.');
  assert.match(friendly({ errorMessage: 'REACTION_INVALID', message: '400: REACTION_INVALID' }), /does not allow that reaction/);
  assert.match(friendly(new Error('something new')), /something new/);
});

// ── Database rules ──────────────────────────────────────────

let pg: Pg;
let owner: string, agent: string;

before(async () => {
  pg = await makePg();
  owner = await addUser(pg, 'owner@test.local');
  agent = await addUser(pg, 'agent@test.local', 'agent');
});

test('only owners and admins see and manage the reaction accounts', async () => {
  const [a] = await as(pg, owner, () => rows(pg, `insert into reaction_accounts (label, phone) values ('One', '+62811') returning id, reactions, status`));
  assert.deepEqual(a.reactions, ['👍', '\u2764', '🔥'], 'new accounts start with a few reactions so they work right away');
  assert.equal(a.status, 'login');
  await as(pg, owner, () => rows(pg, `insert into reaction_targets (chat) values ('@news')`));
  assert.equal((await as(pg, agent, () => rows(pg, `select * from reaction_accounts`))).length, 0);
  assert.equal((await as(pg, agent, () => rows(pg, `select * from reaction_targets`))).length, 0);
  await assert.rejects(as(pg, agent, () => rows(pg, `insert into reaction_accounts (label) values ('x')`)));
  await assert.rejects(as(pg, owner, () => rows(pg, `insert into reaction_events (kind, status) values ('reaction', 'ok')`)), 'only the Reactor writes activity');
});

test('a target needs a chat or at least one person, and a sensible delay', async () => {
  await assert.rejects(as(pg, owner, () => rows(pg, `insert into reaction_targets (chat) values ('')`)));
  await as(pg, owner, () => rows(pg, `insert into reaction_targets (chat, from_users) values ('', '{555}')`));
  await assert.rejects(as(pg, owner, () => rows(pg, `insert into reaction_targets (chat, delay_min, delay_max) values ('@x', 60, 10)`)));
  await assert.rejects(as(pg, owner, () => rows(pg, `insert into reaction_targets (chat, chance) values ('@x', 0)`)));
});

test('the summary counts today\'s reactions per account', async () => {
  const [a] = await rows(pg, `select id from reaction_accounts limit 1`);
  await rows(pg, `insert into reaction_events (kind, status, account_id) values ('reaction', 'ok', $1), ('reaction', 'ok', $1), ('reaction', 'failed', $1), ('join', 'ok', $1)`, [a.id]);
  await rows(pg, `insert into reaction_events (kind, status, account_id, created_at) values ('reaction', 'ok', $1, now() - interval '2 days')`, [a.id]);
  const [{ s }] = await as(pg, owner, () => rows(pg, `select reaction_summary(now() - interval '1 day') as s`));
  assert.deepEqual(s, { ok: 2, failed: 1, accounts: { [a.id]: { ok: 2, failed: 1 } } });
  const [{ s: none }] = await as(pg, agent, () => rows(pg, `select reaction_summary(now() - interval '1 day') as s`));
  assert.deepEqual(none, { ok: 0, failed: 0, accounts: {} }, 'an agent sees no numbers');
});
