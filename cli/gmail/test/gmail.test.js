import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  attachments, bodyText, decodeData, findBodyPart, htmlToText, parseAddress, senderName, sizeText,
  splitAddresses, whenText,
} from '../src/mail.js';
import { messageLine, parseMax, slimFullMessage, slimMessage } from '../src/commands.js';
import { emailFromIdToken } from '../src/auth.js';

const NOW = new Date(2026, 11, 2, 10, 30); // 2026-12-02 10:30 로컬
const b64 = (s) => Buffer.from(s).toString('base64url');
const at = (y, mo, d, h, mi) => String(new Date(y, mo - 1, d, h, mi).getTime());

const meta = {
  id: 'm1',
  threadId: 't1',
  labelIds: ['UNREAD', 'INBOX'],
  snippet: 'It&#39;s 안건 &amp; 자료',
  internalDate: at(2026, 12, 1, 14, 30),
  payload: {
    headers: [
      { name: 'From', value: '"홍길동" <hong@example.com>' },
      { name: 'Subject', value: '회의 안건' },
    ],
  },
};

test('주소: 이름과 이메일, 쉼표 나누기', () => {
  assert.deepEqual(parseAddress('"홍길동" <hong@example.com>'), { name: '홍길동', email: 'hong@example.com' });
  assert.deepEqual(parseAddress('hong@example.com'), { name: '', email: 'hong@example.com' });
  assert.deepEqual(splitAddresses('"Kim, A" <a@x.com>, b@x.com'), ['"Kim, A" <a@x.com>', 'b@x.com']);
  assert.equal(senderName('"Kim, A" <a@x.com>'), 'Kim, A');
  assert.equal(senderName('<noreply@x.com>'), 'noreply@x.com');
  assert.equal(senderName(undefined), '(보낸 사람 없음)');
});

test('whenText: 올해면 연도를 뺀다', () => {
  assert.equal(whenText(new Date(2026, 11, 1, 9, 5), NOW), '12-01 09:05');
  assert.equal(whenText(new Date(2025, 0, 2, 23, 0), NOW), '2025-01-02 23:00');
});

test('messageLine: 한 줄 요약', () => {
  assert.equal(messageLine(meta, { now: NOW }), '12-01 14:30 홍길동: 회의 안건 안읽음');
  const read = { ...meta, labelIds: ['INBOX'], payload: { headers: [{ name: 'From', value: 'a@x.com' }] } };
  assert.equal(messageLine(read, { now: NOW, showId: true }), '12-01 14:30 a@x.com: (제목 없음) #m1');
});

test('slimMessage: 필요한 필드만, 안 읽은 메일에만 unread', () => {
  const s = JSON.parse(JSON.stringify(slimMessage(meta)));
  assert.match(s.date, /^2026-12-01T14:30:00[+-]\d{2}:\d{2}$/);
  assert.deepEqual({ ...s, date: undefined }, {
    id: 'm1', threadId: 't1', date: undefined, from: '"홍길동" <hong@example.com>', subject: '회의 안건',
    snippet: "It's 안건 & 자료", unread: true,
  });
  assert.equal(slimMessage({ ...meta, labelIds: ['INBOX'] }).unread, undefined);
});

test('htmlToText: 태그를 지우고 줄바꿈만 살린다', () => {
  const html = '<html><head><style>p{}</style></head><body><p>안녕하세요&nbsp;&lt;팀&gt;</p>' +
    '<div>첫째 줄<br>둘째 줄</div><ul><li>하나</li><li>둘</li></ul><!-- x --><script>x()</script></body></html>';
  assert.equal(htmlToText(html), '안녕하세요 <팀>\n첫째 줄\n둘째 줄\n- 하나\n- 둘');
});

test('decodeData: charset 을 따르고 모르면 UTF-8', () => {
  const euckr = Buffer.from([0xc7, 0xd1, 0xb1, 0xdb]).toString('base64url'); // "한글"
  assert.equal(decodeData(euckr, 'euc-kr'), '한글');
  assert.equal(decodeData(b64('한글'), 'x-unknown'), '한글');
});

const multipart = {
  mimeType: 'multipart/mixed',
  parts: [
    {
      mimeType: 'multipart/alternative',
      parts: [
        { mimeType: 'text/plain', headers: [{ name: 'Content-Type', value: 'text/plain; charset="UTF-8"' }], body: { data: b64('본문\r\n\r\n\r\n\r\n끝  ') } },
        { mimeType: 'text/html', body: { data: b64('<p>본문</p>') } },
      ],
    },
    { mimeType: 'text/plain', filename: 'memo.txt', body: { attachmentId: 'a1', size: 2048 } },
    { mimeType: 'application/pdf', filename: '자료.pdf', body: { attachmentId: 'a2', size: 3 * 1024 * 1024 } },
  ],
};

test('본문 파트: text/plain 우선, 첨부 파일은 뺀다', () => {
  const part = findBodyPart(multipart);
  assert.equal(part.mimeType, 'text/plain');
  assert.equal(bodyText(part, part.body.data), '본문\n\n끝');
  const htmlOnly = { mimeType: 'multipart/alternative', parts: [multipart.parts[0].parts[1]] };
  const h = findBodyPart(htmlOnly);
  assert.equal(bodyText(h, h.body.data), '본문');
  assert.equal(findBodyPart({ mimeType: 'multipart/mixed', parts: [multipart.parts[2]] }), null);
});

test('attachments 와 slimFullMessage', () => {
  assert.deepEqual(attachments(multipart), [
    { filename: 'memo.txt', mimeType: 'text/plain', size: 2048 },
    { filename: '자료.pdf', mimeType: 'application/pdf', size: 3 * 1024 * 1024 },
  ]);
  assert.equal(sizeText(2048), '2KB');
  assert.equal(sizeText(3 * 1024 * 1024), '3.0MB');
  const full = { ...meta, payload: { ...multipart, headers: [...meta.payload.headers, { name: 'To', value: 'me@x.com' }] }, _body: '본문' };
  const s = JSON.parse(JSON.stringify(slimFullMessage(full)));
  assert.equal(s.snippet, undefined);
  assert.equal(s.to, 'me@x.com');
  assert.deepEqual(s.labels, ['UNREAD', 'INBOX']);
  assert.equal(s.attachments.length, 2);
  assert.equal(s.body, '본문');
});

test('parseMax', () => {
  assert.equal(parseMax(undefined), 20);
  assert.equal(parseMax('5'), 5);
  assert.throws(() => parseMax('0'));
  assert.throws(() => parseMax('abc'));
});

test('emailFromIdToken', () => {
  const payload = Buffer.from(JSON.stringify({ email: 'me@gmail.com' })).toString('base64url');
  assert.equal(emailFromIdToken(`x.${payload}.y`), 'me@gmail.com');
  assert.equal(emailFromIdToken(undefined), undefined);
});

test('업데이트: 버전 비교와 자동 설치 범위', async () => {
  const { newer, canAutoInstall } = await import('../src/update.js');
  assert.equal(newer('0.1.1', '0.1.0'), true);
  assert.equal(newer('0.1.0', '0.1.0'), false);
  assert.equal(canAutoInstall('0.1.0', '0.2.0'), true);
  assert.equal(canAutoInstall('0.9.0', '1.0.0'), false);
});
