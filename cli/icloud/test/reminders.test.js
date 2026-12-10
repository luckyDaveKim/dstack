// 미리 알림: CloudKit changes/zone 이어 받기, 레코드 해석, 거르기. 가짜 http 객체로 돌려 포트를 열지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SessionExpired } from '../src/auth.js';
import { reminderLine } from '../src/commands.js';
import { Reminders, docText, nestReminders, parseDue, parseRecords, priorityName, selectReminders } from '../src/reminders.js';
import { titleDocument } from './proto.js';
import { listRecord, reminderRecord } from './reminder-records.js';

// 로컬 날짜를 보는 시험이라 시간대를 정한다. Node 는 process.env.TZ 를 바꾸면 바로 따른다.
process.env.TZ = 'Asia/Seoul';

const SESSION = { webservices: { ckdatabasews: 'https://ck.example' }, clientId: 'c', dsid: '1' };
const URL_CHANGES = 'https://ck.example/database/1/com.apple.reminders/production/private/changes/zone';

// 답을 차례대로 주고 받은 요청을 남기는 http
function fakeHttp(...answers) {
  const calls = [];
  return {
    calls,
    call: async (url, opts) => {
      calls.push({ url, ...opts, payload: JSON.parse(opts.body) });
      const a = answers.shift();
      if (!a) throw new Error('더 줄 답이 없습니다');
      return { ok: a.status === undefined || (a.status >= 200 && a.status < 300), status: a.status ?? 200, body: a.body };
    },
  };
}

const zone = (z) => ({ body: { zones: [{ zoneID: { zoneName: 'Reminders' }, ...z }] } });

test('Reminders: ckdatabasews 가 없는 세션은 다시 로그인할 명령과 함께 멈춘다', () => {
  assert.throws(() => new Reminders(fakeHttp(), { webservices: { drivews: 'x', docws: 'y' } }, 'icloud auth -a me'), /ckdatabasews.*icloud auth -a me/);
});

test('records: moreComing 이 false 가 될 때까지 syncToken 으로 이어 받고, 나중 것을 쓰며 deleted 는 뺀다', async () => {
  const http = fakeHttp(
    zone({ syncToken: 't1', moreComing: true, records: [listRecord('L1', '할 일'), reminderRecord('R1', 'a', { list: 'L1' }), reminderRecord('R2', 'b', { list: 'L1' })] }),
    zone({ syncToken: 't2', moreComing: false, records: [reminderRecord('R1', 'a2', { list: 'L1' }), { recordName: 'R2', deleted: true }] }),
  );
  const records = await new Reminders(http, SESSION, 'icloud auth').records();
  assert.deepEqual(records.map((r) => r.recordName), ['L1', 'R1']);
  assert.equal(docText(records[1], 'TitleDocument'), 'a2');
  assert.equal(http.calls.length, 2);
  assert.equal(http.calls[0].url, URL_CHANGES);
  assert.equal(http.calls[0].method, 'POST');
  assert.equal(http.calls[0].headers['Content-Type'], 'text/plain');
  assert.deepEqual(http.calls[0].query, { clientBuildNumber: '2534Project66', clientMasteringNumber: '2534B22', clientId: 'c', dsid: '1' });
  assert.deepEqual(http.calls[0].payload, { zones: [{ zoneID: { zoneName: 'Reminders' } }], resultsLimit: 200 });
  assert.deepEqual(http.calls[1].payload, { zones: [{ zoneID: { zoneName: 'Reminders' }, syncToken: 't1' }], resultsLimit: 200 });
});

test('records: records 안의 레코드 오류는 건너뛰고 앞서 받은 것을 둔다, moreComing 이 null 이면 끝', async () => {
  const http = fakeHttp(
    zone({ syncToken: 't1', moreComing: true, records: [reminderRecord('R1', 'a')] }),
    zone({ syncToken: 't2', moreComing: null, records: [{ recordName: 'R1', serverErrorCode: 'NOT_FOUND', reason: 'x' }] }),
  );
  const rem = new Reminders(http, SESSION, 'icloud auth');
  const records = await rem.records();
  assert.deepEqual(records.map((r) => docText(r, 'TitleDocument')), ['a']);
  assert.deepEqual(rem.skipped, [{ recordName: 'R1', serverErrorCode: 'NOT_FOUND' }]);
});

