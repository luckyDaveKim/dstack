// 명령 출력과 변환. 가짜 로그인 정보와 가짜 fetch 만 쓴다. Google 에는 붙지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = await mkdtemp(join(tmpdir(), 'gdoc-cmd-'));
process.env.XDG_CONFIG_HOME = home;
await mkdir(join(home, 'gdoc'), { recursive: true });
await writeFile(
  join(home, 'gdoc', 'token.json'),
  JSON.stringify({ email: 'me@example.com', access_token: 'fake', refresh_token: 'fake-r', expires_at: Date.now() + 3_600_000 }),
);
const c = await import('../src/commands.js');
const { render } = await import('../src/doc.js');

test.after(() => rm(home, { recursive: true, force: true }));

const run = (text, extra = {}) => ({ textRun: { content: text, textStyle: extra } });
const para = (elements, style = 'NORMAL_TEXT', bullet) => ({
  paragraph: { elements, paragraphStyle: { namedStyleType: style }, ...(bullet ? { bullet } : {}) },
});
const cell = (t) => ({ content: [para([run(`${t}\n`)])] });

const BODY = {
  content: [
    { sectionBreak: {} },
    para([run('회의록\n')], 'TITLE'),
    para([run('안건\n', { bold: true })], 'HEADING_1'),
    para([run('예산을 '), run('꼭', { bold: true }), run(' '), run('다시', { italic: true }), run(' 본다. '), run('링크', { link: { url: 'https://example.com' } }), run('\n')]),
    para([run('\n')]),
    para([run('첫째\n')], 'NORMAL_TEXT', { listId: 'L1', nestingLevel: 0 }),
    para([run('하위\n')], 'NORMAL_TEXT', { listId: 'L1', nestingLevel: 1 }),
    para([run('번호\n')], 'NORMAL_TEXT', { listId: 'L2', nestingLevel: 0 }),
    { table: { tableRows: [{ tableCells: [cell('항목'), cell('금액')] }, { tableCells: [cell('서버'), cell('1|2')] }] } },
    para([{ person: { personProperties: { name: '홍길동', email: 'h@example.com' } } }, run(' 담당\n')]),
  ],
};
const LISTS = {
  L1: { listProperties: { nestingLevels: [{ glyphSymbol: '●' }, { glyphSymbol: '○' }] } },
  L2: { listProperties: { nestingLevels: [{ glyphType: 'DECIMAL' }] } },
};
const ONE_TAB = { documentId: 'd1', title: '회의록', tabs: [{ tabProperties: { tabId: 't.0', title: '탭 1' }, documentTab: { body: BODY, lists: LISTS } }] };

const MD = [
  '# 회의록',
  '',
  '# 안건',
  '',
  '예산을 **꼭** *다시* 본다. [링크](https://example.com)',
  '',
  '- 첫째',
  '  - 하위',
  '1. 번호',
  '',
  '| 항목 | 금액 |',
  '| --- | --- |',
  '| 서버 | 1\\|2 |',
  '',
  '홍길동 담당',
  '',
].join('\n');

test('render: Markdown 으로 제목, 꾸밈, 링크, 목록, 표, 사람', () => {
  assert.equal(render(ONE_TAB), MD);
});

test('render --text: 꾸밈 없이, 빈 문단도 둔다', () => {
  assert.equal(render(ONE_TAB, { md: false }), [
    '회의록', '안건', '예산을 꼭 다시 본다. 링크', '', '- 첫째', '  - 하위', '1. 번호', '항목\t금액\n서버\t1|2', '홍길동 담당', '',
  ].join('\n'));
});

test('render: 탭이 여럿이면 탭 이름을 제목으로 달고 안의 제목을 한 단계 내린다', () => {
  const doc = {
    tabs: [
      { tabProperties: { title: '첫 탭' }, documentTab: { body: { content: [para([run('제목\n')], 'HEADING_1')] } },
        childTabs: [{ tabProperties: { title: '아래 탭' }, documentTab: { body: { content: [para([run('본문\n')])] } } }] },
    ],
  };
  assert.equal(render(doc), '# 첫 탭\n\n## 제목\n\n## 아래 탭\n\n본문\n');
});

