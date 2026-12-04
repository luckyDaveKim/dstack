import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// 가짜 로그인 정보와 가짜 API 응답으로 --json 출력을 본다.
const home = await mkdtemp(join(tmpdir(), 'gcal-json-test-'));
process.env.XDG_CONFIG_HOME = home;
await mkdir(join(home, 'gcal'), { recursive: true });
await writeFile(
  join(home, 'gcal', 'token.json'),
  JSON.stringify({ email: 'me@example.com', access_token: 'x', refresh_token: 'r', expires_at: Date.now() + 3_600_000 }),
);
const c = await import('../src/commands.js');

test.after(() => rm(home, { recursive: true, force: true }));

const CAL = { kind: 'calendar#calendarListEntry', id: 'work@group.calendar.google.com', summary: '업무', accessRole: 'owner', selected: true };
const EVENT = {
  kind: 'calendar#event',
  etag: '"1"',
  id: 'a1',
  status: 'confirmed',
  htmlLink: 'https://www.google.com/calendar/event?eid=a1',
  created: '2026-12-01T00:00:00.000Z',
  updated: '2026-12-01T01:00:00.000Z',
  summary: '회의',
  description: '안건',
  location: '3층',
  creator: { email: 'me@example.com' },
  start: { dateTime: '2026-12-24T14:00:00+09:00', timeZone: 'Asia/Seoul' },
  end: { dateTime: '2026-12-24T15:00:00+09:00', timeZone: 'Asia/Seoul' },
};

globalThis.fetch = async (url) => {
  const path = new URL(url).pathname;
  let body;
  if (path.endsWith('/users/me/calendarList')) body = { items: [CAL] };
  else if (path.endsWith('/events')) body = { items: [EVENT] };
  else if (path.endsWith('/events/a1')) body = EVENT;
  else throw new Error(`모르는 요청: ${path}`);
  return new Response(JSON.stringify(body), { status: 200 });
};

async function capture(fn) {
  const orig = process.stdout.write;
  let text = '';
  // node --test 가 같은 stdout 에 Buffer 로 보고를 쓰므로 문자열만 모은다.
  process.stdout.write = (s, ...rest) => (typeof s === 'string' ? ((text += s), true) : orig.call(process.stdout, s, ...rest));
  try {
    await fn();
  } finally {
    process.stdout.write = orig;
  }
  return text;
}

const oneLine = (text) => {
  assert.ok(text.endsWith('\n'));
  assert.equal(text.slice(0, -1).includes('\n'), false, '한 줄이어야 함');
  return JSON.parse(text);
};

test('list --json: API 응답 그대로에 _cal, _calId, 한 줄', async () => {
  const text = await capture(() => c.cmdList([], { cal: ['업무'], json: true }));
  assert.deepEqual(oneLine(text), [{ ...EVENT, _cal: '업무', _calId: CAL.id }]);
});

test('show --json: API 응답 그대로, 한 줄', async () => {
  const text = await capture(() => c.cmdShow(['a1'], { cal: ['업무'], json: true }));
  assert.deepEqual(oneLine(text), EVENT);
});

test('calendars --json: API 응답 그대로, 한 줄', async () => {
  const text = await capture(() => c.cmdCalendars([], { json: true }));
  assert.deepEqual(oneLine(text), [CAL]);
});

test('--raw: --json과 같은 내용을 들여쓰기 해서', async () => {
  const json = await capture(() => c.cmdList([], { cal: ['업무'], json: true }));
  const raw = await capture(() => c.cmdList([], { cal: ['업무'], json: true, raw: true }));
  assert.equal(raw, JSON.stringify(JSON.parse(json), null, 2) + '\n');
});
