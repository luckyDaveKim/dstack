// 쓰기 명령. 가짜 토큰과 가짜 fetch만 쓴다. 진짜 Google에 붙지 않고 메일을 보내지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const home = await mkdtemp(join(tmpdir(), 'gmail-write-'));
process.env.XDG_CONFIG_HOME = home;
const dir = join(home, 'gmail');
await mkdir(dir, { recursive: true });
const MODIFY = 'https://www.googleapis.com/auth/gmail.modify';
const READONLY = 'https://www.googleapis.com/auth/gmail.readonly';
const token = (extra) => JSON.stringify({ refresh_token: 'fake-r', access_token: 'fake-a', expires_at: Date.now() + 3_600_000, ...extra });
await writeFile(join(dir, 'token.json'), token({ scopes: [MODIFY, 'openid'], email: 'me@example.com' }));
await writeFile(join(dir, 'token.ro.json'), token({ scopes: [READONLY, 'openid'] }));
await writeFile(join(dir, 'token.old.json'), token());
const auth = await import('../src/auth.js');
const c = await import('../src/commands.js');
const mime = await import('../src/mime.js');

test.after(() => rm(home, { recursive: true, force: true }));

const b64 = (s) => Buffer.from(s).toString('base64url');
const DRAFT = {
  id: 'r-1',
  message: {
    id: 'm9', threadId: 't9',
    payload: {
      mimeType: 'text/plain',
      headers: [
        { name: 'To', value: '"Kim, A" <a@example.com>, b@example.com' },
        { name: 'Subject', value: '초안 제목' },
      ],
      body: { data: b64('초안 본문') },
    },
  },
};

// 부른 것을 적어 두고 그럴듯한 응답을 준다.
function fakeGmail({ status } = {}) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    const u = new URL(url);
    const body = init.body ? JSON.parse(init.body) : undefined;
    calls.push({ method: init.method, path: u.pathname.replace('/gmail/v1/users/me', ''), query: u.searchParams, body });
    if (status) {
      return new Response(JSON.stringify({
        error: { code: status, message: 'Request had insufficient authentication scopes.', details: [{ reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }] },
      }), { status });
    }
    const p = u.pathname;
    let r;
    if (p.endsWith('/labels')) r = { labels: [{ id: 'INBOX', name: 'INBOX' }, { id: 'Label_7', name: '프로젝트' }] };
    else if (p.endsWith('/messages/send')) r = { id: 'sent1', threadId: 'ts1', labelIds: ['SENT'] };
    else if (p.endsWith('/drafts/send')) r = { id: 'm9', threadId: 't9', labelIds: ['SENT'] };
    else if (p.endsWith('/drafts') && init.method === 'POST') r = { id: 'r-2', message: { id: 'm10', threadId: 't10' } };
    else if (p.endsWith('/drafts/r-1')) r = DRAFT;
    else if (p.endsWith('/modify')) r = { id: p.split('/').at(-2), labelIds: ['INBOX'] };
    else if (p.endsWith('/trash')) r = { id: p.split('/').at(-2), labelIds: ['TRASH'] };
    return new Response(JSON.stringify(r), { status: r ? 200 : 404 });
  };
  return calls;
}

async function run(fn, { stdin = '' } = {}) {
  const lines = [];
  const { write, readStdin } = c.io;
  c.io.write = (s) => lines.push(String(s));
  c.io.readStdin = async () => stdin;
  try {
    await fn();
  } finally {
    Object.assign(c.io, { write, readStdin });
  }
  return lines.join('');
}

const posts = (calls) => calls.filter((x) => x.method !== 'GET');

// raw(base64url) 메일을 머리글과 본문으로 나눈다.
function parseRaw(raw) {
  const text = Buffer.from(raw, 'base64url').toString('utf8');
  const [head, body] = text.split('\r\n\r\n');
  return { head, body: Buffer.from(body.replace(/\r\n/g, ''), 'base64').toString('utf8') };
}

// RFC 2047 encoded-word 를 풀어서 읽는다.
const decodeWords = (s) =>
  s.replace(/\r\n /g, ' ').replace(/=\?UTF-8\?B\?([^?]*)\?=(?:\s+(?==\?))?/g, (_, b) => Buffer.from(b, 'base64').toString('utf8'));

function useAccount(name, t) {
  auth.setAccount(name);
  t.after(() => auth.setAccount(auth.DEFAULT_ACCOUNT));
}