const FILE = {
  id: 'd1', name: '회의록', mimeType: 'application/vnd.google-apps.document',
  modifiedTime: '2026-12-01T05:00:00.000Z', createdTime: '2026-11-01T00:00:00.000Z',
  webViewLink: 'https://docs.google.com/document/d/d1/edit',
  owners: [{ displayName: '나', emailAddress: 'me@example.com' }],
  lastModifyingUser: { displayName: '홍길동', emailAddress: 'h@example.com' },
};

let calls = [];
globalThis.fetch = async (url, init) => {
  const u = new URL(url);
  calls.push({ url: u, method: init.method, body: init.body && JSON.parse(init.body) });
  let body;
  if (u.pathname === '/drive/v3/files') body = { files: [FILE] };
  else if (u.pathname === '/drive/v3/files/d1') body = FILE;
  else if (u.pathname === '/v1/documents/d1' && init.method === 'GET') body = u.searchParams.get('includeTabsContent') ? ONE_TAB : { documentId: 'd1', title: '회의록', body: BODY };
  else if (u.pathname === '/v1/documents' && init.method === 'POST') body = { documentId: 'new1', title: init.body && JSON.parse(init.body).title, body: { content: [] } };
  else if (u.pathname.endsWith(':batchUpdate')) body = { documentId: 'x', replies: [] };
  else throw new Error(`모르는 요청: ${init.method} ${u}`);
  return new Response(JSON.stringify(body), { status: 200 });
};

async function capture(fn, stdin = null) {
  let text = '';
  const { write, readStdin } = c.io;
  c.io.write = (s) => { text += s; };
  c.io.readStdin = async () => stdin;
  calls = [];
  try {
    await fn();
  } finally {
    Object.assign(c.io, { write, readStdin });
  }
  return text;
}
const writes = () => calls.filter((x) => x.method !== 'GET');

test('읽기 명령은 GET 만', async () => {
  await capture(() => c.cmdList([], {}));
  await capture(() => c.cmdShow(['d1'], {}));
  await capture(() => c.cmdRead(['d1'], {}));
  assert.deepEqual(writes(), []);
});

test('list: 문서만 Drive 에서 찾고, --json 은 files 그대로 한 줄', async () => {
  await capture(() => c.cmdList(['회의'], {}));
  assert.equal(calls[0].url.searchParams.get('q'), "trashed = false and mimeType = 'application/vnd.google-apps.document' and name contains '회의'");
  const text = await capture(() => c.cmdList([], { json: true }));
  assert.equal(text, JSON.stringify([FILE]) + '\n');
});

test('show: 제목, 바뀐 때와 고친 사람, 주인, 주소', async () => {
  const text = await capture(() => c.cmdShow(['https://docs.google.com/document/d/d1/edit'], {}));
  const lines = text.split('\n');
  assert.equal(lines[0], '회의록');
  assert.match(lines[1], /^바뀐 때: 2026-12-01 \d{2}:00 \(홍길동 <h@example\.com>\)$/);
  assert.match(lines[2], /^만든 때: 2026-11-0[12] /);
  assert.equal(lines[3], '주인: 나 <me@example.com>');
  assert.equal(lines[4], 'https://docs.google.com/document/d/d1/edit');
  assert.equal(lines[5], '#d1');
});

test('read: 탭 내용까지 받아 기본 Markdown, --json 은 응답 그대로 한 줄', async () => {
  assert.equal(await capture(() => c.cmdRead(['d1'], {})), MD);
  assert.equal(calls[0].url.searchParams.get('includeTabsContent'), 'true');
  assert.equal(await capture(() => c.cmdRead(['d1'], { json: true })), JSON.stringify(ONE_TAB) + '\n');
  assert.equal(await capture(() => c.cmdRead(['d1'], { json: true, raw: true })), JSON.stringify(ONE_TAB, null, 2) + '\n');
  await assert.rejects(c.cmdRead(['d1'], { text: true, markdown: true }), /하나만/);
});

