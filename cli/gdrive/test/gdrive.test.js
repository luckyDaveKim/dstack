// 명령 출력, 내려받기, 올리기. 가짜 로그인 정보와 가짜 fetch 만 쓴다. Google 에는 붙지 않는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = await mkdtemp(join(tmpdir(), 'gdrive-cmd-'));
process.env.XDG_CONFIG_HOME = home;
await mkdir(join(home, 'gdrive'), { recursive: true });
await writeFile(
  join(home, 'gdrive', 'token.json'),
  JSON.stringify({ email: 'me@example.com', access_token: 'fake', refresh_token: 'fake-r', expires_at: Date.now() + 3_600_000 }),
);
const c = await import('../src/commands.js');
const work = join(home, 'work');
await mkdir(work);

test.after(() => rm(home, { recursive: true, force: true }));

const G = 'application/vnd.google-apps.';
const FILES = {
  doc1: { id: 'doc1', name: '회의록', mimeType: `${G}document`, modifiedTime: '2026-12-01T05:00:00.000Z', webViewLink: 'https://docs.google.com/document/d/doc1/edit' },
  sh1: { id: 'sh1', name: '예산', mimeType: `${G}spreadsheet` },
  bin1: { id: 'bin1', name: '사진.png', mimeType: 'image/png', size: '2048' },
  dir1: { id: 'dir1', name: '자료', mimeType: `${G}folder` },
  cut1: { id: 'cut1', name: '바로', mimeType: `${G}shortcut`, shortcutDetails: { targetId: 'doc1' } },
  form1: { id: 'form1', name: '설문', mimeType: `${G}form` },
  draw1: { id: 'draw1', name: '그림', mimeType: `${G}drawing` },
};
const SHOW = {
  ...FILES.doc1, createdTime: '2026-11-01T00:00:00.000Z', size: '1536', parents: ['dir1'],
  owners: [{ displayName: '나', emailAddress: 'me@example.com' }], lastModifyingUser: { displayName: '홍길동' },
};
const NEW = { id: 'new1', name: 'a.txt', mimeType: 'text/plain', webViewLink: 'https://drive.google.com/file/d/new1/view' };

