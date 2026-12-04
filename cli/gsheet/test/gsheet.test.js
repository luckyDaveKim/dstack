// 명령 출력. 가짜 로그인 정보와 가짜 fetch 만 쓴다. Google 에는 붙지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = await mkdtemp(join(tmpdir(), 'gsheet-cmd-'));
process.env.XDG_CONFIG_HOME = home;
await mkdir(join(home, 'gsheet'), { recursive: true });
await writeFile(
  join(home, 'gsheet', 'token.json'),
  JSON.stringify({ email: 'me@example.com', access_token: 'fake', refresh_token: 'fake-r', expires_at: Date.now() + 3_600_000 }),
);
const c = await import('../src/commands.js');
const d = await import('../src/drive.js');

test.after(() => rm(home, { recursive: true, force: true }));

const FILE = {
  id: 's1',
  name: '예산 2027',
  mimeType: 'application/vnd.google-apps.spreadsheet',
  modifiedTime: '2026-12-01T05:00:00.000Z',
  createdTime: '2026-11-01T00:00:00.000Z',
  webViewLink: 'https://docs.google.com/spreadsheets/d/s1/edit',
  owners: [{ displayName: '나', emailAddress: 'me@example.com' }],
};
const SHEET = {
  spreadsheetId: 's1',
  properties: { title: '예산 2027', locale: 'ko_KR' },
  sheets: [
    { properties: { sheetId: 0, title: '요약', index: 0, sheetType: 'GRID', gridProperties: { rowCount: 1000, columnCount: 26 } } },
    { properties: { sheetId: 1, title: '차트', index: 1, sheetType: 'OBJECT' } },
    { properties: { sheetId: 2, title: "팀's", index: 2, sheetType: 'GRID', hidden: true, gridProperties: { rowCount: 50, columnCount: 4 } } },
  ],
  spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/s1/edit',
};
const VALUES = { range: "'요약'!A1:C3", majorDimension: 'ROWS', values: [['항목', '금액', '메모'], ['서버', '1,000', 'a,"b"'], ['합계']] };

const calls = [];
globalThis.fetch = async (url, init) => {
  const u = new URL(url);
  calls.push({ url: u, method: init?.method });
  let body;
  if (u.pathname === '/drive/v3/files') body = { files: [FILE] };
  else if (u.pathname === '/v4/spreadsheets/s1' && u.searchParams.get('fields')) body = { sheets: SHEET.sheets.map((s) => ({ properties: { title: s.properties.title, sheetType: s.properties.sheetType } })) };
  else if (u.pathname === '/v4/spreadsheets/s1') body = SHEET;
  else if (u.pathname.startsWith('/v4/spreadsheets/s1/values/')) body = VALUES;
  else throw new Error(`모르는 요청: ${u}`);
  return new Response(JSON.stringify(body), { status: 200 });
};

async function capture(fn) {
  let text = '';
  const write = c.io.write;
  c.io.write = (s) => { text += s; };
  try {
    await fn();
  } finally {
    c.io.write = write;
  }
  return text;
}

const oneLine = (text) => {
  assert.ok(text.endsWith('\n'));
  assert.equal(text.slice(0, -1).includes('\n'), false, '한 줄이어야 함');
  return JSON.parse(text);
};
const last = () => calls.at(-1).url;

test('모든 요청은 GET', async () => {
  await capture(() => c.cmdList([], {}));
  await capture(() => c.cmdShow(['s1'], {}));
  await capture(() => c.cmdRead(['s1'], {}));
  assert.ok(calls.length >= 3);
  for (const call of calls) assert.equal(call.method, 'GET');
});

