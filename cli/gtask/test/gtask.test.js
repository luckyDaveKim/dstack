import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dueFilter, fromDue, parseDate, toDue } from '../src/dates.js';
import { orderTasks, slimTask, taskLine } from '../src/commands.js';
import { emailFromIdToken } from '../src/auth.js';

const NOW = new Date(2026, 11, 1, 10, 30); // 2026-12-01 (화) 10:30 로컬

test('parseDate: 여러 표현', () => {
  assert.equal(parseDate('2026-12-24', NOW), '2026-12-24');
  assert.equal(parseDate('12-24', NOW), '2026-12-24');
  assert.equal(parseDate('12/5', NOW), '2026-12-05');
  assert.equal(parseDate('내일', NOW), '2026-12-02');
  assert.equal(parseDate('Tomorrow', NOW), '2026-12-02');
  assert.equal(parseDate('모레', NOW), '2026-12-03');
  assert.equal(parseDate('+3', NOW), '2026-12-04');
  assert.equal(parseDate('2026-12-24 14:00', NOW), '2026-12-24');
  assert.equal(parseDate('내일 9:30', NOW), '2026-12-02');
});

test('parseDate: 요일은 다음에 오는 그 요일', () => {
  assert.equal(parseDate('fri', NOW), '2026-12-04');
  assert.equal(parseDate('금', NOW), '2026-12-04');
  assert.equal(parseDate('금요일', NOW), '2026-12-04');
  assert.equal(parseDate('화', NOW), '2026-12-08'); // 오늘이 화요일이면 다음 주
});

test('parseDate: 잘못된 값', () => {
  assert.throws(() => parseDate('2026-02-30', NOW));
  assert.throws(() => parseDate('언젠가', NOW));
});

test('due 형식', () => {
  assert.equal(toDue('2026-12-24'), '2026-12-24T00:00:00.000Z');
  assert.equal(fromDue('2026-12-24T00:00:00.000Z'), '2026-12-24');
  assert.equal(fromDue(undefined), undefined);
});

test('dueFilter', () => {
  assert.equal(dueFilter(undefined, NOW), null);
  const today = dueFilter('today', NOW);
  assert.equal(today('2026-11-20'), true);
  assert.equal(today('2026-12-01'), true);
  assert.equal(today('2026-12-02'), false);
  assert.equal(today(undefined), false);
  const week = dueFilter('이번주', NOW);
  assert.equal(week('2026-12-07'), true);
  assert.equal(week('2026-12-08'), false);
  const overdue = dueFilter('overdue', NOW);
  assert.equal(overdue('2026-11-30'), true);
  assert.equal(overdue('2026-12-01'), false);
  const day = dueFilter('내일', NOW);
  assert.equal(day('2026-12-02'), true);
  assert.equal(day('2026-12-01'), false);
});

test('taskLine: 한 줄 요약', () => {
  const t = { id: 'abc', title: '장보기', status: 'needsAction', due: '2026-12-24T00:00:00.000Z' };
  assert.equal(taskLine(t, { now: NOW }), '[ ] 장보기 ~12-24');
  assert.equal(taskLine(t, { now: NOW, showId: true, depth: 1 }), '  [ ] 장보기 ~12-24 #abc');
  const late = { ...t, due: '2026-11-30T00:00:00.000Z', notes: '우유' };
  assert.equal(taskLine(late, { now: NOW }), '[ ] 장보기 ~11-30 지남 +메모');
  assert.equal(taskLine({ ...late, status: 'completed' }, { now: NOW }), '[x] 장보기 ~11-30 +메모');
  assert.equal(taskLine({ ...t, due: '2027-01-02T00:00:00.000Z' }, { now: NOW }), '[ ] 장보기 ~2027-01-02');
});

test('orderTasks: 하위 할 일은 부모 아래, 부모가 없으면 맨 위', () => {
  const tasks = [
    { id: 'c1', parent: 'p', position: '2', title: 'c1' },
    { id: 'p', position: '1', title: 'p' },
    { id: 'q', position: '0', title: 'q', due: '2026-12-03T00:00:00.000Z' },
    { id: 'c0', parent: 'p', position: '1', title: 'c0' },
    { id: 'orphan', parent: 'gone', position: '5', title: 'orphan', due: '2026-12-02T00:00:00.000Z' },
  ];
  const ids = (rows) => rows.map((r) => `${r.depth}${r.task.id}`);
  assert.deepEqual(ids(orderTasks(tasks)), ['0q', '0p', '1c0', '1c1', '0orphan']);
  // 마감일 순: 마감 없는 일은 뒤로
  assert.deepEqual(ids(orderTasks(tasks, { byDue: true })), ['0orphan', '0q', '0p', '1c0', '1c1']);
});

test('emailFromIdToken', () => {
  const payload = Buffer.from(JSON.stringify({ email: 'me@gmail.com' })).toString('base64url');
  assert.equal(emailFromIdToken(`x.${payload}.y`), 'me@gmail.com');
  assert.equal(emailFromIdToken(undefined), undefined);
});

test('업데이트: 버전 비교와 자동 설치 범위', async () => {
  const { newer, canAutoInstall } = await import('../src/update.js');
  assert.equal(newer('0.2.1', '0.2.0'), true);
  assert.equal(newer('0.2.0', '0.2.0'), false);
  assert.equal(canAutoInstall('0.2.0', '0.3.0'), true);
  assert.equal(canAutoInstall('0.9.0', '1.0.0'), false);
});

test('slimTask: 필요한 필드만, 끝낸 일에만 done', () => {
  const open = { kind: 'tasks#task', id: 't1', etag: '"e"', selfLink: 'https://x', title: '장보기', status: 'needsAction', due: '2026-12-24T00:00:00.000Z', position: '0001', _list: '집' };
  assert.deepEqual(JSON.parse(JSON.stringify(slimTask(open))), { id: 't1', title: '장보기', due: '2026-12-24', list: '집' });
  const done = { id: 't2', title: '보고서', status: 'completed', completed: '2026-12-01T01:00:00.000Z', notes: '메모', parent: 't1' };
  assert.deepEqual(JSON.parse(JSON.stringify(slimTask(done))), { id: 't2', title: '보고서', done: true, notes: '메모', parent: 't1' });
});
