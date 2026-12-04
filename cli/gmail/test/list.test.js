import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseSince } from '../src/since.js';

// 가짜 토큰을 두고 fetch를 가짜 Gmail API로 바꾼다. 진짜 계정에는 붙지 않는다.
const home = await mkdtemp(join(tmpdir(), 'gmail-list-'));
process.env.XDG_CONFIG_HOME = home;
await mkdir(join(home, 'gmail'), { recursive: true });
await writeFile(join(home, 'gmail', 'token.json'),
  JSON.stringify({ email: 'me@example.com', refresh_token: 'r', access_token: 'fake', expires_at: Date.now() + 3_600_000 }));
const c = await import('../src/commands.js');

test.after(() => rm(home, { recursive: true, force: true }));

const b64 = (s) => Buffer.from(s).toString('base64url');
const T1 = Date.parse('2026-12-01T05:00:00Z');
const T0 = Date.parse('2026-11-30T05:00:00Z');
const headers = (subject) => [
  { name: 'From', value: '"홍길동" <hong@example.com>' },
  { name: 'To', value: 'me@example.com' },
  { name: 'Subject', value: subject },
];
const MESSAGES = {
  m2: {
    id: 'm2', threadId: 't2', labelIds: ['INBOX', 'UNREAD'], snippet: '새 메일', internalDate: String(T1),
    payload: {
      mimeType: 'multipart/alternative', headers: headers('새 메일'),
      parts: [{ mimeType: 'text/html', body: { data: b64('<p>안녕<br>하세요</p>') } }],
    },
  },
  // after:는 초 단위라 경계에 걸린 옛 메일이 올 수 있다. internalDate로 한 번 더 거른다.
  m1: {
    id: 'm1', threadId: 't1', labelIds: ['INBOX'], snippet: '옛 메일', internalDate: String(T0),
    payload: { mimeType: 'text/plain', headers: headers('옛 메일'), body: { data: b64('옛 본문') } },
  },
};

function fakeGmail() {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: new URL(url), method: init.method });
    const u = new URL(url);
    let body;
    if (u.pathname.endsWith('/labels')) body = { labels: [{ id: 'INBOX', name: 'INBOX' }, { id: 'Label_7', name: '프로젝트' }] };
    else if (u.pathname.endsWith('/messages')) body = { messages: [{ id: 'm2' }, { id: 'm1' }] };
    else body = MESSAGES[u.pathname.split('/').pop()];
    return new Response(JSON.stringify(body), { status: body ? 200 : 404 });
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

test('parseSince: 날짜, 로컬 시각, ISO, Unix 밀리초, 상대 시간', () => {
  const now = new Date('2026-12-02T00:00:00Z');
  assert.equal(parseSince('2026-12-01').getTime(), new Date(2026, 11, 1).getTime());
  assert.equal(parseSince('2026-12-01T09:00').getTime(), new Date(2026, 11, 1, 9, 0).getTime());
  assert.equal(parseSince('2026-12-01T00:00:00Z').toISOString(), '2026-12-01T00:00:00.000Z');
  assert.equal(parseSince('2026-12-01T09:00:00+09:00').toISOString(), '2026-12-01T00:00:00.000Z');
  assert.equal(parseSince('1764547200000').getTime(), 1764547200000);
  assert.equal(parseSince('30m', now).toISOString(), '2026-12-01T23:30:00.000Z');
  assert.equal(parseSince('12h', now).toISOString(), '2026-12-01T12:00:00.000Z');
  assert.equal(parseSince('7d', now).toISOString(), '2026-11-25T00:00:00.000Z');
  assert.throws(() => parseSince('어제'), /--since/);
  assert.throws(() => parseSince('2026-02-30'), /--since/);
});