test('mime: 한글 제목과 이름은 RFC 2047, 본문은 UTF-8 base64', () => {
  const msg = mime.buildMessage({
    to: ['홍길동 <hong@example.com>', 'b@example.com'],
    cc: ['"Kim, A" <a@example.com>'],
    subject: '회의 안건 (12월)',
    body: '안녕하세요.\n내일 뵙겠습니다.',
  });
  const [head, body] = msg.split('\r\n\r\n');
  assert.match(head, /^To: =\?UTF-8\?B\?[A-Za-z0-9+/=]+\?= <hong@example\.com>,\r\n b@example\.com\r\n/);
  assert.match(head, /\r\nCc: "Kim, A" <a@example\.com>\r\n/);
  assert.match(head, /\r\nContent-Type: text\/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64$/);
  assert.equal(decodeWords(head.match(/Subject: (.*)/)[1]), '회의 안건 (12월)');
  assert.equal(decodeWords(head.match(/To: (.*?) </)[1]), '홍길동');
  assert.equal(Buffer.from(body, 'base64').toString('utf8'), '안녕하세요.\r\n내일 뵙겠습니다.');
  assert.ok(head.split('\r\n').every((l) => l.length <= 78));
});

test('mime: 긴 한글 제목은 75자 넘지 않는 단어로 나누고 글자를 자르지 않는다', () => {
  const subject = '아주 긴 제목입니다 '.repeat(12).trim();
  const enc = mime.encodeHeader(subject);
  for (const w of enc.split('\r\n ')) assert.ok(w.length <= 75, w);
  assert.equal(decodeWords(enc).replace(/ /g, ''), subject.replace(/ /g, ''));
  assert.equal(enc.split('\r\n ').map((w) => Buffer.from(w.slice(10, -2), 'base64').toString('utf8')).join(''), subject);
  assert.equal(mime.encodeHeader('Hello'), 'Hello');
});

test('mime: 머리글 줄바꿈과 틀린 주소는 막는다', () => {
  assert.throws(() => mime.buildMessage({ to: ['a@example.com'], subject: 'x\r\nBcc: evil@example.com' }), /제목 에 줄바꿈/);
  assert.throws(() => mime.addressList(['a@example.com\nBcc: evil@example.com']), /줄바꿈/);
  assert.throws(() => mime.encodeAddress('홍길동'), /메일 주소가 올바르지 않습니다/);
  assert.throws(() => mime.buildMessage({ to: [], subject: 'x' }), /받는 사람/);
  assert.deepEqual(mime.addressList(['a@x.com, "Kim, B" <b@x.com>', 'c@x.com']), ['a@x.com', '"Kim, B" <b@x.com>', 'c@x.com']);
});

test('send: --yes 가 없으면 미리 보기만 하고 보내지 않는다', async () => {
  const calls = fakeGmail();
  const text = await run(() => c.cmdSend([], { to: ['홍길동 <hong@example.com>'], subject: '회의' }), { stdin: '본문입니다\n' });
  assert.equal(calls.length, 0);
  assert.equal(text, '받는 사람: 홍길동 <hong@example.com>\n제목: 회의\n\n본문입니다\n\n미리 보기만 했습니다. 보내려면 --yes 를 붙이세요.\n');
});

test('send --yes --dry-run: 보내지 않는다', async () => {
  const calls = fakeGmail();
  const text = await run(() => c.cmdSend([], { to: ['a@example.com'], subject: 's', yes: true, 'dry-run': true, json: true }), { stdin: 'b' });
  assert.equal(calls.length, 0);
  assert.deepEqual(JSON.parse(text), { sent: false, dryRun: true, to: ['a@example.com'], cc: [], subject: 's', text: 'b' });
});

test('send --yes: messages.send 에 MIME 메일을 raw 로 보낸다', async () => {
  const calls = fakeGmail();
  const text = await run(() => c.cmdSend([], {
    to: ['홍길동 <hong@example.com>'], cc: ['b@example.com'], subject: '안녕하세요', yes: true,
  }), { stdin: '한글 본문\n둘째 줄' });
  assert.equal(text, '보냈습니다 #sent1\n');
  const [p] = posts(calls);
  assert.equal(p.method, 'POST');
  assert.equal(p.path, '/messages/send');
  const { head, body } = parseRaw(p.body.raw);
  assert.equal(decodeWords(head.match(/^Subject: (.*)$/m)[1]), '안녕하세요');
  assert.match(head, /^Cc: b@example\.com$/m);
  assert.equal(body, '한글 본문\r\n둘째 줄');
});

