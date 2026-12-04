// labels 명령. 가짜 토큰과 가짜 fetch만 쓴다. 진짜 Google에 붙지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const home = await mkdtemp(join(tmpdir(), 'gmail-labels-'));
process.env.XDG_CONFIG_HOME = home;
const dir = join(home, 'gmail');
await mkdir(dir, { recursive: true });
const READONLY = 'https://www.googleapis.com/auth/gmail.readonly';
const MODIFY = 'https://www.googleapis.com/auth/gmail.modify';
const token = (access, scopes, email) =>
  JSON.stringify({ refresh_token: 'r', access_token: access, expires_at: Date.now() + 3_600_000, scopes, email });
// 기본 계정은 0.4.0 전처럼 읽기 권한만 받았다. 예전 token.json 이라 처음 쓸 때 token.me.json 으로 옮겨진다.
await writeFile(join(dir, 'token.json'), token('fake-default', [READONLY, 'openid'], 'me@example.com'));
await writeFile(join(dir, 'token.work.json'), token('fake-work', [MODIFY, 'openid'], 'work@example.com'));
const auth = await import('../src/auth.js');
const c = await import('../src/commands.js');

test.after(() => rm(home, { recursive: true, force: true }));

const LABELS = [
  { id: 'Label_9', name: '회사/보고', type: 'user', labelListVisibility: 'labelShow' },
  { id: 'SENT', name: 'SENT', type: 'system' },
  { id: 'Label_7', name: '가족', type: 'user' },
  { id: 'INBOX', name: 'INBOX', type: 'system', messageListVisibility: 'hide' },
];

function fakeGmail() {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = new URL(url);
    calls.push({ method: init.method, path: u.pathname.replace('/gmail/v1/users/me', ''), auth: init.headers.authorization });
    if (u.pathname.endsWith('/labels')) return new Response(JSON.stringify({ labels: LABELS }), { status: 200 });
    return new Response('{}', { status: 404 });
  };
  return calls;
}

async function capture(fn) {
  const lines = [];
  const write = c.io.write;
  c.io.write = (s) => lines.push(String(s));
  try {
    await fn();
  } finally {
    c.io.write = write;
  }
  return lines.join('');
}

test('labels --json: 시스템 라벨 다음 내 라벨, 각각 이름순. id, name, type 만', async () => {
  const calls = fakeGmail();
  const rows = JSON.parse(await capture(() => c.cmdLabels([], { json: true })));
  assert.deepEqual(rows, [
    { id: 'INBOX', name: 'INBOX', type: 'system' },
    { id: 'SENT', name: 'SENT', type: 'system' },
    { id: 'Label_7', name: '가족', type: 'user' },
    { id: 'Label_9', name: '회사/보고', type: 'user' },
  ]);
  assert.deepEqual(calls.map((x) => `${x.method} ${x.path}`), ['GET /labels']);
});

test('labels: 읽기 권한(gmail.readonly)만 있는 계정도 된다', async () => {
  const calls = fakeGmail();
  await capture(() => c.cmdLabels([], { json: true }));
  assert.equal(calls[0].auth, 'Bearer fake-default');
});

test('labels: 글자 출력은 시스템 한 줄, 내 라벨 한 줄', async () => {
  fakeGmail();
  assert.equal(await capture(() => c.cmdLabels([], {})), '시스템: INBOX, SENT\n내 라벨: 가족, 회사/보고\n');
});

test('labels --raw: API 응답의 라벨을 그대로', async () => {
  fakeGmail();
  const rows = JSON.parse(await capture(() => c.cmdLabels([], { json: true, raw: true })));
  assert.equal(rows.find((l) => l.id === 'Label_9').labelListVisibility, 'labelShow');
});

test('labels: -a 로 고른 계정의 토큰을 쓴다', async (t) => {
  auth.setAccount('work');
  t.after(() => auth.setAccount(auth.DEFAULT_ACCOUNT));
  const calls = fakeGmail();
  await capture(() => c.cmdLabels([], { json: true }));
  assert.equal(calls[0].auth, 'Bearer fake-work');
});

test('labels: 라벨이 없거나 인자가 붙으면', async () => {
  globalThis.fetch = async () => new Response(JSON.stringify({}), { status: 200 });
  assert.equal(await capture(() => c.cmdLabels([], {})), '시스템: 없음\n내 라벨: 없음\n');
  assert.equal(await capture(() => c.cmdLabels([], { json: true })), '[]\n');
  await assert.rejects(c.cmdLabels(['INBOX'], {}), /사용법: gmail labels/);
});

test('도움말에 labels 가 있다', () => {
  const bin = fileURLToPath(new URL('../bin/gmail.js', import.meta.url));
  const help = spawnSync(process.execPath, [bin, '--help'], { env: { ...process.env, XDG_CONFIG_HOME: home }, encoding: 'utf8' });
  assert.equal(help.status, 0);
  assert.match(help.stdout, /gmail labels +라벨 목록/);
});
