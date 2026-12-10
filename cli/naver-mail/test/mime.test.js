import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  bodyText, decodeWords, htmlToText, messageFromParts, parseAddresses, parseDate, parseMessage, parseParams, planParts,
} from '../src/mime.js';

const crlf = (s) => s.replace(/\r?\n/g, '\r\n');
const eucB64 = (s) => Buffer.from(new Uint8Array(encodeEucKr(s))).toString('base64');

// 테스트용: 몇 글자만 EUC-KR 바이트로 바꾼다.
function encodeEucKr(s) {
  const table = { 회: [0xc8, 0xb8], 의: [0xc0, 0xc7], 자: [0xc0, 0xda], 료: [0xb7, 0xe1], ' ': [0x20] };
  return [...s].flatMap((c) => table[c]);
}

test('decodeWords: B, Q, 여러 charset', () => {
  assert.equal(decodeWords('=?UTF-8?B?7ZqM7J2YIOyekOujjA==?='), '회의 자료');
  assert.equal(decodeWords(`=?euc-kr?B?${eucB64('회의 자료')}?=`), '회의 자료');
  assert.equal(decodeWords(`=?ks_c_5601-1987?B?${eucB64('회의')}?=`), '회의');
  assert.equal(decodeWords('=?utf-8?Q?=ED=9A=8C=EC=9D=98_x?='), '회의 x');
  assert.equal(decodeWords('Re: =?UTF-8?B?7ZqM7J2Y?= done'), 'Re: 회의 done');
  assert.equal(decodeWords('plain'), 'plain');
});

test('decodeWords: 글자가 두 단어에 걸쳐 잘려도 합쳐서 읽는다', () => {
  const bytes = Buffer.from('회의', 'utf8'); // 6 바이트
  const a = bytes.subarray(0, 4).toString('base64');
  const b = bytes.subarray(4).toString('base64');
  assert.equal(decodeWords(`=?UTF-8?B?${a}?=\r\n =?UTF-8?B?${b}?=`), '회의');
});

test('parseParams: 따옴표, RFC 2231', () => {
  assert.deepEqual(parseParams('text/plain; charset="UTF-8"; format=flowed'), {
    value: 'text/plain',
    params: { charset: 'UTF-8', format: 'flowed' },
  });
  const enc = encodeURIComponent('자료.pdf');
  assert.equal(parseParams(`attachment; filename*=UTF-8''${enc}`).params.filename, '자료.pdf');
  assert.equal(
    parseParams(`attachment; filename*0*=UTF-8''${enc.slice(0, 9)}; filename*1*=${enc.slice(9)}`).params.filename,
    '자료.pdf',
  );
  assert.equal(parseParams('attachment; filename="=?UTF-8?B?7J6Q66OMLnBkZg==?="').params.filename, '자료.pdf');
});

test('parseAddresses', () => {
  assert.deepEqual(parseAddresses('"Hong, Gil" <hong@naver.com>, b@x.com'), [
    { name: 'Hong, Gil', address: 'hong@naver.com' },
    { name: undefined, address: 'b@x.com' },
  ]);
  assert.deepEqual(parseAddresses('=?UTF-8?B?7ZmN6ri464+Z?= <hong@naver.com>'), [{ name: '홍길동', address: 'hong@naver.com' }]);
  assert.deepEqual(parseAddresses(undefined), []);
});

test('parseDate: 꼬리 주석을 떼고 읽는다', () => {
  assert.equal(parseDate('Tue, 1 Dec 2026 14:30:00 +0900 (KST)').toISOString(), '2026-12-01T05:30:00.000Z');
  assert.equal(parseDate('nonsense'), undefined);
});

test('htmlToText', () => {
  assert.equal(
    htmlToText('<html><head><style>p{}</style></head><body><p>안녕&nbsp;하세요</p><p>a&amp;b<br>c</p>' +
      '<a href="https://x.com/a">링크</a><ul><li>하나</li></ul></body></html>'),
    '안녕 하세요\na&b\nc\n링크 (https://x.com/a)\n- 하나',
  );
});

test('parseMessage: multipart/alternative 는 text/plain 을 고르고 첨부 목록을 만든다', () => {
  const pdf = Buffer.from('%PDF-1.4 fake');
  const raw = Buffer.from(crlf(
    'From: a@b.com\n' +
    'Subject: =?UTF-8?B?7ZqM7J2Y?=\n' +
    'Content-Type: multipart/mixed; boundary="mix"\n' +
    '\n' +
    'preamble\n' +
    '--mix\n' +
    'Content-Type: multipart/alternative; boundary=alt\n' +
    '\n' +
    '--alt\n' +
    'Content-Type: text/plain; charset=euc-kr\n' +
    'Content-Transfer-Encoding: base64\n' +
    '\n' +
    `${eucB64('회의 자료')}\n` +
    '--alt\n' +
    'Content-Type: text/html; charset=utf-8\n' +
    'Content-Transfer-Encoding: quoted-printable\n' +
    '\n' +
    '<p>=ED=9A=8C=EC=9D=98 =\n' +
    'html</p>\n' +
    '--alt--\n' +
    '--mix\n' +
    'Content-Type: application/pdf; name="x.pdf"\n' +
    `Content-Disposition: attachment; filename*=UTF-8''${encodeURIComponent('자료.pdf')}\n` +
    'Content-Transfer-Encoding: base64\n' +
    '\n' +
    `${pdf.toString('base64')}\n` +
    '--mix--\n',
  ));
  const msg = parseMessage(raw);
  assert.equal(msg.text, '회의 자료');
  assert.equal(msg.html, '<p>회의 html</p>');
  assert.deepEqual(msg.attachments, [{ name: '자료.pdf', type: 'application/pdf', size: pdf.length }]);
  assert.equal(bodyText(msg), '회의 자료');
});

