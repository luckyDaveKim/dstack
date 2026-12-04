// 쓰기 명령 (append, write). 가짜 로그인 정보와 가짜 fetch 만 쓴다. Google 에는 붙지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = await mkdtemp(join(tmpdir(), 'gsheet-write-'));
process.env.XDG_CONFIG_HOME = home;
await mkdir(join(home, 'gsheet'), { recursive: true });
await writeFile(
  join(home, 'gsheet', 'token.json'),
  JSON.stringify({ email: 'me@example.com', access_token: 'fake', refresh_token: 'fake-r', expires_at: Date.now() + 3_600_000 }),
);
const c = await import('../src/commands.js');
const { parseCsv, parseValues, readStdin } = await import('../src/input.js');

test.after(() => rm(home, { recursive: true, force: true }));

const APPEND = { spreadsheetId: 's1', tableRange: "'요약'!A1:C3", updates: { updatedRange: "'요약'!A4:B5", updatedRows: 2, updatedColumns: 2, updatedCells: 4 } };
const PUT = { spreadsheetId: 's1', updatedRange: "'요약'!A1:B2", updatedRows: 2, updatedColumns: 2, updatedCells: 4 };

let calls = [];
globalThis.fetch = async (url, init) => {
  const u = new URL(url);
  calls.push({ url: u, method: init.method, body: init.body && JSON.parse(init.body), type: init.headers['content-type'] });
  let body;
  if (init.method === 'GET' && u.searchParams.get('fields')) body = { sheets: [{ properties: { title: '요약', sheetType: 'GRID' } }] };
  else if (init.method === 'GET') body = { range: "'요약'!A1:B2", majorDimension: 'ROWS', values: [['옛', '값']] };
  else if (init.method === 'POST') body = APPEND;
  else if (init.method === 'PUT') body = PUT;
  else throw new Error(`모르는 요청: ${init.method} ${u}`);
  return new Response(JSON.stringify(body), { status: 200 });
};

async function run(fn, stdin) {
  let text = '';
  const { write, readStdin: read } = c.io;
  c.io.write = (s) => { text += s; };
  c.io.readStdin = async () => stdin;
  calls = [];
  try {
    await fn();
  } finally {
    Object.assign(c.io, { write, readStdin: read });
  }
  return text;
}

const writes = () => calls.filter((x) => x.method !== 'GET');

test('append: 첫 탭 끝에 CSV 행을 POST values:append 로 더한다', async () => {
  const text = await run(() => c.cmdAppend(['s1'], {}), '서버,1000\n"메모, 쉼표",=A1*2\n');
  const [w] = writes();
  assert.equal(w.method, 'POST');
  assert.equal(decodeURIComponent(w.url.pathname), "/v4/spreadsheets/s1/values/'요약':append");
  assert.equal(w.url.searchParams.get('valueInputOption'), 'USER_ENTERED');
  assert.equal(w.url.searchParams.get('insertDataOption'), 'INSERT_ROWS');
  assert.equal(w.type, 'application/json');
  assert.deepEqual(w.body, { majorDimension: 'ROWS', values: [['서버', '1000'], ['메모, 쉼표', '=A1*2']] });
  assert.equal(text, "더함: '요약'!A4:B5 (2행)\n");
});

test('append --sheet --literal --json: 그 탭, RAW, 응답 그대로 한 줄', async () => {
  const text = await run(() => c.cmdAppend(['s1'], { sheet: '팀', literal: true, json: true }), '[["a",1,true,null]]');
  const [w] = writes();
  assert.equal(calls.length, 1, '탭을 주면 탭 목록을 묻지 않는다');
  assert.equal(decodeURIComponent(w.url.pathname), "/v4/spreadsheets/s1/values/'팀':append");
  assert.equal(w.url.searchParams.get('valueInputOption'), 'RAW');
  assert.deepEqual(w.body.values, [['a', 1, true, '']]);
  assert.equal(text, JSON.stringify(APPEND) + '\n');
});