test('create: 문서를 만들고 본문을 batchUpdate 로 넣는다', async () => {
  const text = await capture(() => c.cmdCreate(['새', '문서'], {}), '# 제목\n\n본문 **굵게**\n');
  const [create, batch] = writes();
  assert.equal(create.url.pathname, '/v1/documents');
  assert.deepEqual(create.body, { title: '새 문서' });
  assert.equal(batch.url.pathname, '/v1/documents/new1:batchUpdate');
  assert.deepEqual(batch.body.requests[0], { insertText: { location: { index: 1 }, text: '제목\n본문 굵게' } });
  assert.equal(text, '만듦: 새 문서 https://docs.google.com/document/d/new1/edit #new1\n');
});

test('create: 표준 입력이 없으면 빈 문서, batchUpdate 를 부르지 않는다', async () => {
  await capture(() => c.cmdCreate(['빈'], {}), null);
  assert.equal(writes().length, 1);
});

test('create --dry-run: 만들지 않고 무엇을 넣을지 보여 준다', async () => {
  const text = await capture(() => c.cmdCreate(['새'], { dryRun: true }), '# 제목\n- 하나\n  - 둘\n');
  assert.deepEqual(writes(), []);
  assert.equal(text, '새 문서 "새"를 만듭니다. 문단 3개 (제목 1, 목록 2), 8자. --dry-run 이라 만들지 않았습니다.\n제목\n하나\n  둘\n');
  const json = JSON.parse(await capture(() => c.cmdCreate(['새'], { dryRun: true, json: true }), '글'));
  assert.equal(json.dryRun, true);
  assert.equal(json.requests[0].insertText.text, '글');
});

test('append: 첫 탭 끝에 줄을 바꿔 붙인다', async () => {
  const text = await capture(() => c.cmdAppend(['d1'], { text: true }), '덧붙임\n');
  const [batch] = writes();
  const last = BODY.content.at(-1);
  assert.equal(batch.url.pathname, '/v1/documents/d1:batchUpdate');
  assert.deepEqual(batch.body.requests[0], { insertText: { location: { index: (last.endIndex ?? 2) - 1 }, text: '\n덧붙임' } });
  assert.equal(text, '붙임: 회의록 (문단 1개 (제목 0, 목록 0), 3자) #d1\n');
});

test('appendPoint: 마지막 문단이 비었으면 줄을 바꾸지 않는다', () => {
  assert.deepEqual(c.appendPoint({ body: { content: [{ endIndex: 1 }, { endIndex: 10, paragraph: { elements: [{ textRun: { content: '글\n' } }] } }] } }), { at: 9, prefix: '\n' });
  assert.deepEqual(c.appendPoint({ body: { content: [{ endIndex: 1 }, { endIndex: 2, paragraph: { elements: [{ textRun: { content: '\n' } }] } }] } }), { at: 1, prefix: '' });
});

test('append --dry-run 은 바꾸지 않고, 본문이 없으면 실패한다', async () => {
  const text = await capture(() => c.cmdAppend(['d1'], { dryRun: true }), '- 하나\n');
  assert.deepEqual(writes(), []);
  assert.match(text, /^"회의록" 첫 탭 끝\(위치 \d+\)에 붙입니다\. 문단 1개 \(제목 0, 목록 1\), 2자\. --dry-run 이라 바꾸지 않았습니다\.\n하나\n$/);
  await assert.rejects(capture(() => c.cmdAppend(['d1'], {}), null), /표준 입력으로 주세요/);
  await assert.rejects(capture(() => c.cmdAppend(['d1'], {}), '\n'), /비었습니다/);
  await assert.rejects(c.cmdCreate([], {}), /사용법: gdoc create/);
});
