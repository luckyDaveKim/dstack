import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// 가짜 로그인 정보와 가짜 API로 update가 보내는 PATCH를 본다.
const home = await mkdtemp(join(tmpdir(), 'gtask-update-test-'));
process.env.XDG_CONFIG_HOME = home;
await mkdir(join(home, 'gtask'), { recursive: true });
await writeFile(
  join(home, 'gtask', 'token.json'),
  JSON.stringify({ email: 'me@example.com', access_token: 'x', refresh_token: 'r', expires_at: Date.now() + 3_600_000 }),
);
const c = await import('../src/commands.js');

test.after(() => rm(home, { recursive: true, force: true }));

const LIST = { id: 'L1', title: '집' };
const TASK = {
  kind: 'tasks#task',
  id: 't1',
  title: '장보기',
  notes: '우유',
  status: 'needsAction',
  due: '2026-12-24T00:00:00.000Z',
  updated: '2026-12-01T01:00:00.000Z',
};

let calls = [];
globalThis.fetch = async (url, init = {}) => {
  const path = new URL(url).pathname;
  const body = init.body ? JSON.parse(init.body) : undefined;
  calls.push({ method: init.method, path, body });
  if (path.endsWith('/users/@me/lists')) return Response.json({ items: [LIST] });
  if (init.method === 'PATCH' && path.endsWith('/lists/L1/tasks/t1')) return Response.json({ ...TASK, ...body });
  throw new Error(`모르는 요청: ${init.method} ${path}`);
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

const patches = () => calls.filter((x) => x.method === 'PATCH');

test('update: 적은 칸만 PATCH로 보낸다', async () => {
  calls = [];
  const text = await capture(() => c.cmdUpdate(['t1'], { list: ['집'], title: '장보기 (마트)' }));
  assert.deepEqual(patches(), [{ method: 'PATCH', path: '/tasks/v1/lists/L1/tasks/t1', body: { title: '장보기 (마트)' } }]);
  assert.match(text, /^고침: \[ \] 장보기 \(마트\) ~/);
});

test('update: 제목, 메모, 마감을 함께', async () => {
  calls = [];
  await capture(() => c.cmdUpdate(['t1'], { list: ['집'], title: '달걀', notes: '열 개', due: '2026-12-31' }));
  assert.deepEqual(patches()[0].body, { title: '달걀', notes: '열 개', due: '2026-12-31T00:00:00.000Z' });
});

test('update: --due none 은 마감을, --notes "" 는 메모를 지운다', async () => {
  calls = [];
  await capture(() => c.cmdUpdate(['t1'], { list: ['집'], due: 'none', notes: '' }));
  assert.deepEqual(patches()[0].body, { notes: '', due: null });
});

test('update --json: 고친 할 일을 한 줄로', async () => {
  calls = [];
  const text = await capture(() => c.cmdUpdate(['t1'], { list: ['집'], notes: '두 개', json: true }));
  assert.equal(text.slice(0, -1).includes('\n'), false);
  assert.deepEqual(JSON.parse(text), { ...TASK, notes: '두 개' });
});

test('update: 바꿀 칸이 없거나 id가 없으면 API를 부르지 않는다', async () => {
  calls = [];
  await assert.rejects(c.cmdUpdate(['t1'], { list: ['집'] }), /바꿀 내용이 없습니다/);
  await assert.rejects(c.cmdUpdate([], { title: 'x' }), /사용법: gtask update/);
  assert.deepEqual(calls, []);
});
