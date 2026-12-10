import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FakeServer } from './fake-server.js';
import { safeJson, safeText } from '../src/terminal.js';

// CONFIG_DIR 은 auth.js 를 불러올 때 정해지므로 환경변수를 먼저 바꾸고 불러온다.
const home = await mkdtemp(join(tmpdir(), 'naver-mail-terminal-'));
process.env.XDG_CONFIG_HOME = home;
process.env.NAVER_MAIL_USER = 'me';
process.env.NAVER_MAIL_PASSWORD = 'pw';
process.env.TZ = 'Asia/Seoul';
const imap = await import('../src/imap.js');
const c = await import('../src/commands.js');

test.after(() => rm(home, { recursive: true, force: true }));

// 탭, 줄바꿈을 뺀 C0, DEL, C1 이 하나라도 있으면 터미널에 닿는다.
const RAW_CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/;

test('safeText: 탭, 줄바꿈은 두고 CRLF 는 줄바꿈으로, 나머지 제어 문자는 \\xNN 으로', () => {
  assert.equal(safeText('가\t나\n다'), '가\t나\n다');
  assert.equal(safeText('a\r\nb'), 'a\nb');
  assert.equal(safeText('\x1b[2J지움'), '\\x1b[2J지움');
  assert.equal(safeText('\x1b]52;c;aGk=\x07'), '\\x1b]52;c;aGk=\\x07');
  assert.equal(safeText('진짜\r가짜'), '진짜\\x0d가짜');
  assert.equal(safeText('\x00\x08\x0b\x0c\x1f\x7f'), '\\x00\\x08\\x0b\\x0c\\x1f\\x7f');
  assert.equal(safeText('\x80\x9b31m\x9f\xa0é'), '\\x80\\x9b31m\\x9f\xa0é');
  assert.equal(safeText(''), '');
});

test('safeJson: DEL, C1 을 \\u00NN 으로 쓰고 JSON.parse 결과는 그대로', () => {
  const v = { subject: '\x1b[31m빨강\x9b2J\x7f', body: '줄\r\n끝\t' };
  const s = safeJson(JSON.stringify(v));
  assert.doesNotMatch(s, RAW_CONTROL);
  assert.match(s, /\\u009b2J\\u007f/);
  assert.deepEqual(JSON.parse(s), v);
  assert.deepEqual(JSON.parse(safeJson(JSON.stringify(v, null, 2))), v);
});

const word = (s) => `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`;
const crlf = (s) => s.replace(/\r?\n/g, '\r\n');
const EVIL = {
  INBOX: [{
    uid: 7,
    flags: [],
    internal: '01-Dec-2026 14:30:00 +0900',
    raw: crlf(
      `From: ${word('\x1b[32m은행\x1b[0m')} <evil@example.com>\n` +
      'To: me@naver.com\n' +
      `Subject: ${word('\x1b]52;c;aGk=\x07청구서\u009b2J')}\n` +
      'Date: Tue, 1 Dec 2026 14:30:00 +0900\n' +
      'MIME-Version: 1.0\n' +
      'Content-Type: multipart/mixed; boundary="b"\n' +
      '\n' +
      '--b\n' +
      'Content-Type: text/plain; charset=utf-8\n' +
      'Content-Transfer-Encoding: base64\n' +
      '\n' +
      Buffer.from('안녕\x1b[2J\n끝\t탭').toString('base64') + '\n' +
      '--b\n' +
      `Content-Type: application/pdf; name="${word('\x1b[1m청구서.pdf')}"\n` +
      'Content-Disposition: attachment\n' +
      'Content-Transfer-Encoding: base64\n' +
      '\n' +
      Buffer.from('%PDF').toString('base64') + '\n' +
      '--b--\n',
    ),
  }],
};

imap.setConnector(async () => new FakeServer({ messages: EVIL }));

async function capture(fn) {
  const chunks = [];
  const write = c.io.write;
  c.io.write = (s) => chunks.push(String(s));
  try {
    await fn();
  } finally {
    c.io.write = write;
  }
  return chunks.join('');
}

test('show: 제목, 보낸 사람, 첨부 이름, 본문의 제어 문자를 거른다', async () => {
  const text = await capture(() => c.cmdShow(['7'], {}));
  assert.doesNotMatch(text, RAW_CONTROL);
  assert.match(text, /\\x1b\[32m은행\\x1b\[0m: \\x1b\]52;c;aGk=\\x07청구서\\x9b2J 안읽음 #7\n/);
  assert.match(text, /첨부: \\x1b\[1m청구서\.pdf/);
  assert.match(text, /\n안녕\\x1b\[2J\n끝\t탭\n$/);
});

test('list --body, attachment: 글자 출력의 제어 문자를 거른다', async () => {
  const list = await capture(() => c.cmdList([], { body: true }));
  assert.doesNotMatch(list, RAW_CONTROL);
  assert.match(list, /청구서\\x9b2J 안읽음\n안녕\\x1b\[2J\n/);
  const files = await capture(() => c.cmdAttachment(['7'], {}));
  assert.doesNotMatch(files, RAW_CONTROL);
  assert.match(files, /^\\x1b\[1m청구서\.pdf /);
});

test('show --json, list --raw: 값은 그대로, 출력에 제어 문자는 날것으로 두지 않는다', async () => {
  const shown = await capture(() => c.cmdShow(['7'], { json: true }));
  assert.doesNotMatch(shown, RAW_CONTROL);
  const m = JSON.parse(shown);
  assert.equal(m.subject, '\x1b]52;c;aGk=\x07청구서\u009b2J');
  assert.equal(m.from, '\x1b[32m은행\x1b[0m <evil@example.com>');
  assert.equal(m.text, '안녕\x1b[2J\n끝\t탭');
  const raw = await capture(() => c.cmdList([], { json: true, raw: true }));
  assert.doesNotMatch(raw, RAW_CONTROL);
  assert.equal(JSON.parse(raw)[0].subject, '\x1b]52;c;aGk=\x07청구서\u009b2J');
});
