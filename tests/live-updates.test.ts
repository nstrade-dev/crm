// The dashboard's live updates: a change from the database is slotted into what is on screen instead of reloading it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyChange, REFETCH, SKIP, type DbChange, type Live } from '../apps/web/src/lib/live.ts';

const INBOX = 'conversations+bots+contacts+contact_tags+tags';
const change = (table: string, eventType: DbChange['eventType'], row: Record<string, unknown>): DbChange =>
  ({ table, eventType, new: eventType === 'DELETE' ? {} : row, old: eventType === 'DELETE' ? { id: row.id } : {} });
const data = (o: unknown) => (o as { data: any }).data;

const newestFirst = (a: any, b: any) => Date.parse(b.last_message_at) - Date.parse(a.last_message_at);
const openTab: Live<any> = { belongs: (c) => c.status !== 'closed', order: newestFirst };
const chatA = { id: 'a', status: 'open', unread: 0, last_message_at: '2026-12-17T10:00:00+00:00', contact: { id: 'ca', name: 'Ann', tags: [{ id: 't1', name: 'vip' }] } };
const chatB = { id: 'b', status: 'open', unread: 0, last_message_at: '2026-12-17T09:00:00+00:00', contact: { id: 'cb', name: 'Bo', tags: [] } };

test('a new message moves its chat to the top without reloading the inbox', () => {
  const out = applyChange([INBOX, 'list', 'open'], [chatA, chatB], openTab,
    change('conversations', 'UPDATE', { id: 'b', status: 'open', unread: 1, last_message_at: '2026-12-17T11:00:00+00:00', last_message_preview: 'hi' }));
  const list = data(out);
  assert.deepEqual(list.map((c: any) => c.id), ['b', 'a']);
  assert.equal(list[0].unread, 1);
  assert.equal(list[0].contact.name, 'Bo', 'joined details are kept');
});

test('closing a chat takes it off the Open tab', () => {
  const out = applyChange([INBOX, 'list', 'open'], [chatA, chatB], openTab, change('conversations', 'UPDATE', { id: 'a', status: 'closed' }));
  assert.deepEqual(data(out).map((c: any) => c.id), ['b']);
});

test('a chat that is not in the list but now belongs is fetched (it needs its contact details)', () => {
  assert.equal(applyChange([INBOX, 'list', 'open'], [chatA], openTab, change('conversations', 'UPDATE', { id: 'z', status: 'open' })), REFETCH);
  assert.equal(applyChange([INBOX, 'list', 'open'], [chatA], openTab, change('conversations', 'INSERT', { id: 'z', status: 'open' })), REFETCH);
});

test("changes that don't concern a list leave it alone", () => {
  assert.equal(applyChange([INBOX, 'list', 'open'], [chatA], openTab, change('conversations', 'UPDATE', { id: 'z', status: 'closed' })), SKIP);
  assert.equal(applyChange([INBOX, 'list', 'open'], [chatA], openTab, change('kb_docs', 'UPDATE', { id: 'k' })), SKIP);
});

test("a customer's details update inside the chat list", () => {
  const out = applyChange([INBOX, 'list', 'open'], [chatA, chatB], openTab, change('contacts', 'UPDATE', { id: 'ca', name: 'Ann Lee' }));
  assert.equal(data(out)[0].contact.name, 'Ann Lee');
  assert.equal(data(out)[0].contact.tags[0].name, 'vip');
  const tag = applyChange([INBOX, 'list', 'open'], [chatA, chatB], openTab, change('tags', 'UPDATE', { id: 't1', name: 'VIP' }));
  assert.equal(data(tag)[0].contact.tags[0].name, 'VIP', 'even when nested deeper');
  assert.equal(applyChange([INBOX, 'list', 'open'], [chatA], openTab, change('contacts', 'UPDATE', { id: 'nobody' })), SKIP);
  assert.equal(applyChange([INBOX, 'list', 'open'], [chatA], openTab, change('contact_tags', 'INSERT', { contact_id: 'ca', tag_id: 't2' })), REFETCH);
});

test('new messages are appended to the open chat, in order; other chats are ignored', () => {
  const live: Live<any> = { belongs: (m) => m.conversation_id === 'a', complete: true, order: (x, y) => Date.parse(x.created_at) - Date.parse(y.created_at) };
  const thread = [{ id: 'm1', conversation_id: 'a', text: 'hi', status: 'received', created_at: '2026-12-17T10:00:00+00:00' }];
  const added = data(applyChange(['messages', 'a', 50], thread, live,
    change('messages', 'INSERT', { id: 'm2', conversation_id: 'a', text: 'hello', status: 'pending', created_at: '2026-12-17 10:00:05.123+00' })));
  assert.deepEqual(added.map((m: any) => m.id), ['m1', 'm2']);
  assert.equal(added[1].created_at, '2026-12-17T10:00:05.123+00:00', 'times are spelled the way the app expects');
  const sent = data(applyChange(['messages', 'a', 50], added, live, change('messages', 'UPDATE', { id: 'm2', conversation_id: 'a', status: 'sent' })));
  assert.equal(sent[1].status, 'sent');
  assert.equal(sent[1].text, 'hello');
  assert.equal(applyChange(['messages', 'a', 50], thread, live, change('messages', 'INSERT', { id: 'x', conversation_id: 'b' })), SKIP);
});

test('the unread badge follows along without a reload', () => {
  const live: Live<any> = { belongs: (c) => c.unread > 0 && c.status !== 'closed', complete: true };
  const badge = [{ id: 'a', unread: 2, status: 'open' }];
  assert.equal(data(applyChange(['conversations', 'unread'], badge, live, change('conversations', 'UPDATE', { id: 'b', unread: 1, status: 'open' }))).length, 2);
  assert.equal(data(applyChange(['conversations', 'unread'], badge, live, change('conversations', 'UPDATE', { id: 'a', unread: 0, status: 'open' }))).length, 0);
});

test('tracking stats ignore chat updates but count new chats', () => {
  const stats = { clicks: 3, chats: 1 };
  assert.equal(applyChange(['link_clicks+conversations', 'stats', 30], stats, {}, change('conversations', 'UPDATE', { id: 'a', unread: 1 })), SKIP);
  assert.equal(applyChange(['link_clicks+conversations', 'stats', 30], stats, {}, change('conversations', 'INSERT', { id: 'n' })), REFETCH);
});

test('queries that have not opted in reload as before', () => {
  assert.equal(applyChange(['tickets+contacts', 'list', 'open'], [{ id: 't' }], undefined, change('tickets', 'UPDATE', { id: 't', status: 'resolved' })), REFETCH);
});

test('a single open chat is patched; removals and odd payloads fall back to a reload', () => {
  assert.equal(data(applyChange([INBOX, 'one', 'a'], chatA, {}, change('conversations', 'UPDATE', { id: 'a', unread: 5 }))).unread, 5);
  assert.equal(applyChange([INBOX, 'one', 'a'], chatA, {}, change('conversations', 'UPDATE', { id: 'b' })), SKIP);
  assert.equal(applyChange([INBOX, 'one', 'a'], chatA, {}, change('conversations', 'DELETE', { id: 'a' })), REFETCH);
  assert.equal(applyChange([INBOX, 'list', 'open'], [chatA], openTab, change('conversations', 'UPDATE', {})), REFETCH, 'no id: reload to be safe');
  assert.deepEqual(data(applyChange([INBOX, 'list', 'open'], [chatA, chatB], openTab, change('conversations', 'DELETE', { id: 'a' }))).map((c: any) => c.id), ['b']);
});