test('send: --to, --subject 가 없거나 본문을 인자로 주면 알린다', async () => {
  const calls = fakeGmail();
  await assert.rejects(run(() => c.cmdSend([], { subject: 's', yes: true })), /받는 사람\(--to\)/);
  await assert.rejects(run(() => c.cmdSend([], { to: ['a@example.com'], yes: true })), /제목\(--subject\)/);
  await assert.rejects(run(() => c.cmdSend(['본문'], { to: ['a@example.com'], subject: 's' })), /표준 입력/);
  assert.equal(calls.length, 0);
});

test('draft create: 임시 보관함에 넣고, --dry-run 이면 넣지 않는다', async () => {
  let calls = fakeGmail();
  const text = await run(() => c.cmdDraft(['create'], { to: ['a@example.com'], subject: '초안' }), { stdin: '내용' });
  assert.equal(text, '임시 보관함에 넣었습니다 #r-2\n보내기: gmail draft send r-2 --yes\n');
  const [p] = posts(calls);
  assert.equal(p.path, '/drafts');
  assert.equal(parseRaw(p.body.message.raw).body, '내용');

  calls = fakeGmail();
  const dry = await run(() => c.cmdDraft(['create'], { to: ['a@example.com'], subject: '초안', 'dry-run': true }), { stdin: '내용' });
  assert.equal(calls.length, 0);
  assert.match(dry, /--dry-run 이라 임시 보관함에 넣지 않았습니다/);
});

test('draft send: --yes 가 없으면 초안을 미리 보기만, --yes 면 drafts.send', async () => {
  let calls = fakeGmail();
  const text = await run(() => c.cmdDraft(['send', 'r-1'], {}));
  assert.equal(text, '받는 사람: "Kim, A" <a@example.com>, b@example.com\n제목: 초안 제목\n\n초안 본문\n\n미리 보기만 했습니다. 보내려면 --yes 를 붙이세요.\n');
  assert.equal(posts(calls).length, 0);

  calls = fakeGmail();
  assert.equal(await run(() => c.cmdDraft(['send', '#r-1'], { yes: true })), '보냈습니다 #m9\n');
  assert.deepEqual(posts(calls).map((x) => [x.path, x.body]), [['/drafts/send', { id: 'r-1' }]]);

  calls = fakeGmail();
  await run(() => c.cmdDraft(['send', 'r-1'], { yes: true, 'dry-run': true }));
  assert.equal(posts(calls).length, 0);
  await assert.rejects(c.cmdDraft(['delete', 'r-1'], {}), /사용법/);
});

test('label, read, unread, archive: messages.modify 로 라벨을 바꾼다', async () => {
  const cases = [
    [() => c.cmdLabel(['add', 'm1', '프로젝트'], {}), { addLabelIds: ['Label_7'], removeLabelIds: [] }, '#m1 라벨 프로젝트 붙였습니다.\n'],
    [() => c.cmdLabel(['remove', 'm1', 'inbox'], {}), { addLabelIds: [], removeLabelIds: ['INBOX'] }, '#m1 라벨 inbox 뗐습니다.\n'],
    [() => c.cmdRead(['#m1'], {}), { addLabelIds: [], removeLabelIds: ['UNREAD'] }, '#m1 읽음으로 표시했습니다.\n'],
    [() => c.cmdUnread(['m1'], {}), { addLabelIds: ['UNREAD'], removeLabelIds: [] }, '#m1 안 읽음으로 표시했습니다.\n'],
    [() => c.cmdArchive(['m1'], {}), { addLabelIds: [], removeLabelIds: ['INBOX'] }, '#m1 보관했습니다 (받은편지함에서 뺌).\n'],
  ];
  for (const [fn, body, out] of cases) {
    const calls = fakeGmail();
    assert.equal(await run(fn), out);
    assert.deepEqual(posts(calls).map((x) => [x.path, x.body]), [['/messages/m1/modify', body]]);
  }
});

test('trash: messages.trash 로 휴지통에 옮긴다 (영구 삭제 아님)', async () => {
  const calls = fakeGmail();
  assert.equal(await run(() => c.cmdTrash(['m1'], {})), '#m1 휴지통으로 옮겼습니다.\n');
  assert.deepEqual(posts(calls).map((x) => x.path), ['/messages/m1/trash']);
});