test('records: moreComing 인데 syncToken 이 그대로면 멈춘다', async () => {
  const http = fakeHttp(zone({ syncToken: 't1', moreComing: true, records: [] }), zone({ syncToken: 't1', moreComing: true, records: [] }));
  await assert.rejects(new Reminders(http, SESSION, 'icloud auth').records(), /이어 받지 못했습니다/);
});

test('records: 401, 421 은 SessionExpired, zone 오류와 그 밖의 오류는 이유를 붙인다', async () => {
  await assert.rejects(new Reminders(fakeHttp({ status: 421, body: {} }), SESSION, 'icloud auth -a me').records(),
    (e) => e instanceof SessionExpired && /icloud auth -a me/.test(e.message));
  await assert.rejects(new Reminders(fakeHttp(zone({ serverErrorCode: 'ZONE_NOT_FOUND', reason: 'Zone does not exist' })), SESSION, 'x').records(),
    /zone\(Reminders\)이 없습니다/);
  await assert.rejects(new Reminders(fakeHttp(zone({ serverErrorCode: 'ACCESS_DENIED', reason: 'no' })), SESSION, 'x').records(),
    /읽지 못했습니다: ACCESS_DENIED no/);
  await assert.rejects(new Reminders(fakeHttp({ status: 500, body: { serverErrorCode: 'INTERNAL_ERROR', reason: 'boom' } }), SESSION, 'x').records(),
    (e) => !(e instanceof SessionExpired) && e.status === 500 && /500 로 답했습니다: INTERNAL_ERROR boom/.test(e.message));
  await assert.rejects(new Reminders(fakeHttp(zone({ serverErrorCode: 'AUTHENTICATION_REQUIRED' })), SESSION, 'icloud auth -a me').records(),
    (e) => e instanceof SessionExpired && /AUTHENTICATION_REQUIRED.*icloud auth -a me/.test(e.message));
  await assert.rejects(new Reminders(fakeHttp({ status: 400, body: { serverErrorCode: 'ZONE_NOT_FOUND' } }), SESSION, 'x').records(),
    /zone\(Reminders\)이 없습니다/, 'HTTP 오류 본문의 ZONE_NOT_FOUND');
});

test('docText: 문서 칸을 풀고 U+FFFC 를 빼며, 칸이 없으면 빈 글자, 풀지 못하면 null', () => {
  assert.equal(docText(reminderRecord('R', '우유 \uFFFC사기 🥛'), 'TitleDocument'), '우유 사기 🥛');
  assert.equal(docText({ fields: {} }, 'NotesDocument'), '');
  assert.equal(docText({ fields: { TitleDocument: { type: 'BYTES', value: Buffer.from('not a doc').toString('base64') } } }, 'TitleDocument'), null);
});

test('priorityName: 1~4 높음, 5 중간, 6~9 낮음, 0 은 없음', () => {
  assert.deepEqual([0, 1, 4, 5, 6, 9, 10, undefined].map(priorityName), [null, 'high', 'high', 'medium', 'low', 'low', null, null]);
});

const fixture = () => parseRecords([
  listRecord('L1', '할 일'),
  listRecord('L2', '장보기'),
  listRecord('L3', '지운 목록', { deleted: true }),
  listRecord('G1', '그룹', { group: true }),
  reminderRecord('R1', '보고서', { list: 'L1', due: Date.parse('2026-12-10T06:00:00Z'), timeZone: 'Asia/Seoul', priority: 1, flagged: true, notes: '3쪽까지' }),
  reminderRecord('R2', '우유', { list: 'L2', due: Date.parse('2026-12-10T00:00:00Z'), allDay: true }),
  reminderRecord('R3', '세금', { list: 'L1', due: Date.parse('2026-12-01T00:00:00Z'), allDay: true }),
  reminderRecord('R4', '끝난 일', { list: 'L1', completed: Date.parse('2026-12-09T01:00:00Z'), due: Date.parse('2026-12-09T01:00:00Z'), timeZone: 'UTC' }),
  reminderRecord('R5', '휴지통', { list: 'L1', deleted: true }),
  reminderRecord('R6', '지운 목록의 것', { list: 'L3' }),
  reminderRecord('R7', '기한 없음', { list: 'L2', parent: 'R2' }),
  reminderRecord('R8', '내일', { list: 'L2', due: Date.parse('2026-12-11T00:00:00Z'), allDay: true }),
]);

