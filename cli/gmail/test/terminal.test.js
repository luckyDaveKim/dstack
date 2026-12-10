import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { safeJson, safeText } from '../src/terminal.js';

// 가짜 토큰을 두고 fetch를 가짜 Gmail API로 바꾼다. 진짜 계정에는 붙지 않는다.
const home = await mkdtemp(join(tmpdir(), 'gmail-terminal-'));
process.env.XDG_CONFIG_HOME = home;
await mkdir(join(home, 'gmail'), { recursive: true });
await writeFile(join(home, 'gmail', 'token.json'),
  JSON.stringify({ email: 'me@example.com', refresh_token: 'r', access_token: 'fake', expires_at: Date.now() + 3_600_000 }));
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

const b64 = (s) => Buffer.from(s).toString('base64url');
const EVIL = {
  id: 'e1', threadId: 't1', labelIds: ['INBOX', 'UNREAD'], internalDate: String(Date.parse('2026-12-01T05:00:00Z')),
  snippet: '\x1b[8m숨김',
  payload: {
    mimeType: 'multipart/mixed',
    headers: [
      { name: 'From', value: '"\x1b[32m은행\x1b[0m" <evil@example.com>' },
      { name: 'To', value: 'me@example.com' },
      { name: 'Subject', value: '\x1b]52;c;aGk=\x07청구서\x9b2J' },
    ],
    parts: [
      { mimeType: 'text/plain', body: { data: b64('안녕\x1b[2J\r\n진짜\r가짜\t끝') } },
      { mimeType: 'application/pdf', filename: '\x1b[1m청구서.pdf', body: { size: 10 } },
    ],
  },
};

function fakeGmail() {
  globalThis.fetch = async (url) => {
    const u = new URL(url);
    const body = u.pathname.endsWith('/messages') ? { messages: [{ id: 'e1' }] } : EVIL;
    return new Response(JSON.stringify(body), { status: 200 });
  };
}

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
  fakeGmail();
  const text = await capture(() => c.cmdShow(['e1'], {}));
  assert.doesNotMatch(text, RAW_CONTROL);
  assert.match(text, /^\\x1b\]52;c;aGk=\\x07청구서\\x9b2J\n/);
  assert.match(text, /보낸 사람: "\\x1b\[32m은행\\x1b\[0m" <evil@example.com>\n/);
  assert.match(text, /첨부: \\x1b\[1m청구서\.pdf/);
  // 본문의 홀로 선 \r 은 tidy 가 이미 줄바꿈으로 바꾼다.
  assert.match(text, /\n안녕\\x1b\[2J\n진짜\n가짜\t끝\n$/);
});

test('list --body: 한 줄 요약과 본문의 제어 문자를 거른다', async () => {
  fakeGmail();
  const text = await capture(() => c.cmdList([], { body: true }));
  assert.doesNotMatch(text, RAW_CONTROL);
  assert.match(text, /\\x1b\[32m은행\\x1b\[0m: \\x1b\]52;c;aGk=\\x07청구서\\x9b2J 안읽음\n/);
});

test('show --json, list --raw: 값은 그대로, 출력에 제어 문자는 날것으로 두지 않는다', async () => {
  fakeGmail();
  const shown = await capture(() => c.cmdShow(['e1'], { json: true }));
  assert.doesNotMatch(shown, RAW_CONTROL);
  const m = JSON.parse(shown);
  assert.equal(m.subject, '\x1b]52;c;aGk=\x07청구서\x9b2J');
  assert.equal(m.text, '안녕\x1b[2J\n진짜\n가짜\t끝');
  assert.equal(m.attachments[0].filename, '\x1b[1m청구서.pdf');
  const raw = await capture(() => c.cmdList([], { json: true, raw: true }));
  assert.doesNotMatch(raw, RAW_CONTROL);
  assert.equal(JSON.parse(raw)[0].snippet, '\x1b[8m숨김');
});