test('resolveLabel: 안 주거나 all 이면 거르지 않고, 이름은 id로 바꾼다', async () => {
  const labels = async () => [{ id: 'Label_7', name: '프로젝트' }, { id: 'SENT', name: 'SENT' }];
  assert.equal(await c.resolveLabel(undefined, labels), undefined);
  assert.equal(await c.resolveLabel('all', labels), undefined);
  assert.equal(await c.resolveLabel('ALL', labels), undefined);
  assert.deepEqual(await c.resolveLabel('inbox', labels), ['INBOX']);
  assert.deepEqual(await c.resolveLabel('프로젝트', labels), ['Label_7']);
  assert.deepEqual(await c.resolveLabel('sent', labels), ['SENT']);
  await assert.rejects(c.resolveLabel('없음', labels), /라벨을 찾지 못했습니다.*\n있는 라벨: SENT, 프로젝트/);
});

test('buildQuery: since 를 after:<초> 로 붙인다', () => {
  assert.equal(c.buildQuery('', undefined), '');
  assert.equal(c.buildQuery('is:unread', new Date(1764547200500)), 'is:unread after:1764547200');
});

test('list --since --body --json: 받은 시각으로 거르고 본문을 준다, GET만 쓴다', async () => {
  const calls = fakeGmail();
  const text = await capture(() => c.cmdList([], { since: '2026-12-01T00:00:00Z', body: true, json: true, label: '프로젝트' }));
  const rows = JSON.parse(text);
  assert.equal(rows.length, 1);
  const [m] = rows;
  assert.equal(m.id, 'm2');
  assert.equal(new Date(m.date).getTime(), T1);
  assert.equal(m.from, '"홍길동" <hong@example.com>');
  assert.equal(m.to, 'me@example.com');
  assert.equal(m.subject, '새 메일');
  assert.equal(m.text, '안녕\n하세요');
  assert.equal(m.snippet, '새 메일');
  assert.ok(calls.every((x) => x.method === 'GET'));
  const list = calls.find((x) => x.url.pathname.endsWith('/messages')).url.searchParams;
  assert.equal(list.get('q'), `after:${Date.parse('2026-12-01T00:00:00Z') / 1000}`);
  assert.deepEqual(list.getAll('labelIds'), ['Label_7']);
  assert.ok(calls.filter((x) => /\/messages\/m\d$/.test(x.url.pathname)).every((x) => x.url.searchParams.get('format') === 'full'));
});

test('list: -l 을 안 주면 0.1.0처럼 라벨로 거르지 않고 metadata만 받는다', async () => {
  const calls = fakeGmail();
  const rows = JSON.parse(await capture(() => c.cmdList(['is:unread'], { json: true })));
  assert.deepEqual(rows.map((m) => m.id), ['m2', 'm1']);
  assert.equal(rows[0].text, undefined);
  assert.equal(rows[0].to, undefined);
  const list = calls.find((x) => x.url.pathname.endsWith('/messages')).url.searchParams;
  assert.equal(list.get('q'), 'is:unread');
  assert.deepEqual(list.getAll('labelIds'), []);
  assert.ok(!calls.some((x) => x.url.pathname.endsWith('/labels')));
  assert.ok(calls.filter((x) => /\/messages\/m\d$/.test(x.url.pathname)).every((x) => x.url.searchParams.get('format') === 'metadata'));
});

test('list --body: 글자 출력은 줄 아래에 본문', async () => {
  fakeGmail();
  const text = await capture(() => c.cmdList([], { body: true, ids: true }));
  assert.match(text, /홍길동: 새 메일 안읽음 #m2\n안녕\n하세요\n\n/);
  assert.match(text, /홍길동: 옛 메일 #m1\n옛 본문\n/);
});

test('show --json: 0.1.0 칸(body)을 두고 text를 더한다', async () => {
  fakeGmail();
  const m = JSON.parse(await capture(() => c.cmdShow(['m1'], { json: true })));
  assert.equal(m.body, '옛 본문');
  assert.equal(m.text, '옛 본문');
  assert.equal(m.to, 'me@example.com');
});
