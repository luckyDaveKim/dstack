import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeServer, MAILBOXES, MESSAGES } from './fake-server.js';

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
let serverOptions = {};
imap.setConnector(async () => {
  server = new FakeServer(serverOptions);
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
  // 머리와 BODYSTRUCTURE 를 먼저 읽고, 본문 파트만 따로 읽는다. 원문 전체(BODY.PEEK[])는 읽지 않는다.
  assert.deepEqual(sent().filter((s) => s.startsWith('UID FETCH')), [
    'UID FETCH 3 (UID FLAGS INTERNALDATE BODYSTRUCTURE BODY.PEEK[HEADER])',
    'UID FETCH 3 (UID BODY.PEEK[TEXT])',
  ]);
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

test('show: 서버가 BODYSTRUCTURE 를 주지 않으면 원문 전체를 읽는다', async () => {
  serverOptions = { structure: false };
  try {
    assert.deepEqual((await run(c.cmdShow, ['3'], {})).slice(-2), ['안녕하세요.', '자료 보냅니다.']);
    assert.ok(sent().includes('UID FETCH 3 (UID FLAGS INTERNALDATE BODY.PEEK[])'), sent().join('\n'));
  } finally {
    serverOptions = {};
  }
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
  assert.ok(cmds.includes('UID FETCH 2,3 (UID FLAGS INTERNALDATE BODYSTRUCTURE BODY.PEEK[HEADER])'), cmds.join('\n'));
  // 둘 다 multipart 가 아니라 본문 section 이 TEXT 로 같아서 한 번에 읽는다.
  assert.ok(cmds.includes('UID FETCH 2,3 (UID BODY.PEEK[TEXT])'), cmds.join('\n'));
  assert.ok(!cmds.some((s) => s.includes('BODY.PEEK[]')), cmds.join('\n'));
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

// ---------- -m all ----------

const SPAM = imap.encodeMailbox('스팸메일함');
const mail = (uid, internal, from, subject, flags = []) => ({
  uid,
  flags,
  internal,
  raw: `From: ${from}\r\nSubject: ${subject}\r\nDate: ${internal}\r\n\r\nbody ${uid}\r\n`,
});
const ALL_OPTIONS = {
  mailboxes: [
    ...MAILBOXES,
    ['\\HasNoChildren \\Junk', 'Junk'],
    ['\\HasNoChildren', 'Deleted Messages'],
    ['\\HasNoChildren', SPAM],
  ],
  messages: {
    ...MESSAGES,
    'Sent Messages': [mail(7, '30-Nov-2026 20:00:00 +0900', 'me@naver.com', 'reply', ['\\Seen'])],
    '&xcW7NA-': [mail(5, '02-Dec-2026 10:00:00 +0900', 'boss@example.com', 'memo')],
    Junk: [mail(9, '03-Dec-2026 10:00:00 +0900', 'spam@example.com', 'junk')],
    'Deleted Messages': [mail(4, '03-Dec-2026 11:00:00 +0900', 'old@example.com', 'deleted')],
    [SPAM]: [mail(6, '03-Dec-2026 12:00:00 +0900', 'spam@example.com', 'spam')],
  },
  uidValidity: {
    INBOX: '1700000000',
    'Sent Messages': '1700000001',
    '&xcW7NA-': '1700000099',
    Junk: '1700000002',
    'Deleted Messages': '1700000003',
    [SPAM]: '1700000004',
  },
};

async function withAll(fn) {
  serverOptions = ALL_OPTIONS;
  try {
    await fn();
  } finally {
    serverOptions = {};
  }
}

test('allMailboxes: 열 수 없는 메일함과 스팸, 휴지통(표시나 이름)을 뺀다', () => {
  const boxes = [
    { name: 'INBOX', flags: ['\\HasNoChildren'] },
    { name: 'Sent Messages', flags: ['\\Sent'] },
    { name: '[Gmail]', flags: ['\\Noselect'] },
    { name: '받은 스팸', flags: ['\\Junk'] },
    { name: '버린 메일', flags: ['\\Trash'] },
    { name: 'Deleted Messages', flags: [] },
    { name: 'Junk', flags: [] },
    { name: '스팸메일함', flags: [] },
    { name: '휴지통', flags: [] },
    { name: '업무', flags: [] },
  ];
  assert.deepEqual(c.allMailboxes(boxes), ['INBOX', 'Sent Messages', '업무']);
  assert.ok(c.isAllMailbox('all') && c.isAllMailbox('ALL') && !c.isAllMailbox('INBOX') && !c.isAllMailbox(undefined));
});

test('list -m all: 스팸, 휴지통을 뺀 모든 메일함을 받은 시각 최신순으로, 줄마다 [메일함]', () => withAll(async () => {
  assert.deepEqual(await run(c.cmdList, [], { mailbox: 'all' }), [
    '2026-12-02 수',
    '10:00 boss@example.com: memo 안읽음 [업무]',
    '2026-12-01 화',
    '14:30 홍길동: 회의 자료 안읽음 [INBOX]',
    '2026-11-30 월',
    '20:00 me@naver.com: reply [Sent Messages]',
    '09:05 news@example.com: Weekly news [INBOX]',
    '2026-11-29 일',
    '08:00 old@example.com: old [INBOX]',
  ]);
  const examined = sent().filter((s) => s.startsWith('EXAMINE'));
  assert.ok(examined.includes('EXAMINE "&xcW7NA-"'), examined.join('\n'));
  assert.ok(!examined.some((s) => /Junk|Deleted|Gmail/.test(s) || s.includes(SPAM)), examined.join('\n'));
  assert.ok(!sent().some((s) => /^(SELECT|STORE|UID STORE|EXPUNGE|COPY|MOVE)/.test(s) || /FETCH.*\bBODY\[/.test(s)));
}));

test('list -m all: -n 은 모두 합친 개수, --json 의 box 는 진짜 메일함, 대소문자 무시', () => withAll(async () => {
  assert.deepEqual(await run(c.cmdList, [], { mailbox: 'ALL', limit: '2', ids: true }), [
    '2026-12-02 수',
    '10:00 boss@example.com: memo 안읽음 [업무] #5',
    '2026-12-01 화',
    '14:30 홍길동: 회의 자료 안읽음 [INBOX] #3',
  ]);
  const rows = JSON.parse((await run(c.cmdList, [], { mailbox: 'all', limit: '3', json: true }))[0]);
  assert.deepEqual(rows.map((m) => [m.id, m.mailbox, m.box]), [
    ['1700000099-5', '업무', '업무'],
    ['1700000000-3', 'INBOX', 'INBOX'],
    ['1700000001-7', 'Sent Messages', 'Sent Messages'],
  ]);
}));

test('list -m all --since --body: 받은 시각으로 거르고 본문까지', () => withAll(async () => {
  const rows = JSON.parse((await run(c.cmdList, [], { mailbox: 'all', since: '2026-11-30T12:00', body: true, json: true }))[0]);
  assert.deepEqual(rows.map((m) => m.id), ['1700000099-5', '1700000000-3', '1700000001-7']);
  assert.equal(rows[0].text, 'body 5');
  assert.equal(rows[0].box, '업무');
}));

test('NAVER_MAIL_MAILBOX=all 도 모든 메일함', () => withAll(async () => {
  process.env.NAVER_MAIL_MAILBOX = 'all';
  try {
    const rows = JSON.parse((await run(c.cmdList, [], { json: true }))[0]);
    assert.deepEqual(rows.map((m) => m.box), ['업무', 'INBOX', 'Sent Messages', 'INBOX', 'INBOX']);
  } finally {
    delete process.env.NAVER_MAIL_MAILBOX;
  }
}));

test('show -m all: id 의 UIDVALIDITY 로 메일함을 찾고, uid 만 주면 알린다', () => withAll(async () => {
  const [line] = await run(c.cmdShow, ['1700000099-5'], { mailbox: 'all', json: true });
  assert.deepEqual(JSON.parse(line), JSON.parse((await run(c.cmdShow, ['5'], { mailbox: '업무', json: true }))[0]));
  assert.equal(JSON.parse(line).box, '업무');
  await assert.rejects(run(c.cmdShow, ['5'], { mailbox: 'all' }), /-m all 에서는 uid 만으로/);
  await assert.rejects(run(c.cmdShow, ['1700000002-9'], { mailbox: 'all' }), /메일을 찾지 못했습니다: 1700000002-9/);
  await assert.rejects(run(c.cmdShow, ['1700000099-99'], { mailbox: 'all' }), /메일을 찾지 못했습니다/);
}));

// ---------- attachment ----------

const PDF = Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\nfake pdf\n%%EOF\n', 'latin1');
const part = (headers, body) => `${headers.join('\r\n')}\r\n\r\n${body}\r\n`;
const ATTACH_RAW =
  'From: hotel@example.com\r\n' +
  'To: me@naver.com\r\n' +
  'Subject: hotel\r\n' +
  'Date: Fri, 4 Dec 2026 10:00:00 +0900\r\n' +
  'Content-Type: multipart/mixed; boundary="b1"\r\n' +
  '\r\n' +
  '--b1\r\n' +
  part(['Content-Type: text/plain; charset=utf-8'], 'see attached') +
  '--b1\r\n' +
  part([
    'Content-Type: application/pdf; name="=?UTF-8?B?7JiI7JW97ZmV7J247IScLnBkZg==?="',
    "Content-Disposition: attachment; filename*=UTF-8''%EC%98%88%EC%95%BD%ED%99%95%EC%9D%B8%EC%84%9C.pdf",
    'Content-Transfer-Encoding: base64',
  ], PDF.toString('base64')) +
  '--b1\r\n' +
  part(['Content-Type: application/x-sh', 'Content-Disposition: attachment; filename="../../evil.sh"'], 'echo hi') +
  '--b1\r\n' +
  part(['Content-Type: text/plain', 'Content-Disposition: attachment; filename="/etc/.bashrc"'], 'alias x=y') +
  '--b1--\r\n';
const ATTACH_OPTIONS = {
  messages: {
    ...MESSAGES,
    INBOX: [...MESSAGES.INBOX, { uid: 8, flags: [], internal: '04-Dec-2026 10:00:00 +0900', raw: ATTACH_RAW }],
  },
};

async function withAttach(fn) {
  serverOptions = ATTACH_OPTIONS;
  const dir = await mkdtemp(join(tmpdir(), 'naver-mail-out-'));
  try {
    await fn(dir);
  } finally {
    serverOptions = {};
    await rm(dir, { recursive: true, force: true });
  }
}

const noWrites = () =>
  !sent().some((s) => /^(SELECT|STORE|UID STORE|EXPUNGE|COPY|MOVE|APPEND)/.test(s) || /FETCH.*\bBODY\[/.test(s));

test('attachment: --name 없이 부르면 목록만 찍고 저장하지 않는다', () => withAttach(async (dir) => {
  const cwd = process.cwd();
  process.chdir(dir);
  try {
    assert.deepEqual(await run(c.cmdAttachment, ['8'], {}), [
      `예약확인서.pdf (${PDF.length}B) application/pdf`,
      '../../evil.sh (7B) application/x-sh',
      '/etc/.bashrc (9B) text/plain',
    ]);
    assert.deepEqual(JSON.parse((await run(c.cmdAttachment, ['1700000000-8'], { json: true }))[0]), [
      { name: '예약확인서.pdf', size: PDF.length, type: 'application/pdf' },
      { name: '../../evil.sh', size: 7, type: 'application/x-sh' },
      { name: '/etc/.bashrc', size: 9, type: 'text/plain' },
    ]);
    assert.deepEqual(await readdir(dir), []);
  } finally {
    process.chdir(cwd);
  }
  assert.ok(sent().includes('UID FETCH 8 (UID FLAGS INTERNALDATE BODY.PEEK[])'), sent().join('\n'));
  assert.ok(noWrites(), sent().join('\n'));
  assert.deepEqual(await run(c.cmdAttachment, ['3'], {}), ['첨부 없음']);
  assert.deepEqual(JSON.parse((await run(c.cmdAttachment, ['3'], { json: true }))[0]), []);
}));

test('attachment --name -o: 그 파일 하나를 저장하고 절대 경로를 찍는다', () => withAttach(async (dir) => {
  const out = join(dir, 'new', 'sub');
  const [path] = await run(c.cmdAttachment, ['8'], { name: '예약확인서.pdf', out });
  assert.equal(path, join(out, '예약확인서.pdf'));
  assert.deepEqual(await readFile(path), PDF);
  assert.equal((await stat(path)).mode & 0o111, 0);
  assert.deepEqual(await readdir(out), ['예약확인서.pdf']);
  assert.ok(noWrites(), sent().join('\n'));
}));

test('attachment --name: -o 가 없으면 현재 폴더, 상대 경로 -o 는 절대 경로로', () => withAttach(async (dir) => {
  const cwd = process.cwd();
  process.chdir(dir);
  try {
    const here = process.cwd();
    assert.deepEqual(await run(c.cmdAttachment, ['8'], { name: '예약확인서.pdf' }), [join(here, '예약확인서.pdf')]);
    const [line] = await run(c.cmdAttachment, ['8'], { name: '예약확인서.pdf', out: 'x', json: true });
    assert.deepEqual(JSON.parse(line), {
      name: '예약확인서.pdf', size: PDF.length, type: 'application/pdf', path: join(here, 'x', '예약확인서.pdf'),
    });
  } finally {
    process.chdir(cwd);
  }
}));

test('attachment --name: 경로 조각과 앞의 점을 버리고 -o 폴더 안에만 쓴다', () => withAttach(async (dir) => {
  const out = join(dir, 'a', 'b');
  assert.deepEqual(await run(c.cmdAttachment, ['8'], { name: '../../evil.sh', out }), [join(out, 'evil.sh')]);
  assert.deepEqual(await run(c.cmdAttachment, ['8'], { name: '/etc/.bashrc', out }), [join(out, 'bashrc')]);
  assert.deepEqual((await readdir(out)).sort(), ['bashrc', 'evil.sh']);
  assert.deepEqual(await readdir(join(dir, 'a')), ['b']);
  assert.deepEqual(await readdir(dir), ['a']);
  assert.equal((await stat(join(out, 'evil.sh'))).mode & 0o111, 0);
}));

test('attachment --name: 같은 이름의 파일이나 링크가 있으면 덮어쓰지 않는다', () => withAttach(async (dir) => {
  await writeFile(join(dir, '예약확인서.pdf'), 'mine');
  await assert.rejects(
    run(c.cmdAttachment, ['8'], { name: '예약확인서.pdf', out: dir }),
    /같은 이름의 파일이 이미 있어 저장하지 않았습니다/,
  );
  assert.equal(await readFile(join(dir, '예약확인서.pdf'), 'utf8'), 'mine');
  const target = join(dir, 'target');
  await writeFile(target, 'keep');
  await symlink(target, join(dir, 'evil.sh'));
  await assert.rejects(run(c.cmdAttachment, ['8'], { name: '../../evil.sh', out: dir }), /이미 있어/);
  assert.equal(await readFile(target, 'utf8'), 'keep');
}));

test('attachment: 없는 첨부, 없는 메일, 잘못된 uid, -m all', () => withAttach(async (dir) => {
  await assert.rejects(
    run(c.cmdAttachment, ['8'], { name: 'nope.pdf', out: dir }),
    /첨부를 찾지 못했습니다: nope\.pdf\. 이 메일의 첨부: 예약확인서\.pdf, \.\.\/\.\.\/evil\.sh/,
  );
  await assert.rejects(run(c.cmdAttachment, ['3'], { name: 'x', out: dir }), /이 메일에는 첨부가 없습니다/);
  await assert.rejects(run(c.cmdAttachment, ['99'], {}), /메일을 찾지 못했습니다: 99/);
  await assert.rejects(run(c.cmdAttachment, ['abc'], {}), /사용법: naver-mail attachment/);
  await assert.rejects(run(c.cmdAttachment, ['8'], { mailbox: 'all' }), /-m all 에서는 uid 만으로/);
  assert.deepEqual(await readdir(dir), []);
  const [line] = await run(c.cmdAttachment, ['1700000000-8'], { mailbox: 'all', json: true });
  assert.equal(JSON.parse(line).length, 3);
}));

test('safeFileName', () => {
  assert.equal(c.safeFileName('a.pdf'), 'a.pdf');
  assert.equal(c.safeFileName('../../x.pdf'), 'x.pdf');
  assert.equal(c.safeFileName('..\\..\\x.pdf'), 'x.pdf');
  assert.equal(c.safeFileName('/abs/path/y'), 'y');
  assert.equal(c.safeFileName('C:\\Windows\\z.exe'), 'z.exe');
  assert.equal(c.safeFileName('..'), 'attachment');
  assert.equal(c.safeFileName('dir/'), 'attachment');
  assert.equal(c.safeFileName('.hidden'), 'hidden');
  assert.equal(c.safeFileName('a\nb\x00c.txt'), 'abc.txt');
  assert.equal(c.safeFileName(undefined), 'attachment');
  const long = c.safeFileName(`${'가'.repeat(200)}.pdf`);
  assert.ok(Buffer.byteLength(long) <= 255 && long.endsWith('.pdf'), long);
});

// ---------- 본문 구조: BODYSTRUCTURE 로 고른 본문 파트만 읽기 ----------

const crlfLines = (...l) => l.join('\r\n');
// 76 글자마다 줄을 바꾼 base64 (메일 프로그램이 보내는 모양). 줄바꿈도 octets 에 들어가서 크기 어림이 조금 커진다.
const b64Lines = (buf) => buf.toString('base64').replace(/.{76}(?=.)/g, '$&\r\n');
// 시각은 uid 시 정각 (uid 10 → 10:00)
const mimeMail = (uid, subject, rest) => ({
  uid,
  flags: ['\\Seen'],
  internal: `05-Dec-2026 ${uid}:00:00 +0900`,
  raw: crlfLines(
    'From: sender@example.com',
    'To: me@naver.com',
    `Subject: ${subject}`,
    `Date: Sat, 5 Dec 2026 ${uid}:00:00 +0900`,
    'MIME-Version: 1.0',
    rest,
  ),
});

// 120 바이트. base64 로 160 글자, 76 글자마다 줄을 바꾸면 octets 164, 어림 크기 floor(164 * 3 / 4) = 123
const QUOTE_PDF = Buffer.from(`%PDF-1.4\n${'A'.repeat(104)}\n%%EOF\n`);
// 22 바이트 → base64 32 글자 (octets 32), 어림 크기 24
const TODO_TXT = Buffer.from('1. 할 일\n2. 한 일\n');
// 10 바이트 → base64 16 글자 (octets 16), 어림 크기 12
const DATA_BIN = Buffer.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
// 첨부한 메일 원문 (101 바이트). 7bit 라 크기는 octets 그대로다.
const INNER_EML = crlfLines(
  'From: inner@example.com',
  'Subject: inner',
  'Date: Fri, 4 Dec 2026 09:00:00 +0900',
  '',
  '안쪽 메일 본문',
);

const PART_MAILS = [
  // multipart/alternative: section 1 (text/plain), 2 (text/html)
  mimeMail(10, 'alternative', crlfLines(
    'Content-Type: multipart/alternative; boundary="alt"',
    '',
    '--alt',
    part(['Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64'], Buffer.from('글자 본문입니다.').toString('base64')) +
    '--alt',
    part(['Content-Type: text/html; charset=utf-8'], '<p><b>HTML</b> 본문입니다.</p>') +
    '--alt--',
    '',
  )),
  // multipart/mixed: section 1 (text/plain), 2 (base64 첨부, 이름은 Content-Type 의 name)
  mimeMail(11, 'mixed', crlfLines(
    'Content-Type: multipart/mixed; boundary="mix"',
    '',
    '--mix',
    part(['Content-Type: text/plain; charset=utf-8'], '견적서 보냅니다.') +
    '--mix',
    part([
      `Content-Type: application/pdf; name="=?UTF-8?B?${Buffer.from('견적서.pdf').toString('base64')}?="`,
      'Content-Disposition: attachment',
      'Content-Transfer-Encoding: base64',
    ], b64Lines(QUOTE_PDF)) +
    '--mix--',
    '',
  )),
  // multipart/mixed > multipart/alternative: section 1.1 (text/plain, QP), 1.2 (text/html), 2 (RFC 2231 이름의 text 첨부)
  mimeMail(12, 'nested', crlfLines(
    'Content-Type: multipart/mixed; boundary="outer"',
    '',
    'This is a multi-part message in MIME format.',
    '--outer',
    'Content-Type: multipart/alternative; boundary="inner"',
    '',
    '--inner',
    part(['Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: quoted-printable'],
      '=EC=A3=BC=EA=B0=84 =EB=B3=B4=EA=B3=A0=EC=84=9C=EC=9E=85=EB=8B=88=EB=8B=A4.') + // 주간 보고서입니다.
    '--inner',
    part(['Content-Type: text/html; charset=utf-8'], '<p>주간 보고서입니다.</p>') +
    '--inner--',
    '--outer',
    part([
      'Content-Type: text/plain; charset=utf-8',
      "Content-Disposition: attachment; filename*0*=UTF-8''%EC%A3%BC%EA%B0%84; filename*1*=%EB%B3%B4%EA%B3%A0.txt",
      'Content-Transfer-Encoding: base64',
    ], TODO_TXT.toString('base64')) +
    '--outer--',
    '',
  )),
  // multipart 가 아닌 quoted-printable EUC-KR: section TEXT. 둘째 줄 가운데에 soft line break(=CRLF)가 있다.
  mimeMail(13, 'euc-kr', crlfLines(
    'Content-Type: text/plain; charset=euc-kr',
    'Content-Transfer-Encoding: quoted-printable',
    '',
    '=BE=C8=B3=E7=C7=CF=BC=BC=BF=E4.', // 안녕하세요.
    'EUC-KR =B7=CE =BA=B8=B3=BD =B8=DE=C0=CF=', // EUC-KR 로 보낸 메일입니다.
    '=C0=D4=B4=CF=B4=D9.',
    '',
  )),
  // charset 없이 8bit UTF-8 한글: 서버는 CHARSET US-ASCII 로 알려 주지만 한글이 깨지면 안 된다. section TEXT
  mimeMail(14, 'no charset', crlfLines(
    'Content-Type: text/plain',
    'Content-Transfer-Encoding: 8bit',
    '',
    'charset 없이 보낸 8비트 본문',
    '',
  )),
  // 본문 파트가 없다: base64 첨부와 이름 없는 message/rfc822 (안의 text/plain 은 본문이 아니다). 둘째 FETCH 없음
  mimeMail(15, 'no text', crlfLines(
    'Content-Type: multipart/mixed; boundary="m"',
    '',
    '--m',
    part(['Content-Type: application/octet-stream; name="data.bin"', 'Content-Transfer-Encoding: base64'], DATA_BIN.toString('base64')) +
    '--m',
    part(['Content-Type: message/rfc822'], INNER_EML) +
    '--m--',
    '',
  )),
];
const PART_OPTIONS = { messages: { INBOX: PART_MAILS } };

async function withParts(fn) {
  serverOptions = PART_OPTIONS;
  try {
    await fn();
  } finally {
    serverOptions = {};
  }
}

const fetches = () => sent().filter((s) => s.startsWith('UID FETCH'));
const headerFetch = (set) => `UID FETCH ${set} (UID FLAGS INTERNALDATE BODYSTRUCTURE BODY.PEEK[HEADER])`;
const EML_SIZE = Buffer.byteLength(INNER_EML);

test('show: multipart/alternative 는 text/plain 을 보이고, --raw 에는 html 도 있다', () => withParts(async () => {
  assert.deepEqual(await run(c.cmdShow, ['10'], {}), [
    '2026-12-05 10:00 sender@example.com: alternative #10',
    '보낸 사람: sender@example.com',
    '받는 사람: me@naver.com',
    '',
    '글자 본문입니다.',
  ]);
  assert.deepEqual(fetches(), [headerFetch(10), 'UID FETCH 10 (UID BODY.PEEK[1] BODY.PEEK[2])']);
  const raw = JSON.parse((await run(c.cmdShow, ['10'], { raw: true })).join('\n'));
  assert.equal(raw.text, '글자 본문입니다.');
  assert.equal(raw.html, '<p><b>HTML</b> 본문입니다.</p>');
  assert.equal(raw.headers.subject, 'alternative');
}));

test('show: multipart/mixed 의 base64 첨부는 BODYSTRUCTURE 크기로 어림한다 (attachment 는 정확한 크기)', () => withParts(async () => {
  assert.deepEqual(await run(c.cmdShow, ['11'], {}), [
    '2026-12-05 11:00 sender@example.com: mixed #11',
    '보낸 사람: sender@example.com',
    '받는 사람: me@naver.com',
    '첨부: 견적서.pdf (123B)',
    '',
    '견적서 보냅니다.',
  ]);
  assert.deepEqual(fetches(), [headerFetch(11), 'UID FETCH 11 (UID BODY.PEEK[1])']);
  assert.deepEqual(JSON.parse((await run(c.cmdShow, ['11'], { json: true }))[0]).attachments, [{ name: '견적서.pdf', size: 123 }]);
  // attachment 는 그대로 원문 전체를 읽어 푼 크기를 쓴다.
  assert.deepEqual(JSON.parse((await run(c.cmdAttachment, ['11'], { json: true }))[0]), [
    { name: '견적서.pdf', size: QUOTE_PDF.length, type: 'application/pdf' },
  ]);
  assert.ok(sent().includes('UID FETCH 11 (UID FLAGS INTERNALDATE BODY.PEEK[])'), sent().join('\n'));
}));

test('show: 겹친 multipart 는 1.1, 1.2 를 읽고 RFC 2231 이름의 첨부를 보인다', () => withParts(async () => {
  assert.deepEqual(await run(c.cmdShow, ['12'], {}), [
    '2026-12-05 12:00 sender@example.com: nested #12',
    '보낸 사람: sender@example.com',
    '받는 사람: me@naver.com',
    '첨부: 주간보고.txt (24B)',
    '',
    '주간 보고서입니다.',
  ]);
  assert.deepEqual(fetches(), [headerFetch(12), 'UID FETCH 12 (UID BODY.PEEK[1.1] BODY.PEEK[1.2])']);
  const raw = JSON.parse((await run(c.cmdShow, ['12'], { raw: true })).join('\n'));
  assert.equal(raw.html, '<p>주간 보고서입니다.</p>');
  assert.deepEqual(raw.attachments.map(({ name, type, size }) => ({ name, type, size })), [
    { name: '주간보고.txt', type: 'text/plain', size: 24 },
  ]);
}));

test('show: quoted-printable EUC-KR, charset 없는 8bit UTF-8 (서버는 US-ASCII 라고 한다)', () => withParts(async () => {
  assert.deepEqual((await run(c.cmdShow, ['13'], {})).slice(3), ['', '안녕하세요.', 'EUC-KR 로 보낸 메일입니다.']);
  assert.deepEqual(fetches(), [headerFetch(13), 'UID FETCH 13 (UID BODY.PEEK[TEXT])']);
  assert.equal(JSON.parse((await run(c.cmdShow, ['14'], { json: true }))[0]).text, 'charset 없이 보낸 8비트 본문');
  assert.deepEqual(fetches(), [headerFetch(14), 'UID FETCH 14 (UID BODY.PEEK[TEXT])']);
}));

test('show: 본문 파트가 없으면 둘째 FETCH 를 보내지 않고, 첨부한 메일 안으로 들어가지 않는다', () => withParts(async () => {
  assert.deepEqual(await run(c.cmdShow, ['15'], {}), [
    '2026-12-05 15:00 sender@example.com: no text #15',
    '보낸 사람: sender@example.com',
    '받는 사람: me@naver.com',
    `첨부: data.bin (12B), (첨부 메일).eml (${EML_SIZE}B)`,
  ]);
  assert.deepEqual(fetches(), [headerFetch(15)]);
  const [line] = await run(c.cmdShow, ['15'], { json: true });
  assert.deepEqual(JSON.parse(line).attachments, [{ name: 'data.bin', size: 12 }, { name: '(첨부 메일).eml', size: EML_SIZE }]);
  assert.ok(!JSON.parse(line).text, line);
}));

test('list --body --json: section 이 같은 메일끼리 한 번에 읽고, 원문 전체는 읽지 않는다', () => withParts(async () => {
  const rows = JSON.parse((await run(c.cmdList, [], { body: true, json: true }))[0]);
  const [first, ...rest] = fetches();
  assert.equal(first, headerFetch('10,11,12,13,14,15'));
  assert.deepEqual(rest.sort(), [
    'UID FETCH 10 (UID BODY.PEEK[1] BODY.PEEK[2])',
    'UID FETCH 11 (UID BODY.PEEK[1])',
    'UID FETCH 12 (UID BODY.PEEK[1.1] BODY.PEEK[1.2])',
    'UID FETCH 13,14 (UID BODY.PEEK[TEXT])',
  ]);
  assert.ok(!sent().some((s) => s.includes('BODY.PEEK[]') || /FETCH.*\bBODY\[/.test(s)), sent().join('\n'));
  assert.deepEqual(rows.map((m) => [m.uid, m.text || '', m.attachments]), [
    [15, '', [{ name: 'data.bin', size: 12 }, { name: '(첨부 메일).eml', size: EML_SIZE }]],
    [14, 'charset 없이 보낸 8비트 본문', undefined],
    [13, '안녕하세요.\nEUC-KR 로 보낸 메일입니다.', undefined],
    [12, '주간 보고서입니다.', [{ name: '주간보고.txt', size: 24 }]],
    [11, '견적서 보냅니다.', [{ name: '견적서.pdf', size: 123 }]],
    [10, '글자 본문입니다.', undefined],
  ]);
}));

test('list --body: 본문 파트가 없는 메일은 (본문 없음)', () => withParts(async () => {
  assert.deepEqual(await run(c.cmdList, [], { body: true, limit: '2' }), [
    '2026-12-05 토',
    '15:00 sender@example.com: no text',
    '(본문 없음)',
    '',
    '14:00 sender@example.com: no charset',
    'charset 없이 보낸 8비트 본문',
    '',
  ]);
  assert.deepEqual(fetches(), [headerFetch('14,15'), 'UID FETCH 14 (UID BODY.PEEK[TEXT])']);
}));