test('parseRecords: 지운 목록, 목록 그룹, 최근 삭제된 항목은 빼고, 목록은 이름순에 안 끝난 수', () => {
  const data = fixture();
  assert.deepEqual(data.lists, [{ id: 'L2', name: '장보기', open: 3 }, { id: 'L1', name: '할 일', open: 2 }]);
  assert.deepEqual(data.reminders.map((r) => r.id).sort(), ['R1', 'R2', 'R3', 'R4', 'R7', 'R8']);
  assert.deepEqual(data.reminders.find((r) => r.id === 'R1'), {
    id: 'R1', title: '보고서', notes: '3쪽까지', list: '할 일', listId: 'L1', completed: false, completedAt: null,
    due: '2026-12-10T06:00:00.000Z', allDay: false, timeZone: 'Asia/Seoul', priority: 'high', flagged: true, parentId: null,
    created: '2026-11-01T00:00:00.000Z', modified: '2026-11-02T00:00:00.000Z',
  });
  const milk = data.reminders.find((r) => r.id === 'R2');
  assert.equal(milk.due, '2026-12-10');
  assert.equal(milk.allDay, true);
  assert.equal(milk.notes, null);
  assert.equal(data.reminders.find((r) => r.id === 'R4').completedAt, '2026-12-09T01:00:00.000Z');
  assert.equal(data.reminders.find((r) => r.id === 'R7').parentId, 'R2');
});

// 2026-12-10 14:00 KST = 05:00Z
const NOW = new Date('2026-12-10T05:00:00Z');
const ids = (opts) => selectReminders(fixture(), { now: NOW, ...opts }).map((r) => r.id);

test('selectReminders: 기본은 안 끝난 것만, 기한 순(하루 종일은 그 날 0시), 기한 없는 것은 맨 뒤', () => {
  assert.deepEqual(ids(), ['R3', 'R2', 'R1', 'R8', 'R7']);
  assert.deepEqual(ids({ all: true }), ['R3', 'R4', 'R2', 'R1', 'R8', 'R7']);
});

test('selectReminders: --list, --due today|overdue|날짜', () => {
  assert.deepEqual(ids({ list: '장보기' }), ['R2', 'R8', 'R7']);
  assert.throws(() => ids({ list: '없음' }), /없는 목록입니다: 없음\. 있는 목록: 장보기, 할 일/);
  assert.deepEqual(ids({ due: 'today' }), ['R2', 'R1']);
  assert.deepEqual(ids({ due: 'overdue' }), ['R3']);
  assert.deepEqual(ids({ due: 'overdue', all: true }), ['R3', 'R4']);
  assert.deepEqual(ids({ due: '2026-12-11' }), ['R8']);
  assert.deepEqual(ids({ due: 'today', list: '할 일' }), ['R1']);
  for (const bad of ['tomorrow', '2026-13-01', '2026-02-30', '20261210']) {
    assert.throws(() => ids({ due: bad }), /--due 에는 today, overdue, YYYY-MM-DD/);
  }
});

