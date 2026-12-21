// The daily report message: the team's real template, filled with one day's numbers.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderReport, reportTagIds, untaggedChats, type ReportChat } from '../apps/web/src/lib/report.ts';

const tags = [
  { id: 'nda', name: 'NDA', group: 'Stage' },
  { id: 'int', name: 'Interest', group: 'Stage' },
  { id: 'iseng', name: 'iseng' },
  { id: 'ib', name: 'pindah ib' },
  { id: 'ig', name: 'Instagram', group: 'Source' },
];
const chat = (tags: string[], extra: Partial<ReportChat> = {}): ReportChat => ({ messages_in: 2, new_topic: true, closed: false, tags, ...extra });

const TEMPLATE = `Malam Pak, Ko and team
Update cex tgl {{date}}:

* Total Chat: {{total_chats}} (Telegram)
* pindah ib : {{tag:pindah ib}}
* potensial nda : {{tag:Interest}}
* iseng : {{tag:iseng}}

* NDA: {{tag:NDA}} NDA (pindah ib {{tag:NDA+pindah ib}})`;

test("the team's template comes out exactly like their message", () => {
  const chats = [
    chat(['ib', 'nda']), chat(['ib', 'nda']), chat(['ib']), chat(['int']), chat(['int', 'iseng']), chat(['iseng']), chat(['iseng'], { new_topic: false }),
  ];
  const { text, unknown } = renderReport(TEMPLATE, { day: '2026-12-16', tickets: 0, chats }, tags);
  assert.deepEqual(unknown, []);
  assert.equal(text, `Malam Pak, Ko and team
Update cex tgl 16 Desember 2026:

* Total Chat: 7 (Telegram)
* pindah ib : 3
* potensial nda : 2
* iseng : 3

* NDA: 2 NDA (pindah ib 2)`);
});

test('the other numbers, and the day of the week in Indonesian', () => {
  const chats = [chat([], { new_topic: false, closed: true }), chat([]), chat(['nda'], { messages_in: 0 })];
  const { text } = renderReport('{{weekday}} {{total_chats}}/{{new_chats}}/{{continued_chats}} closed {{closed_chats}} in {{messages_in}} tickets {{new_tickets}}', { day: '2026-12-16', tickets: 4, chats }, tags);
  assert.equal(text, 'Rabu 2/1/1 closed 1 in 4 tickets 4', 'a chat where only we wrote is not a chat in, but its tags still count');
});

test('tags in a group can be named with their group; spacing and capitals do not matter', () => {
  const { text } = renderReport('{{ tag: source: instagram }} {{TAG:nda + Pindah IB}}', { day: '2026-01-01', tickets: 0, chats: [chat(['ig', 'nda', 'ib'])] }, tags);
  assert.equal(text, '1 1');
});

test('unknown variables are left in place and reported, so a typo is easy to spot', () => {
  const { text, unknown } = renderReport('{{total_chat}} {{tag:VIP}}', { day: '2026-01-01', tickets: 0, chats: [] }, tags);
  assert.equal(text, '{{total_chat}} {{tag:VIP}}');
  assert.deepEqual(unknown, ['total_chat', 'tag:VIP']);
});

test('every date variable uses the Indonesian format of the example', () => {
  const { text, unknown } = renderReport('{{date}}|{{date_short}}|{{weekday}}|{{day}}|{{month}}|{{month_number}}|{{year}}', { day: '2026-12-06', tickets: 0, chats: [] }, []);
  assert.equal(text, '6 Desember 2026|06/12/2026|Minggu|6|Desember|12|2026');
  assert.deepEqual(unknown, []);
});

test('untagged chats: the ones the report does not count under any of its tags', () => {
  const chats = [chat(['ib', 'nda']), chat(['ig']), chat([]), chat(['iseng']), chat([], { messages_in: 0 })];
  const counted = reportTagIds(TEMPLATE, tags);
  assert.deepEqual(counted.sort(), ['ib', 'int', 'iseng', 'nda']);
  // Only a source tag (not in the report), and no tag at all; a chat where only we wrote is left out.
  assert.equal(untaggedChats(chats, counted).length, 2);
  // A template without tags: any tag is enough.
  assert.equal(untaggedChats(chats, reportTagIds('Total: {{total_chats}}', tags)).length, 1);
});
