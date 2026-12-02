import { test } from 'node:test';
import assert from 'node:assert/strict';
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
  assert.equal(takeResponse(wire.subarray(0, 40)), null);
  const r = takeResponse(wire);
  assert.equal(r.chunks.length, 3);
  assert.deepEqual(r.chunks[1], body);
  assert.equal(r.rest.toString(), 'A1 OK done\r\n');

  const items = fetchItems(tokenize(r.chunks));
  assert.equal(items.UID, '7');
  assert.deepEqual(items['BODY[HEADER.FIELDS (SUBJECT)]'], body);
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
