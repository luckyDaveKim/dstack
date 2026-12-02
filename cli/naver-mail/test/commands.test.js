import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeServer } from './fake-server.js';

// CONFIG_DIR 은 auth.js 를 불러올 때 정해지므로 환경변수를 먼저 바꾸고 불러온다.
const home = await mkdtemp(join(tmpdir(), 'naver-mail-test-'));
process.env.XDG_CONFIG_HOME = home;
process.env.NAVER_MAIL_USER = 'me';
process.env.NAVER_MAIL_PASSWORD = 'pw';
process.env.TZ = 'Asia/Seoul';
const imap = await import('../src/imap.js');
const c = await import('../src/commands.js');

test.after(() => rm(home, { recursive: true, force: true }));

let server;
imap.setConnector(async () => {
  server = new FakeServer();
  return server;
});

// 명령을 돌리고 stdout 에 찍힌 줄을 돌려준다.
async function run(fn, pos, opts = {}) {
  const lines = [];
  const write = process.stdout.write;
  // 테스트 러너도 stdout 에 Buffer 를 쓰므로 문자열만 모은다.
  process.stdout.write = function (s, ...rest) {
    if (typeof s !== 'string') return write.call(this, s, ...rest);
    lines.push(...s.replace(/\n$/, '').split('\n'));
    return true;
  };
  try {
    await fn(pos, opts);
  } finally {
    process.stdout.write = write;
  }
  return lines;
}

const sent = () => server.commands.map((s) => s.replace(/^\S+ /, ''));

test('list: 새 메일부터, 날짜별로 묶어 찍는다', async () => {
  assert.deepEqual(await run(c.cmdList, [], {}), [
    '2026-12-01 화',
    '14:30 홍길동: 회의 자료 안읽음',
    '2026-11-30 월',
    '09:05 news@example.com: Weekly news',
    '2026-11-29 일',
    '08:00 old@example.com: old',
  ]);
});

test('list: 읽기 전용으로 열고 BODY.PEEK 로만 읽는다', async () => {
  await run(c.cmdList, [], { limit: '2', ids: true });
  const cmds = sent();
  assert.ok(cmds.includes('EXAMINE "INBOX"'));
  assert.ok(cmds.some((s) => s.startsWith('UID FETCH 2,3 (UID FLAGS INTERNALDATE BODY.PEEK[HEADER.FIELDS')), cmds.join('\n'));
  assert.ok(!cmds.some((s) => /^(SELECT|STORE|UID STORE|EXPUNGE)/.test(s)));
});

test('list: --limit, --ids, -q', async () => {
  assert.deepEqual(await run(c.cmdList, [], { limit: '1', ids: true }), ['2026-12-01 화', '14:30 홍길동: 회의 자료 안읽음 #3']);
  assert.deepEqual(await run(c.cmdList, [], { query: '회의' }), ['2026-12-01 화', '14:30 홍길동: 회의 자료 안읽음']);
  assert.deepEqual(await run(c.cmdList, [], { query: 'zzz' }), ['메일 없음']);
  await assert.rejects(run(c.cmdList, [], { limit: '0' }), /--limit/);
  await assert.rejects(run(c.cmdList, ['회의'], {}), /-q/);
});

test('list --json: 필요한 필드만 한 줄로', async () => {
  const lines = await run(c.cmdList, [], { json: true, limit: '2' });
  assert.equal(lines.length, 1);
  assert.deepEqual(JSON.parse(lines[0]), [
    { uid: 3, date: '2026-12-01T14:30:00+09:00', from: '홍길동 <hong@naver.com>', subject: '회의 자료', unread: true, mailbox: 'INBOX' },
    { uid: 2, date: '2026-11-30T09:05:00+09:00', from: 'news@example.com', subject: 'Weekly news', mailbox: 'INBOX' },
  ]);
});

test('show: 머리와 본문', async () => {
  assert.deepEqual(await run(c.cmdShow, ['3'], {}), [
    '2026-12-01 14:30 홍길동: 회의 자료 안읽음 #3',
    '보낸 사람: 홍길동 <hong@naver.com>',
    '받는 사람: me@naver.com',
    '',
    '안녕하세요.',
    '자료 보냅니다.',
  ]);
  assert.ok(sent().some((s) => s === 'UID FETCH 3 (UID FLAGS INTERNALDATE BODY.PEEK[])'));
  assert.deepEqual((await run(c.cmdShow, ['2'], {})).slice(-2), ['Hello', 'world']);
});

test('show --json, --raw', async () => {
  const [line] = await run(c.cmdShow, ['3'], { json: true });
  assert.deepEqual(JSON.parse(line), {
    uid: 3,
    date: '2026-12-01T14:30:00+09:00',
    from: '홍길동 <hong@naver.com>',
    subject: '회의 자료',
    unread: true,
    mailbox: 'INBOX',
    to: 'me@naver.com',
    text: '안녕하세요.\n자료 보냅니다.',
  });
  const raw = JSON.parse((await run(c.cmdShow, ['2'], { json: true, raw: true })).join('\n'));
  assert.equal(raw.html, '<p>Hello<br>world</p>\r\n');
  assert.equal(raw.headers.subject, 'Weekly news');
});

test('show: 없는 uid, 잘못된 uid', async () => {
  await assert.rejects(run(c.cmdShow, ['99'], {}), /메일을 찾지 못했습니다: 99/);
  await assert.rejects(run(c.cmdShow, ['abc'], {}), /사용법/);
});

test('mailboxes: 열 수 없는 메일함은 빼고, 한글 이름은 풀어서', async () => {
  assert.deepEqual(await run(c.cmdMailboxes, [], {}), ['INBOX', 'Sent Messages', '업무']);
  assert.deepEqual(JSON.parse((await run(c.cmdMailboxes, [], { json: true }))[0]), [
    { name: 'INBOX' }, { name: 'Sent Messages' }, { name: '업무' },
  ]);
});

test('-m: 다른 메일함', async () => {
  assert.deepEqual(await run(c.cmdList, [], { mailbox: '업무' }), ['메일 없음']);
  assert.ok(sent().includes('EXAMINE "&xcW7NA-"'));
});