test('parseMessage: HTML 만 있으면 글자로 바꾼다', () => {
  const raw = Buffer.from(crlf('Content-Type: text/html; charset=utf-8\n\n<div>a</div><div>b</div>\n'));
  assert.equal(bodyText(parseMessage(raw)), 'a\nb');
});

test('parseMessage: Content-Type 이 없으면 text/plain, charset 없는 8bit 는 UTF-8 또는 EUC-KR', () => {
  assert.equal(bodyText(parseMessage(Buffer.from('Subject: x\n\n한글 본문\n'))), '한글 본문');
  const euc = Buffer.concat([Buffer.from('Subject: x\r\n\r\n'), Buffer.from(encodeEucKr('회의'))]);
  assert.equal(bodyText(parseMessage(euc)), '회의');
});

const leaf = (section, type, { params = {}, disposition = {}, encoding = '7bit', size = 0 } = {}) => ({
  type, params, disposition: { value: '', params: {}, ...disposition }, encoding, size, section,
});

test('planParts: 본문 파트만 고르고, 첨부 이름과 크기는 구조에서 (base64 는 3/4 어림값)', () => {
  const tree = {
    type: 'multipart/mixed',
    section: 'TEXT',
    children: [
      {
        type: 'multipart/alternative',
        section: '1',
        children: [
          leaf('1.1', 'text/plain', { params: { charset: 'US-ASCII' }, encoding: '8bit' }),
          leaf('1.2', 'text/html', { params: { charset: 'utf-8' }, encoding: 'quoted-printable' }),
        ],
      },
      leaf('2', 'application/pdf', {
        encoding: 'base64', size: 1000, disposition: { value: 'attachment', params: { 'filename*': "UTF-8''%ED%95%9C.pdf" } },
      }),
      leaf('3', 'text/plain', { params: { name: '=?UTF-8?B?7ZWc6riA?=.txt' }, size: 9 }),
      leaf('4', 'message/rfc822', { size: 90 }),
      leaf('5', 'image/png', { encoding: 'base64', size: 7 }),
    ],
  };
  const plan = planParts(tree);
  assert.deepEqual(plan.texts, [
    { section: '1.1', kind: 'text', encoding: '8bit', charset: undefined },
    { section: '1.2', kind: 'html', encoding: 'quoted-printable', charset: 'utf-8' },
  ]);
  assert.deepEqual(plan.attachments, [
    { name: '한.pdf', type: 'application/pdf', size: 750 },
    { name: '한글.txt', type: 'text/plain', size: 9 },
    { name: '(첨부 메일).eml', type: 'message/rfc822', size: 90 },
    { name: '(이름 없음)', type: 'image/png', size: 5 },
  ]);

  const msg = messageFromParts(plan, new Map([
    ['1.1', Buffer.from('한글 본문\r\n\r\n')],
    ['1.2', Buffer.from('<p>=ED=95=9C</p>')],
  ]));
  assert.equal(msg.text, '한글 본문');
  assert.equal(msg.html, '<p>한</p>');
  assert.equal(msg.attachments, plan.attachments);
});

test('planParts, messageFromParts: parseMessage 와 같은 본문과 첨부 이름', () => {
  // 맨 위 단일 파트는 이름이 없으면 첨부로 보지 않는다.
  assert.deepEqual(planParts(leaf('TEXT', 'application/octet-stream', { size: 3 })).attachments, []);
  const euc = planParts(leaf('TEXT', 'text/plain', { params: { charset: 'ks_c_5601-1987' }, encoding: 'base64' }));
  assert.equal(messageFromParts(euc, new Map([['TEXT', Buffer.from(eucB64('회의 자료'))]])).text, '회의 자료');
  // 파트 두 개의 text/plain 은 빈 줄로 잇는다. 받지 못한 파트는 빈 글자로 본다.
  const two = planParts({ type: 'multipart/mixed', section: 'TEXT', children: [leaf('1', 'text/plain'), leaf('2', 'text/plain')] });
  assert.equal(messageFromParts(two, new Map([['1', Buffer.from('a')], ['2', Buffer.from('b')]])).text, 'a\n\nb');
  assert.equal(messageFromParts(two, new Map()).text, '');
});