test('parseDue: TimeZone 이 있으면 그 순간, 없으면 floating 이라 UTC 시:분을 로컬 시각으로, 하루 종일은 UTC 날짜', () => {
  const due = (opts) => parseDue(reminderRecord('R', 't', opts));
  assert.deepEqual(due({ due: Date.parse('2026-12-10T06:00:00Z'), timeZone: 'Europe/Amsterdam' }),
    { due: '2026-12-10T06:00:00.000Z', allDay: false, timeZone: 'Europe/Amsterdam' });
  // floating 09:00 은 서울 09:00 = 00:00Z
  assert.deepEqual(due({ due: Date.parse('2026-12-10T09:00:00Z') }), { due: '2026-12-10T00:00:00.000Z', allDay: false, timeZone: null });
  assert.deepEqual(due({ due: Date.parse('2026-12-10T00:00:00Z'), allDay: true }), { due: '2026-12-10', allDay: true, timeZone: null });
  assert.deepEqual(due({}), { due: null, allDay: false, timeZone: null });
  // 0001년 같은 빈 날짜 값은 없는 것으로
  assert.deepEqual(due({ due: -62135596800000, timeZone: 'UTC' }), { due: null, allDay: false, timeZone: null });
});

test('parseRecords: 목록 REFERENCE 와 List 레코드 이름의 List/ 접두어가 달라도 같은 목록으로 본다', () => {
  const data = parseRecords([
    listRecord('List/ABC', '할 일'),
    listRecord('DEF', '장보기'),
    reminderRecord('R1', 'a', { list: 'ABC' }),
    reminderRecord('R2', 'b', { list: 'List/DEF' }),
    reminderRecord('R3', 'c', { list: 'List/NONE' }),
  ]);
  assert.deepEqual(data.reminders.map((r) => [r.list, r.listId]), [['할 일', 'List/ABC'], ['장보기', 'DEF'], [null, 'List/NONE']]);
  assert.deepEqual(data.lists.map((l) => l.open), [1, 1]);
});

test('selectReminders: 시각 기한은 로컬 날짜로 본다 (2026-12-10T16:00Z 는 서울에서 12-11)', () => {
  const data = parseRecords([listRecord('L1', 'a'), reminderRecord('R1', 'late', { list: 'L1', due: Date.parse('2026-12-10T16:00:00Z'), timeZone: 'UTC' })]);
  assert.deepEqual(selectReminders(data, { now: NOW, due: '2026-12-11' }).map((r) => r.id), ['R1']);
  assert.deepEqual(selectReminders(data, { now: NOW, due: 'today' }), []);
});

test('nestReminders: 하위 항목은 부모 바로 아래에 깊이 1로, 부모가 없으면 제자리에 깊이 0, 고리도 모두 한 번씩', () => {
  const r = (id, parentId = null) => ({ id, parentId });
  const view = (items) => nestReminders(items).map(({ reminder, depth }) => `${depth}${reminder.id}`);
  assert.deepEqual(view([r('A'), r('B'), r('a1', 'A'), r('b1', 'B'), r('a2', 'A')]), ['0A', '1a1', '1a2', '0B', '1b1']);
  assert.deepEqual(view([r('x1', 'X'), r('A')]), ['0x1', '0A'], '부모가 걸러졌으면 제자리');
  assert.deepEqual(view([r('P', 'Q'), r('Q', 'P'), r('S', 'S')]), ['0S', '0P', '1Q'], '고리는 맨 위에서 닿는 것 뒤에');
});

test('reminderLine: [ ] 우선순위 제목 (목록, 기한, 깃발), 끝난 것은 [x], 시각은 로컬', () => {
  const byId = Object.fromEntries(fixture().reminders.map((r) => [r.id, r]));
  assert.equal(reminderLine(byId.R1), '[ ] !!! 보고서 (할 일, 2026-12-10 15:00, 깃발)');
  assert.equal(reminderLine(byId.R2), '[ ] 우유 (장보기, 2026-12-10)');
  assert.equal(reminderLine(byId.R7), '[ ] 기한 없음 (장보기)');
  assert.equal(reminderLine({ ...byId.R4, list: null, due: null }), '[x] 끝난 일');
  assert.equal(reminderLine({ ...byId.R7, title: null, priority: 'low' }), '[ ] ! (제목을 풀지 못함) (장보기)');
});

test('titleDocument 도우미는 Reminders 가 푸는 꼴과 같다', () => {
  assert.equal(docText({ fields: { TitleDocument: { type: 'BYTES', value: titleDocument('같다') } } }, 'TitleDocument'), '같다');
});
