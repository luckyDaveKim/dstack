import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDuration, parseRange, parseWhen, rfc3339, ymd, hm } from '../src/time.js';
import { buildTimes, slimEvent } from '../src/commands.js';

const NOW = new Date(2026, 11, 1, 10, 30); // 2026-12-01 10:30 로컬

test('parseWhen: 날짜와 시각', () => {
  const r = parseWhen('2026-12-24 14:00', NOW);
  assert.equal(r.allDay, false);
  assert.equal(`${ymd(r.date)} ${hm(r.date)}`, '2026-12-24 14:00');
  assert.equal(ymd(parseWhen('2026-12-24T09:05', NOW).date), '2026-12-24');
});

test('parseWhen: 날짜만 주면 종일', () => {
  const r = parseWhen('2026-12-24', NOW);
  assert.equal(r.allDay, true);
  assert.equal(ymd(r.date), '2026-12-24');
});

test('parseWhen: 상대 표현', () => {
  assert.equal(ymd(parseWhen('tomorrow', NOW).date), '2026-12-02');
  assert.equal(ymd(parseWhen('내일 9:30', NOW).date), '2026-12-02');
  assert.equal(hm(parseWhen('내일 9:30', NOW).date), '09:30');
  assert.equal(ymd(parseWhen('+3 10:00', NOW).date), '2026-12-04');
  assert.equal(ymd(parseWhen('12-31', NOW).date), '2026-12-31');
  const t = parseWhen('14:00', NOW);
  assert.equal(`${ymd(t.date)} ${hm(t.date)}`, '2026-12-01 14:00');
});

test('parseWhen: 잘못된 값', () => {
  assert.throws(() => parseWhen('2026-02-30', NOW));
  assert.throws(() => parseWhen('25:00', NOW));
  assert.throws(() => parseWhen('언젠가', NOW));
});

test('parseDuration', () => {
  assert.equal(parseDuration('30m'), 30 * 60_000);
  assert.equal(parseDuration('1h30m'), 90 * 60_000);
  assert.equal(parseDuration('2d'), 2 * 86_400_000);
  assert.throws(() => parseDuration('1x'));
  assert.throws(() => parseDuration(''));
});

test('parseRange', () => {
  let r = parseRange({}, NOW);
  assert.equal(ymd(r.from), '2026-12-01');
  assert.equal(ymd(r.to), '2026-12-02');
  r = parseRange({ what: 'week' }, NOW);
  assert.equal(ymd(r.to), '2026-12-08');
  r = parseRange({ what: '2026-12-24', days: '3' }, NOW);
  assert.equal(ymd(r.from), '2026-12-24');
  assert.equal(ymd(r.to), '2026-12-27');
  r = parseRange({ from: '2026-12-10', to: '2026-12-12' }, NOW);
  assert.equal(ymd(r.to), '2026-12-13');
});

test('rfc3339 은 로컬 오프셋을 붙인다', () => {
  assert.match(rfc3339(NOW), /^2026-12-01T10:30:00[+-]\d{2}:\d{2}$/);
});

test('buildTimes: 시각 일정 기본 1시간', () => {
  const t = buildTimes({ start: parseWhen('2026-12-24 14:00', NOW) });
  assert.match(t.start.dateTime, /^2026-12-24T14:00/);
  assert.match(t.end.dateTime, /^2026-12-24T15:00/);
});

test('buildTimes: --end 시각만 주면 시작한 날 기준', () => {
  const t = buildTimes({ start: parseWhen('2026-12-24 14:00', NOW), end: '16:30' });
  assert.match(t.end.dateTime, /^2026-12-24T16:30/);
});

test('buildTimes: 종일 일정은 마지막 날 포함, API end는 다음 날', () => {
  const one = buildTimes({ start: parseWhen('2026-12-24', NOW) });
  assert.deepEqual(one, { start: { date: '2026-12-24' }, end: { date: '2026-12-25' } });
  const three = buildTimes({ start: parseWhen('2026-12-24', NOW), end: '2026-12-26' });
  assert.equal(three.end.date, '2026-12-27');
  const dur = buildTimes({ start: parseWhen('2026-12-24', NOW), duration: '2d' });
  assert.equal(dur.end.date, '2026-12-26');
});

test('buildTimes: 끝이 앞서면 에러', () => {
  assert.throws(() => buildTimes({ start: parseWhen('2026-12-24 14:00', NOW), end: '13:00' }));
  assert.throws(() => buildTimes({ start: parseWhen('2026-12-24 14:00', NOW), end: '1h', duration: '1h' }));
});

import { eventLine } from '../src/commands.js';

test('eventLine: 한 줄 요약', () => {
  const ev = {
    id: 'abc', summary: '팀 회의', location: '3층', _cal: '업무',
    start: { dateTime: '2026-12-24T14:00:00+09:00' }, end: { dateTime: '2026-12-24T15:00:00+09:00' },
  };
  const line = eventLine(ev, {});
  assert.match(line, /^\d{2}:\d{2}-\d{2}:\d{2} 팀 회의 @3층$/);
  assert.match(eventLine(ev, { showCal: true, showId: true }), / \[업무\] #abc$/);
  const allDay = { id: 'x', summary: '휴가', start: { date: '2026-12-24' }, end: { date: '2026-12-27' } };
  assert.equal(eventLine(allDay, {}), '종일 ~12-26 휴가');
});

test('업데이트: 버전 비교와 자동 설치 범위', async () => {
  const { newer, canAutoInstall } = await import('../src/update.js');
  assert.equal(newer('0.2.1', '0.2.0'), true);
  assert.equal(newer('0.10.0', '0.9.9'), true);
  assert.equal(newer('0.2.0', '0.2.0'), false);
  assert.equal(newer('0.1.9', '0.2.0'), false);
  assert.equal(canAutoInstall('0.2.0', '0.3.0'), true);
  assert.equal(canAutoInstall('0.9.0', '1.0.0'), false);
});

test('slimEvent: 필요한 필드만, 시각과 종일 모두 문자열', () => {
  const timed = {
    id: 'a1', summary: '회의', htmlLink: 'https://x', etag: '"1"', creator: { email: 'me' },
    start: { dateTime: '2026-12-24T14:00:00+09:00', timeZone: 'Asia/Seoul' },
    end: { dateTime: '2026-12-24T15:00:00+09:00', timeZone: 'Asia/Seoul' },
    location: '3층', _cal: '업무',
  };
  assert.deepEqual(JSON.parse(JSON.stringify(slimEvent(timed))), {
    id: 'a1', summary: '회의', start: '2026-12-24T14:00:00+09:00', end: '2026-12-24T15:00:00+09:00', location: '3층', cal: '업무',
  });
  const allDay = { id: 'b2', summary: '휴가', start: { date: '2026-12-24' }, end: { date: '2026-12-27' } };
  assert.deepEqual(JSON.parse(JSON.stringify(slimEvent(allDay))), { id: 'b2', summary: '휴가', start: '2026-12-24', end: '2026-12-27' });
});