test('--dry-run: label, read, unread, archive, trash 모두 바꾸지 않는다', async () => {
  const calls = fakeGmail();
  const dry = { 'dry-run': true };
  const text = await run(async () => {
    await c.cmdLabel(['add', 'm1', '프로젝트'], dry);
    await c.cmdRead(['m1'], dry);
    await c.cmdUnread(['m1'], dry);
    await c.cmdArchive(['m1'], dry);
    await c.cmdTrash(['m1'], dry);
  });
  assert.equal(posts(calls).length, 0);
  assert.equal(text,
    '--dry-run 이라 바꾸지 않았습니다: #m1 라벨 프로젝트 붙이기\n' +
    '--dry-run 이라 바꾸지 않았습니다: #m1 읽음으로 표시\n' +
    '--dry-run 이라 바꾸지 않았습니다: #m1 안 읽음으로 표시\n' +
    '--dry-run 이라 바꾸지 않았습니다: #m1 보관 (받은편지함에서 빼기)\n' +
    '--dry-run 이라 옮기지 않았습니다: #m1 휴지통으로 옮기기\n');
});

test('label: 없는 라벨이나 all 은 알리고, 인자 수가 틀리면 사용법', async () => {
  const calls = fakeGmail();
  await assert.rejects(c.cmdLabel(['add', 'm1', '없음'], {}), /라벨을 찾지 못했습니다/);
  await assert.rejects(c.cmdLabel(['add', 'm1', 'all'], {}), /라벨 이름을 주세요/);
  await assert.rejects(c.cmdLabel(['add', 'm1'], {}), /사용법: gmail label add\|remove/);
  await assert.rejects(c.cmdRead([], {}), /사용법: gmail read <id>/);
  assert.equal(posts(calls).length, 0);
});

const WRITE_MSG = (name) =>
  `쓰기 권한이 없습니다. \`gmail auth --logout --account ${name}\` 뒤 \`gmail auth --account ${name}\` 로 다시 로그인하세요. ` +
  "권한 화면에서 'Gmail 이메일 읽기, 작성, 보내기'(gmail.modify) 체크박스를 켜세요.";

test('0.4.0 전 토큰(gmail.readonly): 쓰기 명령은 API를 부르지 않고 알리고, 읽기 명령은 돈다', async (t) => {
  useAccount('ro', t);
  const calls = fakeGmail();
  const writes = [
    () => c.cmdSend([], { to: ['a@example.com'], subject: 's', yes: true }),
    () => c.cmdSend([], { to: ['a@example.com'], subject: 's', 'dry-run': true }),
    () => c.cmdDraft(['create'], { to: ['a@example.com'], subject: 's' }),
    () => c.cmdDraft(['send', 'r-1'], { yes: true }),
    () => c.cmdLabel(['add', 'm1', '프로젝트'], {}),
    () => c.cmdRead(['m1'], {}),
    () => c.cmdUnread(['m1'], {}),
    () => c.cmdArchive(['m1'], {}),
    () => c.cmdTrash(['m1'], {}),
  ];
  for (const fn of writes) await assert.rejects(run(fn), (e) => e.message === WRITE_MSG('ro'));
  assert.equal(calls.length, 0);

  assert.deepEqual(await c.resolveLabel('프로젝트'), ['Label_7']);
  assert.deepEqual(calls.map((x) => [x.method, x.path]), [['GET', '/labels']]);
});

test('받은 권한을 모르는 토큰: 쓰기 API가 권한 부족 403 을 주면 쓰기 권한 안내', async (t) => {
  useAccount('old', t);
  const calls = fakeGmail({ status: 403 });
  await assert.rejects(run(() => c.cmdRead(['m1'], {})), (e) => e.status === 403 && e.message === WRITE_MSG('old'));
  assert.deepEqual(posts(calls).map((x) => x.path), ['/messages/m1/modify']);
});

test('CLI: read 는 더 이상 show 의 별칭이 아니고, 쓰기 명령은 도움말에 있다', () => {
  const bin = fileURLToPath(new URL('../bin/gmail.js', import.meta.url));
  const help = spawnSync(process.execPath, [bin, '--help'], { env: { ...process.env, XDG_CONFIG_HOME: home }, encoding: 'utf8' });
  for (const cmd of ['gmail send', 'gmail draft create', 'gmail draft send', 'gmail label add|remove', 'gmail read <id>', 'gmail archive', 'gmail trash', '--dry-run']) {
    assert.ok(help.stdout.includes(cmd), cmd);
  }
  // 터미널이 아닌 빈 표준 입력, readonly 계정: 읽음 표시로 해석되어 쓰기 권한 안내가 나온다 (fetch 전에 멈춘다).
  const r = spawnSync(process.execPath, [bin, '-a', 'ro', 'read', 'm1'], { env: { ...process.env, XDG_CONFIG_HOME: home }, encoding: 'utf8', input: '' });
  assert.equal(r.status, 1);
  assert.equal(r.stderr, `gmail: ${WRITE_MSG('ro')}\n`);
});