test('append --dry-run: 바꾸지 않고 더할 행을 보여 준다', async () => {
  const text = await run(() => c.cmdAppend(['s1'], { dryRun: true }), 'a,b\nc\n');
  assert.deepEqual(writes(), []);
  assert.equal(text, "'요약' 탭의 표 끝에 2행 2열을 더합니다. --dry-run 이라 바꾸지 않았습니다.\na\tb\nc\n");
  const json = await run(() => c.cmdAppend(['s1'], { dryRun: true, json: true }), 'a,b\n');
  assert.deepEqual(writes(), []);
  assert.deepEqual(JSON.parse(json), { dryRun: true, range: "'요약'", valueInputOption: 'USER_ENTERED', values: [['a', 'b']] });
});

test('write: --range 에 PUT 으로 쓴다', async () => {
  const text = await run(() => c.cmdWrite(['s1'], { sheet: '요약', range: 'A1:B2' }), 'x,y\n1,2\n');
  const [w] = writes();
  assert.equal(w.method, 'PUT');
  assert.equal(decodeURIComponent(w.url.pathname), "/v4/spreadsheets/s1/values/'요약'!A1:B2");
  assert.deepEqual(w.body, { majorDimension: 'ROWS', values: [['x', 'y'], ['1', '2']] });
  assert.equal(text, "씀: '요약'!A1:B2 (2행 2열, 4칸)\n");
});

test('write --dry-run: 지금 값과 바꿀 값을 보여 주고 바꾸지 않는다', async () => {
  const text = await run(() => c.cmdWrite(['s1'], { range: 'A1:B2', dryRun: true }), 'x,y\n');
  assert.deepEqual(writes(), []);
  assert.equal(text, [
    "'요약'!A1:B2 에 1행 2열을 씁니다. --dry-run 이라 바꾸지 않았습니다.",
    '지금 값:', '옛\t값', '바꿀 값:', 'x\ty', '',
  ].join('\n'));
  const json = JSON.parse(await run(() => c.cmdWrite(['s1'], { range: 'A1:B2', dryRun: true, json: true }), 'x,y\n'));
  assert.deepEqual(json, { dryRun: true, range: 'A1:B2', valueInputOption: 'USER_ENTERED', current: [['옛', '값']], values: [['x', 'y']] });
});

test('write: --range 가 없거나 입력이 비면 쓰지 않고 실패한다', async () => {
  await assert.rejects(run(() => c.cmdWrite(['s1'], {}), 'a\n'), /--range 를 주세요/);
  await assert.rejects(run(() => c.cmdWrite(['s1'], { range: 'A1' }), '  \n'), /표준 입력이 비었습니다/);
  await assert.rejects(run(() => c.cmdAppend(['s1'], {}), '{"x":1}'), /JSON 은 행 배열/);
  assert.deepEqual(writes(), []);
});

test('parseCsv: 따옴표, "", 따옴표 안 줄바꿈, CRLF, 빈 칸', () => {
  assert.deepEqual(parseCsv('a,"b,c","d""e"\r\n"f\ng",,\n'), [['a', 'b,c', 'd"e'], ['f\ng', '', '']]);
  assert.deepEqual(parseCsv('x'), [['x']]);
  assert.throws(() => parseCsv('"a'), /닫히지 않았습니다/);
});

test('parseValues: BOM, JSON 객체의 values, 칸 안의 객체는 거절', () => {
  assert.deepEqual(parseValues('﻿a,b\n'), [['a', 'b']]);
  assert.deepEqual(parseValues('{"values":[[1]]}'), [[1]]);
  assert.throws(() => parseValues('[[{"a":1}]]'), /JSON 칸에는/);
  assert.throws(() => parseValues('[1,2]'), /행 배열/);
});

test('readStdin: 터미널이면 안내, 아니면 모두 읽는다', async () => {
  await assert.rejects(readStdin({ isTTY: true }), /표준 입력으로 주세요/);
  assert.equal(await readStdin(Readable.from([Buffer.from('가,'), Buffer.from('나')])), '가,나');
});