let calls = [];
let listed = [FILES.doc1];
globalThis.fetch = async (url, init) => {
  const u = new URL(url);
  const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
  calls.push({ url: u, method: init.method, headers: init.headers, body });
  const ok = (v, extra = {}) => new Response(typeof v === 'string' ? v : JSON.stringify(v), { status: 200, ...extra });
  const p = u.pathname;
  if (init.method === 'GET' && p === '/drive/v3/files') return ok({ files: listed });
  if (init.method === 'GET' && p.endsWith('/export')) return ok(`${p.split('/')[4]} as ${u.searchParams.get('mimeType')}`);
  if (init.method === 'GET' && u.searchParams.get('alt') === 'media') return ok('PNGDATA');
  if (init.method === 'GET' && p.startsWith('/drive/v3/files/')) {
    const id = p.split('/').pop();
    return ok(id === 'doc1' && !u.searchParams.get('fields')?.includes('shortcutDetails') ? SHOW : FILES[id]);
  }
  if (init.method === 'POST' && p === '/upload/drive/v3/files') return new Response(null, { status: 200, headers: { location: 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&upload_id=U1' } });
  if (init.method === 'PUT' && u.searchParams.get('upload_id') === 'U1') return ok(NEW);
  if (init.method === 'POST' && p === '/drive/v3/files') return ok({ id: 'dirNew', name: body.name, mimeType: body.mimeType, webViewLink: 'https://drive.google.com/drive/folders/dirNew' });
  throw new Error(`모르는 요청: ${init.method} ${u}`);
};

async function capture(fn) {
  let text = '';
  const write = c.io.write;
  c.io.write = (s) => { text += s; };
  calls = [];
  try {
    await fn();
  } finally {
    c.io.write = write;
  }
  return text;
}
const writes = () => calls.filter((x) => x.method !== 'GET');

test('읽기 명령은 GET 만', async () => {
  await capture(() => c.cmdList([], {}));
  await capture(() => c.cmdShow(['doc1'], {}));
  await capture(() => c.cmdDownload(['doc1'], { output: join(work, 'r.pdf') }));
  assert.deepEqual(writes(), []);
});

test('list: 종류, 폴더, 시각, 검색어로 찾고 최신순', async () => {
  const text = await capture(() => c.cmdList(['보고'], {
    type: 'image', folder: 'https://drive.google.com/drive/folders/dir1', since: '2026-12-01T00:00:00Z', max: '5',
  }));
  const q = calls[0].url.searchParams;
  assert.equal(q.get('q'), "trashed = false and mimeType contains 'image/' and name contains '보고' and 'dir1' in parents and modifiedTime > '2026-12-01T00:00:00.000Z'");
  assert.equal(q.get('orderBy'), 'modifiedTime desc');
  assert.equal(q.get('pageSize'), '5');
  assert.match(q.get('fields'), /files\(id,name,mimeType,modifiedTime,.*webViewLink/);
  assert.match(text, / \[문서\] 회의록 #doc1\n$/);
});

test('list --since --json: 바뀌지 않는 id, 이름, 종류, 바뀐 때, 링크를 한 줄로', async () => {
  const text = await capture(() => c.cmdList([], { since: '7d', json: true }));
  assert.equal(text, JSON.stringify([FILES.doc1]) + '\n');
  const [f] = JSON.parse(text);
  for (const k of ['id', 'name', 'mimeType', 'modifiedTime', 'webViewLink']) assert.ok(f[k], k);
  await assert.rejects(c.cmdList([], { type: 'zzz' }), /모르는 종류/);
  await capture(() => c.cmdList([], { type: 'application/zip' }));
  assert.match(calls[0].url.searchParams.get('q'), /mimeType = 'application\/zip'/);
});

test('show: 파일 정보, --json 은 응답 그대로', async () => {
  const text = await capture(() => c.cmdShow(['doc1'], {}));
  const lines = text.split('\n');
  assert.deepEqual([lines[0], lines[1], lines[2]], ['회의록', `종류: 문서 (${G}document)`, '크기: 1.5 KB']);
  assert.match(lines[3], /^바뀐 때: 2026-12-01 \d\d:00 \(홍길동\)$/);
  assert.ok(text.includes('주인: 나 <me@example.com>\n폴더: #dir1\nhttps://docs.google.com/document/d/doc1/edit\n#doc1\n'));
  assert.equal(await capture(() => c.cmdShow(['doc1'], { json: true })), JSON.stringify(SHOW) + '\n');
});

test('download: Google 문서는 기본 PDF, --text 면 글자, 시트는 csv', async () => {
  let text = await capture(() => c.cmdDownload(['doc1'], { output: work }));
  assert.equal(await readFile(join(work, '회의록.pdf'), 'utf8'), 'doc1 as application/pdf');
  assert.equal(text, `받음: ${join(work, '회의록.pdf')} (23 B)\n`);
  await capture(() => c.cmdDownload(['doc1'], { output: work, text: true }));
  assert.equal(await readFile(join(work, '회의록.txt'), 'utf8'), 'doc1 as text/plain');
  text = await capture(() => c.cmdDownload(['sh1'], { output: `${work}/`, text: true, json: true }));
  assert.equal(await readFile(join(work, '예산.csv'), 'utf8'), 'sh1 as text/csv');
  assert.deepEqual(JSON.parse(text), { ...FILES.sh1, path: join(work, '예산.csv'), bytes: 15 });
});

test('download: 일반 파일은 alt=media 로 그대로, 있는 파일은 덮어쓰지 않는다', async () => {
  const dest = join(work, 'p.png');
  await capture(() => c.cmdDownload(['bin1'], { output: dest }));
  assert.equal(await readFile(dest, 'utf8'), 'PNGDATA');
  await assert.rejects(capture(() => c.cmdDownload(['bin1'], { output: dest })), /이미 있는 파일입니다/);
  await assert.rejects(c.cmdDownload(['bin1'], { output: join(work, 'q.png'), text: true }), /--text 는 Google 문서/);
});

test('download -o -: 표준 출력으로', async () => {
  const sink = new PassThrough();
  let got = '';
  sink.on('data', (d) => { got += d; });
  const stdout = c.io.stdout;
  c.io.stdout = sink;
  try {
    await c.cmdDownload(['bin1'], { output: '-' });
  } finally {
    c.io.stdout = stdout;
  }
  assert.equal(got, 'PNGDATA');
});

test('download: 폴더, 바로가기, 설문은 받지 않고, 그림은 PDF 만', async () => {
  await assert.rejects(c.cmdDownload(['dir1'], {}), /폴더는 내려받을 수 없습니다/);
  await assert.rejects(c.cmdDownload(['cut1'], {}), /gdrive download doc1/);
  await assert.rejects(c.cmdDownload(['form1'], {}), /내려받을 수 없습니다: 설문/);
  await assert.rejects(c.cmdDownload(['draw1'], { text: true }), /글자로 바꿀 수 없습니다/);
});

test('upload: resumable 로 정보를 보내고, 받은 주소로 내용을 PUT', async () => {
  const src = join(work, 'a.txt');
  await writeFile(src, '안녕');
  const text = await capture(() => c.cmdUpload([src], { folder: 'dir1' }));
  const [start, put] = writes();
  assert.equal(start.method, 'POST');
  assert.equal(start.url.searchParams.get('uploadType'), 'resumable');
  assert.deepEqual(start.body, { name: 'a.txt', parents: ['dir1'] });
  assert.equal(start.headers['x-upload-content-type'], 'text/plain');
  assert.equal(start.headers['x-upload-content-length'], '6');
  assert.equal(put.method, 'PUT');
  assert.equal(put.url.searchParams.get('upload_id'), 'U1');
  assert.equal(await put.body.text(), '안녕');
  assert.equal(text, '올림: a.txt https://drive.google.com/file/d/new1/view #new1\n');
});

test('upload --dry-run: 올리지 않고 어디에 무엇을 올릴지, 같은 이름이 있는지 보여 준다', async () => {
  const src = join(work, 'a.txt');
  listed = [{ id: 'old1', name: '새 이름.txt' }];
  const text = await capture(() => c.cmdUpload([src], { folder: 'dir1', name: '새 이름.txt', dryRun: true }));
  listed = [FILES.doc1];
  assert.deepEqual(writes(), []);
  const q = calls.find((x) => x.url.pathname === '/drive/v3/files').url.searchParams.get('q');
  assert.equal(q, "trashed = false and name = '새 이름.txt' and 'dir1' in parents");
  assert.equal(text, `올립니다: ${src} (6 B, text/plain) → 자료 / 새 이름.txt. --dry-run 이라 바꾸지 않았습니다.\n` +
    '같은 이름이 이미 1개 있습니다 (#old1). 덮어쓰지 않고 하나 더 만듭니다.\n');
  await assert.rejects(c.cmdUpload([join(work, '없음')], {}), /올릴 파일이 없습니다/);
  await assert.rejects(capture(() => c.cmdUpload([src], { folder: 'doc1', dryRun: true })), /폴더가 아닙니다/);
});

test('mkdir: 폴더 종류로 POST, --dry-run 은 만들지 않는다', async () => {
  const text = await capture(() => c.cmdMkdir(['새', '폴더'], {}));
  const [w] = writes();
  assert.deepEqual(w.body, { name: '새 폴더', mimeType: `${G}folder` });
  assert.equal(text, '만듦: 폴더 새 폴더 https://drive.google.com/drive/folders/dirNew #dirNew\n');
  listed = [];
  const dry = await capture(() => c.cmdMkdir(['새'], { dryRun: true, json: true }));
  listed = [FILES.doc1];
  assert.deepEqual(writes(), []);
  assert.deepEqual(JSON.parse(dry), { dryRun: true, metadata: { name: '새', mimeType: `${G}folder` }, existing: [] });
  assert.match(calls.at(-1).url.searchParams.get('q'), /'root' in parents and mimeType = 'application\/vnd\.google-apps\.folder'/);
});

test('sizeText, guessMime, kindLabel, outPath', async () => {
  assert.equal(c.sizeText(10), '10 B');
  assert.equal(c.sizeText(5 * 1024 * 1024), '5.0 MB');
  assert.equal(c.sizeText(300 * 1024), '300 KB');
  assert.equal(c.guessMime('x.PDF'), 'application/pdf');
  assert.equal(c.guessMime('x.unknown'), 'application/octet-stream');
  assert.equal(c.kindLabel('image/jpeg'), '이미지');
  assert.equal(c.kindLabel(`${G}jam`), 'jam');
  assert.equal(await c.outPath('a/b', undefined), 'a_b');
  assert.equal(await c.outPath('a', work), join(work, 'a'));
  assert.equal(await c.outPath('a', join(work, 'z.bin')), join(work, 'z.bin'));
});
