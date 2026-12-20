// Bot → Security: which names and messages break a rule, what the team is told, and who may manage it.
import assert from 'node:assert/strict';
import { before, test } from 'node:test';
import { findRule, nameMatches, plain, reportText, textMatches, type RuleRow } from '../apps/engine/src/reaction/guard.ts';
import { addUser, as, makePg, rows, type Pg } from './support/db.ts';

const rule = (kind: RuleRow['kind'], pattern: string, action: RuleRow['action'] = 'delete', id = pattern): RuleRow => ({ id, kind, pattern, action, enabled: true });

test('names match however they are spaced, dotted or disguised', () => {
  const p = 'NS Trade Admin';
  assert.equal(nameMatches(p, { name: 'NS Trade Admin', username: null }), true);
  assert.equal(nameMatches(p, { name: 'N.S. Trade - Admin 🔥', username: null }), true);
  assert.equal(nameMatches(p, { name: 'NS Trade Adm1n', username: null }), true, 'numbers used as letters');
  assert.equal(nameMatches(p, { name: 'NS Trаdе Admin', username: null }), true, 'Cyrillic look-alike letters');
  assert.equal(nameMatches(p, { name: 'Nś Tráde Admin', username: null }), true, 'accents');
  assert.equal(nameMatches(p, { name: 'Support', username: 'nstrade_admin_official' }), true, 'username counts too');
  assert.equal(nameMatches(p, { name: 'NS Trade fan', username: 'budi' }), false);
  assert.equal(nameMatches('', { name: 'anyone', username: null }), false);
});

test('words match as whole words; links match anywhere', () => {
  assert.equal(textMatches('airdrop', 'Free AIRDROP today!'), true);
  assert.equal(textMatches('scam', 'I love scampi'), false, 'part of a longer word does not count');
  assert.equal(textMatches('free money', 'get FREE   money now'), true);
  assert.equal(textMatches('free money', 'free, money'), true);
  assert.equal(textMatches('free money', 'money free'), false);
  assert.equal(textMatches('t.me/', 'join https://t.me/joinchat/xyz'), true);
  assert.equal(textMatches('bit.ly', 'see bit.ly/abc'), true);
  assert.equal(textMatches('judi', 'situs JUDI online'), true);
  assert.equal(textMatches('slot', 'slot88 gacor'), false, 'whole words only: add "slot88" separately');
  assert.equal(plain('Ｆｒｅｅ'), 'free', 'full-width letters');
});

test('when several rules match, the strongest action wins', () => {
  const rules = [rule('word', 'promo'), rule('name', 'admin', 'ban'), rule('word', 'join', 'kick')];
  assert.equal(findRule(rules, { name: 'Budi', username: null, text: 'promo, join now' })?.action, 'kick');
  assert.equal(findRule(rules, { name: 'Real Admin', username: null, text: 'promo' })?.action, 'ban');
  assert.equal(findRule(rules, { name: 'Budi', username: null, text: 'hello' }), null);
  assert.equal(findRule(rules, { name: 'Budi', username: null, text: null }), null, 'a join is only checked against names');
  assert.equal(findRule([{ ...rule('word', 'promo'), enabled: false }], { name: '', username: null, text: 'promo' }), null, 'switched-off rules are skipped');
});

test('the report says who, where, which rule and what was done', () => {
  const text = reportText({
    chat: 'NS Trade VIP',
    who: { name: 'NS Trade Admin', username: 'fake_admin', id: '123', text: null },
    rule: rule('name', 'NS Trade Admin', 'ban'),
    done: ['deleted', 'banned'],
    failed: [],
    joined: true,
  });
  assert.equal(text, [
    '🛡 Security · NS Trade VIP',
    'Message deleted · Banned',
    'User: NS Trade Admin · @fake_admin · ID 123',
    'Rule: name contains "NS Trade Admin"',
    'When: joining the group',
  ].join('\n'));
  const failed = reportText({ chat: 'G', who: { name: 'B', username: null, id: '1', text: 'buy now' }, rule: rule('word', 'buy now'), done: [], failed: ['delete: no rights'], joined: false });
  assert.match(failed, /Nothing could be done/);
  assert.match(failed, /Message: buy now/);
  assert.match(failed, /Could not: delete: no rights/);
});

// ── Database rules ──────────────────────────────────────────

let pg: Pg;
let owner: string, agent: string;

before(async () => {
  pg = await makePg();
  owner = await addUser(pg, 'owner@test.local');
  agent = await addUser(pg, 'agent@test.local', 'agent');
});

test('only owners and admins see and manage Security', async () => {
  await as(pg, owner, () => rows(pg, `insert into security_chats (chat) values ('@vip')`));
  await as(pg, owner, () => rows(pg, `insert into security_rules (kind, pattern, action) values ('name', 'NS Trade Admin', 'ban')`));
  assert.equal((await as(pg, agent, () => rows(pg, `select * from security_chats`))).length, 0);
  assert.equal((await as(pg, agent, () => rows(pg, `select * from security_rules`))).length, 0);
  await assert.rejects(as(pg, agent, () => rows(pg, `insert into security_rules (kind, pattern) values ('word', 'x')`)));
  await assert.rejects(as(pg, owner, () => rows(pg, `insert into security_events (status) values ('ok')`)), 'only the Reactor writes activity');
});

test('the same rule cannot be added twice, and empty rules are refused', async () => {
  await assert.rejects(as(pg, owner, () => rows(pg, `insert into security_rules (kind, pattern) values ('name', ' ns trade admin ')`)));
  await as(pg, owner, () => rows(pg, `insert into security_rules (kind, pattern) values ('word', 'NS Trade Admin')`));
  await assert.rejects(as(pg, owner, () => rows(pg, `insert into security_rules (kind, pattern) values ('word', '  ')`)));
  await assert.rejects(as(pg, owner, () => rows(pg, `insert into security_rules (kind, pattern, action) values ('word', 'y', 'nuke')`)));
});
