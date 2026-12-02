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
    { id: '1700000000-3', uid: 3, date: '2026-12-01T14:30:00+09:00', from: '홍길동 <hong@naver.com>', subject: '회의 자료', unread: true, mailbox: 'INBOX', box: 'INBOX' },
    { id: '1700000000-2', uid: 2, date: '2026-11-30T09:05:00+09:00', from: 'news@example.com', subject: 'Weekly news', mailbox: 'INBOX', box: 'INBOX' },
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
    id: '1700000000-3',
    uid: 3,
    date: '2026-12-01T14:30:00+09:00',
    from: '홍길동 <hong@naver.com>',
    subject: '회의 자료',
    unread: true,
    mailbox: 'INBOX',
    box: 'INBOX',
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

test('list --since: SEARCH SINCE 는 하루 넉넉히, 시각은 INTERNALDATE 로 다시 거른다', async () => {
  assert.deepEqual(await run(c.cmdList, [], { since: '2026-11-30T09:00', ids: true }), [
    '2026-12-01 화',
    '14:30 홍길동: 회의 자료 안읽음 #3',
    '2026-11-30 월',
    '09:05 news@example.com: Weekly news #2',
  ]);
  const cmds = sent();
  assert.ok(cmds.includes('UID SEARCH SINCE 29-Nov-2026'), cmds.join('\n'));
  assert.ok(cmds.includes('UID FETCH 1,2,3 (UID INTERNALDATE)'), cmds.join('\n'));
  assert.deepEqual(await run(c.cmdList, [], { since: '2026-12-01T14:31:00+09:00' }), ['메일 없음']);
  assert.deepEqual(await run(c.cmdList, [], { since: '2026-11-30', query: '회의' }), ['2026-12-01 화', '14:30 홍길동: 회의 자료 안읽음']);
  await assert.rejects(run(c.cmdList, [], { since: '어제' }), /--since/);
});

test('list --since --body --json: 다른 프로그램이 모을 모양 (show --json 과 같다)', async () => {
  const [line] = await run(c.cmdList, [], { since: '2026-11-30T00:00:00Z', body: true, json: true });
  const rows = JSON.parse(line);
  const cmds = sent();
  assert.ok(cmds.includes('UID FETCH 2,3 (UID FLAGS INTERNALDATE BODY.PEEK[])'), cmds.join('\n'));
  assert.ok(!cmds.some((s) => /^(SELECT|STORE|UID STORE|EXPUNGE|COPY|MOVE)/.test(s) || /FETCH.*\bBODY\[/.test(s)));
  assert.deepEqual(rows.map((m) => m.id), ['1700000000-3', '1700000000-2']);
  assert.deepEqual(rows[0], JSON.parse((await run(c.cmdShow, ['1700000000-3'], { json: true }))[0]));
  assert.equal(rows[0].box, 'INBOX');
  assert.equal(rows[0].to, 'me@naver.com');
  assert.equal(rows[0].text, '안녕하세요.\n자료 보냅니다.');
  assert.equal(rows[1].text, 'Hello\nworld'); // text/plain 이 없으면 HTML 을 글자로
});

test('list --body: 줄마다 아래에 본문', async () => {
  assert.deepEqual(await run(c.cmdList, [], { body: true, limit: '1' }), [
    '2026-12-01 화', '14:30 홍길동: 회의 자료 안읽음', '안녕하세요.', '자료 보냅니다.', '',
  ]);
});

test('show: uid, #uid, <UIDVALIDITY>-<UID> 를 모두 받고, UIDVALIDITY 가 다르면 알린다', async () => {
  const first = await run(c.cmdShow, ['3'], {});
  assert.deepEqual(await run(c.cmdShow, ['#3'], {}), first);
  assert.deepEqual(await run(c.cmdShow, ['1700000000-3'], {}), first);
  await assert.rejects(run(c.cmdShow, ['1699999999-3'], {}), /INBOX 메일함의 id가 아닙니다.*UIDVALIDITY는 1700000000/);
  await assert.rejects(run(c.cmdShow, ['1700000000-3'], { mailbox: '업무' }), /업무 메일함의 id가 아닙니다/);
  await assert.rejects(run(c.cmdShow, ['1700000000-99'], {}), /메일을 찾지 못했습니다: 1700000000-99/);
  await assert.rejects(run(c.cmdShow, ['3-'], {}), /사용법/);
});

test('parseMailId, parseInternalDate', () => {
  assert.deepEqual(c.parseMailId('12'), { uid: 12 });
  assert.deepEqual(c.parseMailId('#1700000000-12'), { uidValidity: '1700000000', uid: 12 });
  assert.equal(c.parseMailId('x'), null);
  assert.equal(imap.parseInternalDate('01-Dec-2026 14:30:00 +0900').toISOString(), '2026-12-01T05:30:00.000Z');
  assert.equal(imap.parseInternalDate(' 1-Dec-2026 00:00:00 -0130').toISOString(), '2026-12-01T01:30:00.000Z');
  assert.equal(imap.parseInternalDate('nope'), undefined);
});