test('list: 스프레드시트만, 휴지통 빼고, 최신순으로 Drive 에서 찾는다', async () => {
  const text = await capture(() => c.cmdList(['예산'], { max: '5' }));
  const q = last().searchParams;
  assert.equal(q.get('q'), "trashed = false and mimeType = 'application/vnd.google-apps.spreadsheet' and name contains '예산'");
  assert.equal(q.get('orderBy'), 'modifiedTime desc');
  assert.equal(q.get('pageSize'), '5');
  assert.match(text, /^\d{2}-\d{2} \d{2}:\d{2} 예산 2027 #s1\n$|^2026-12-01 예산 2027 #s1\n$/);
});

test('list --json: Drive 응답의 files 그대로 한 줄, --raw 는 들여쓰기', async () => {
  assert.deepEqual(oneLine(await capture(() => c.cmdList([], { json: true }))), [FILE]);
  const raw = await capture(() => c.cmdList([], { json: true, raw: true }));
  assert.equal(raw, JSON.stringify([FILE], null, 2) + '\n');
});

test('show: 탭 목록과 크기', async () => {
  const text = await capture(() => c.cmdShow(['https://docs.google.com/spreadsheets/d/s1/edit#gid=0'], {}));
  assert.equal(text, [
    '예산 2027',
    'https://docs.google.com/spreadsheets/d/s1/edit',
    '탭 3개',
    '  요약  1000행 26열',
    '  차트  (차트)',
    "  팀's  50행 4열 (숨김)",
    '#s1',
    '',
  ].join('\n'));
});

test('show --json: API 응답 그대로 한 줄', async () => {
  assert.deepEqual(oneLine(await capture(() => c.cmdShow(['s1'], { json: true }))), SHEET);
});

test('read: 탭을 안 주면 첫 표 탭 전체, 칸은 탭으로 나눈다', async () => {
  const text = await capture(() => c.cmdRead(['s1'], {}));
  assert.equal(decodeURIComponent(last().pathname), "/v4/spreadsheets/s1/values/'요약'");
  assert.equal(text, '항목\t금액\t메모\n서버\t1,000\ta,"b"\n합계\n');
});

test('read --sheet --range: 탭 이름을 따옴표로 묶는다', async () => {
  await capture(() => c.cmdRead(['s1'], { sheet: "팀's", range: 'A1:B2' }));
  assert.equal(decodeURIComponent(last().pathname), "/v4/spreadsheets/s1/values/'팀''s'!A1:B2");
  await capture(() => c.cmdRead(['s1'], { sheet: '무시', range: "'요약'!C:C" }));
  assert.equal(decodeURIComponent(last().pathname), "/v4/spreadsheets/s1/values/'요약'!C:C");
});

test('read --csv: RFC 4180, 짧은 행은 빈 칸으로 채운다', async () => {
  const text = await capture(() => c.cmdRead(['s1'], { csv: true }));
  assert.equal(text, '항목,금액,메모\n서버,"1,000","a,""b"""\n합계,,\n');
});

test('read --json: values 응답 그대로 한 줄', async () => {
  assert.deepEqual(oneLine(await capture(() => c.cmdRead(['s1'], { json: true }))), VALUES);
});

test('read --csv --json 은 함께 못 쓴다, id 가 없으면 사용법', async () => {
  await assert.rejects(c.cmdRead(['s1'], { csv: true, json: true }), /함께 쓸 수 없습니다/);
  await assert.rejects(c.cmdRead([], {}), /사용법: gsheet read/);
});

test('buildQuery: 따옴표와 역슬래시를 escape, 폴더와 시각 조건', () => {
  assert.equal(
    d.buildQuery({ name: "a'b\\c", folder: 'f1', since: new Date('2026-12-01T00:00:00Z'), mimeType: 'image/' }),
    "trashed = false and mimeType contains 'image/' and name contains 'a\\'b\\\\c' and 'f1' in parents and modifiedTime > '2026-12-01T00:00:00.000Z'",
  );
});

test('parseId: id, 주소, #id', () => {
  assert.equal(d.parseId('abc_-1'), 'abc_-1');
  assert.equal(d.parseId('#abc'), 'abc');
  assert.equal(d.parseId('https://docs.google.com/document/d/AbC-1_x/edit?tab=t.0'), 'AbC-1_x');
  assert.equal(d.parseId('https://drive.google.com/open?id=Zz9'), 'Zz9');
});

test('parseMax, whenText', () => {
  assert.equal(d.parseMax(undefined), d.DEFAULT_MAX);
  assert.throws(() => d.parseMax('0'), /--max/);
  const now = new Date(2026, 11, 3, 12, 0);
  assert.equal(d.whenText(new Date(2026, 0, 2, 9, 5).toISOString(), now), '01-02 09:05');
  assert.equal(d.whenText(new Date(2025, 0, 2, 9, 5).toISOString(), now), '2025-01-02');
});
