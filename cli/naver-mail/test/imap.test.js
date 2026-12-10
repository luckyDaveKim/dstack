import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import {
  assertPeek, assertReadOnly, decodeMailbox, encodeMailbox, fetchItems, Imap, str, takeResponse, tokenize,
} from '../src/imap.js';
import { FakeServer } from './fake-server.js';

test('메일함 이름: modified UTF-7', () => {
  assert.equal(encodeMailbox('INBOX'), 'INBOX');
  assert.equal(encodeMailbox('업무'), '&xcW7NA-');
  assert.equal(encodeMailbox('A&B'), 'A&-B');
  assert.equal(decodeMailbox('&xcW7NA-'), '업무');
  assert.equal(decodeMailbox('A&-B'), 'A&B');
  for (const name of ['받은메일함/업무 2026', '내게쓴메일함', 'Sent Messages']) {
    assert.equal(decodeMailbox(encodeMailbox(name)), name);
  }
});

test('takeResponse: literal 을 Buffer 로 떼고, 덜 온 응답은 기다린다', () => {
  const body = Buffer.from('Subject: 한글\r\n\r\n');
  const wire = Buffer.concat([
    Buffer.from(`* 1 FETCH (UID 7 BODY[HEADER.FIELDS (SUBJECT)] {${body.length}}\r\n`),
    body,
    Buffer.from(')\r\nA1 OK done\r\n'),
  ]);
  assert.deepEqual(takeResponse(wire.subarray(0, 40)), { need: 41, line: true });
  const head = wire.indexOf('\r\n') + 2;
  assert.deepEqual(takeResponse(wire.subarray(0, head + 3)), { need: head + body.length });
  const r = takeResponse(wire);
  assert.equal(r.chunks.length, 3);
  assert.deepEqual(r.chunks[1], body);
  assert.equal(r.rest.toString(), 'A1 OK done\r\n');

  const items = fetchItems(tokenize(r.chunks));
  assert.equal(items.UID, '7');
  assert.deepEqual(items['BODY[HEADER.FIELDS (SUBJECT)]'], body);
});

// 서버가 보낸 바이트를 size 바이트씩 잘라 넘기는 소켓
class SplitSocket extends EventEmitter {
  constructor(server, size) {
    super();
    this.server = server;
    server.on('data', (d) => {
      for (let i = 0; i < d.length; i += size) this.emit('data', d.subarray(i, i + size));
    });
  }

  write(x) {
    this.server.write(x);
  }

  end() {
    this.server.end();
  }
}

async function fetchAll(socket) {
  const client = new Imap(socket);
  await client.greeting;
  await client.login('me', 'pw');
  await client.examine('INBOX');
  const items = await client.fetch([1, 2, 3], 'UID FLAGS INTERNALDATE BODY.PEEK[]');
  await client.logout();
  return items;
}

test('Imap: 응답을 1바이트씩 받아도 같게 읽고, 받은 바이트를 여러 번 이어 붙이지 않는다', async () => {
  const big = 'x'.repeat(76) + '\r\n';
  const messages = {
    INBOX: [
      { uid: 1, flags: [], internal: '01-Dec-2026 14:30:00 +0900', raw: `Subject: big\r\n\r\n${big.repeat(400)}` },
      { uid: 2, flags: ['\\Seen'], internal: '02-Dec-2026 14:30:00 +0900', raw: 'Subject: =?UTF-8?B?7ZWc6riA?=\r\n\r\n한글\r\n' },
    ],
  };
  const whole = await fetchAll(new FakeServer({ messages }));

  let received = 0;
  let copied = 0;
  const concat = Buffer.concat;
  Buffer.concat = (list, length) => {
    const out = concat(list, length);
    copied += out.length;
    return out;
  };
  let split;
  try {
    const server = new FakeServer({ messages });
    server.on('data', (d) => {
      received += d.length;
    });
    split = await fetchAll(new SplitSocket(server, 1));
  } finally {
    Buffer.concat = concat;
  }
  assert.deepEqual(split, whole);
  assert.equal(whole.length, 2);
  assert.equal(whole[0]['BODY[]'].length, Buffer.byteLength(messages.INBOX[0].raw));
  // 예전에는 조각마다 쌓인 버퍼 전체를 복사해 받은 바이트의 수백 배를 복사했다.
  assert.ok(copied < received * 3, `copied ${copied}, received ${received}`);
});

test('tokenize: 괄호, quoted, NIL', () => {
  assert.deepEqual(tokenize(['* LIST (\\HasNoChildren \\Sent) "/" "Sent \\"x\\""']), [
    '*', 'LIST', ['\\HasNoChildren', '\\Sent'], '/', 'Sent "x"',
  ]);
  assert.deepEqual(tokenize(['* 1 FETCH (UID 1 FLAGS () X NIL)']), ['*', '1', 'FETCH', ['UID', '1', 'FLAGS', [], 'X', null]]);
});

test('str: ASCII 는 quoted, 한글은 literal', () => {
  assert.equal(str('a"b\\c'), '"a\\"b\\\\c"');
  assert.deepEqual(str('회의'), { literal: Buffer.from('회의') });
});

test('읽기 전용: 바꾸는 명령과 \\Seen 을 붙이는 FETCH 는 막는다', () => {
  for (const verb of ['STORE', 'UID STORE', 'SELECT', 'EXPUNGE', 'UID EXPUNGE', 'COPY', 'UID MOVE', 'APPEND', 'DELETE', 'CREATE']) {
    assert.throws(() => assertReadOnly(verb), /읽기 전용/, verb);
  }
  for (const verb of ['LOGIN', 'LIST', 'EXAMINE', 'UID SEARCH', 'UID FETCH', 'LOGOUT']) assertReadOnly(verb);
  assert.throws(() => assertPeek('UID BODY[]'));
  assert.throws(() => assertPeek('UID BODY[TEXT]'));
  assert.throws(() => assertPeek('UID RFC822'));
  assert.throws(() => assertPeek('UID RFC822.TEXT'));
  assertPeek('UID FLAGS BODY.PEEK[]');
  assertPeek('UID RFC822.SIZE BODY.PEEK[HEADER.FIELDS (FROM)] BODYSTRUCTURE');
});

test('Imap: 한글 검색어는 CHARSET UTF-8 과 literal 로 보낸다', async () => {
  const server = new FakeServer();
  const client = new Imap(server);
  await client.greeting;
  await client.login('me', 'pw');
  await client.examine('INBOX');
  assert.deepEqual(await client.search(), [1, 2, 3]);
  assert.deepEqual(await client.search('회의'), [3]);
  await client.logout();
  assert.ok(server.commands.some((c) => /UID SEARCH CHARSET UTF-8 OR SUBJECT "회의" FROM "회의"$/.test(c)), server.commands.join('\n'));
});

test('Imap: 로그인 실패는 IMAP 설정과 애플리케이션 비밀번호를 안내한다', async () => {
  const client = new Imap(new FakeServer());
  await client.greeting;
  await assert.rejects(client.login('me', 'wrong'), /로그인 실패[\s\S]*애플리케이션 비밀번호[\s\S]*IMAP/);
});

test('Imap: 없는 메일함', async () => {
  const client = new Imap(new FakeServer());
  await client.greeting;
  await client.login('me', 'pw');
  await assert.rejects(client.examine('없는함'), /메일함을 열지 못했습니다: "없는함"/);
});
