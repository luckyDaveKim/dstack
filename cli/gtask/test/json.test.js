import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// 가짜 로그인 정보와 가짜 API 응답으로 --json 출력을 본다.
const home = await mkdtemp(join(tmpdir(), 'gtask-json-test-'));
process.env.XDG_CONFIG_HOME = home;
await mkdir(join(home, 'gtask'), { recursive: true });
await writeFile(
  join(home, 'gtask', 'token.json'),
  JSON.stringify({ email: 'me@example.com', access_token: 'x', refresh_token: 'r', expires_at: Date.now() + 3_600_000 }),
);
const c = await import('../src/commands.js');

test.after(() => rm(home, { recursive: true, force: true }));

const LIST = { kind: 'tasks#taskList', id: 'L1', etag: '"l"', title: '집', updated: '2026-12-01T00:00:00.000Z', selfLink: 'https://x/L1' };
const TASK = {
  kind: 'tasks#task',
  id: 't1',
  etag: '"e"',
  title: '장보기',
  updated: '2026-12-01T01:00:00.000Z',
  selfLink: 'https://x/t1',
  position: '00000000000000000000',
  notes: '우유',
  status: 'needsAction',
  due: '2026-12-24T00:00:00.000Z',
  links: [],
  webViewLink: 'https://tasks.google.com/task/t1',
};

globalThis.fetch = async (url) => {
  const path = new URL(url).pathname;
  let body;
  if (path.endsWith('/users/@me/lists')) body = { items: [LIST] };
  else if (path.endsWith('/users/@me/lists/%40default')) body = LIST;
  else if (path.endsWith('/lists/L1/tasks')) body = { items: [TASK] };
  else if (path.endsWith('/lists/L1/tasks/t1')) body = TASK;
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

test('list --json: API 응답 그대로에 _list, 한 줄', async () => {
  const text = await capture(() => c.cmdList([], { list: ['집'], json: true }));
  assert.deepEqual(oneLine(text), [{ ...TASK, _list: '집' }]);
});

test('show --json: API 응답 그대로, 한 줄', async () => {
  const text = await capture(() => c.cmdShow(['t1'], { list: ['집'], json: true }));
  assert.deepEqual(oneLine(text), TASK);
});

test('lists --json: API 응답 그대로, 한 줄', async () => {
  const text = await capture(() => c.cmdLists([], { json: true }));
  assert.deepEqual(oneLine(text), [LIST]);
});

test('--raw: --json과 같은 내용을 들여쓰기 해서', async () => {
  const json = await capture(() => c.cmdList([], { list: ['집'], json: true }));
  const raw = await capture(() => c.cmdList([], { list: ['집'], json: true, raw: true }));
  assert.equal(raw, JSON.stringify(JSON.parse(json), null, 2) + '\n');
});
