import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MANIFEST, planSync, runSync } from '../src/sync.js';

const node = (etag, size = 1, content = 'x') => ({ type: 'file', etag, size, modified: '2026-12-01T00:00:00.000Z', content });

test('planSync: 새 파일, 바뀐 파일, 로컬에서 없어진 파일, 원격에서 없어진 파일, 남의 파일', () => {
  const remote = new Map([
    ['new.md', node('n1')],
    ['same.md', node('s1')],
    ['edited.md', node('e2')],
    ['resized.md', node('r1', 5)],
    ['lost.md', node('l1')],
    ['theirs.md', node('t1')],
    [MANIFEST, node('m1')],
  ]);
  const manifest = {
    files: {
      'same.md': { etag: 's1', size: 1 },
      'edited.md': { etag: 'e1', size: 1 },
      'resized.md': { etag: 'r1', size: 1 },
      'lost.md': { etag: 'l1', size: 1 },
      'gone.md': { etag: 'g1', size: 1 },
    },
  };
  // 로컬에 있는 것. lost.md 는 누가 지웠고, theirs.md 는 sync 가 만들지 않은 파일, mine.txt 는 원격에도 목록에도 없다.
  const local = new Set(['same.md', 'edited.md', 'resized.md', 'theirs.md', 'mine.txt']);
  assert.deepEqual(planSync(remote, manifest, local), {
    add: ['new.md'],
    change: ['edited.md', 'lost.md', 'resized.md'],
    remove: ['gone.md'],
    conflict: [MANIFEST, 'theirs.md'],
    unchanged: 1,
  });
});

test('planSync: 끝나지 않은 받기(etag null)는 다시 받는다', () => {
  const plan = planSync(new Map([['a.md', node('a1')]]), { files: { 'a.md': { etag: null, size: null } } }, new Set(['a.md']));
  assert.deepEqual(plan.change, ['a.md']);
});

// walk 와 download 만 있는 가짜 Drive. remote 를 바꾸면 다음 sync 가 본다.
function fakeDrive(remote, { failOnce = new Set() } = {}) {
  return {
    remote,
    downloads: [],
    async walk() {
      const files = new Map(Object.entries(this.remote));
      const dirs = [...new Set([...files.keys()].filter((p) => p.includes('/')).map((p) => p.slice(0, p.lastIndexOf('/'))))];
      return { files, dirs, skipped: [] };
    },
    async download(n, path) {
      const rel = Object.entries(this.remote).find(([, v]) => v === n)[0];
      if (failOnce.delete(rel)) throw new Error('network');
      this.downloads.push(rel);
      await writeFile(path, n.content);
    },
  };
}

async function tree(dir, base = '') {
  const out = {};
  for (const e of await readdir(join(dir, base), { withFileTypes: true })) {
    const rel = base ? `${base}/${e.name}` : e.name;
    if (e.isDirectory()) Object.assign(out, await tree(dir, rel), { [`${rel}/`]: '' });
    else if (e.name !== MANIFEST) out[rel] = await readFile(join(dir, rel), 'utf8');
  }
  return out;
}

test('runSync: 받고, 바뀐 것만 다시 받고, 원격에서 없어진 sync 파일과 빈 폴더만 지우고, 남의 파일은 두고, 다시 돌려도 같다', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'icloud-sync-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await writeFile(join(dir, 'mine.txt'), 'local only');
  await writeFile(join(dir, 'theirs.md'), 'local version');
  const drive = fakeDrive({
    'Note.md': node('n1', 4, 'note'),
    'Daily/d1.md': node('d1', 2, 'd1'),
    'theirs.md': node('t1', 6, 'remote'),
  });

  const first = await runSync(drive, {}, 'Obsidian/V', dir);
  assert.deepEqual([first.add, first.conflict], [['Daily/d1.md', 'Note.md'], ['theirs.md']]);
  assert.deepEqual(await tree(dir), { 'Note.md': 'note', 'Daily/d1.md': 'd1', 'Daily/': '', 'mine.txt': 'local only', 'theirs.md': 'local version' });
  const manifest = JSON.parse(await readFile(join(dir, MANIFEST), 'utf8'));
  assert.equal(manifest.remote, 'Obsidian/V');
  assert.deepEqual(Object.keys(manifest.files).sort(), ['Daily/d1.md', 'Note.md']);
  assert.deepEqual(manifest.files['Note.md'], { etag: 'n1', size: 4, mtime: '2026-12-01T00:00:00.000Z' });

  drive.downloads.length = 0;
  const again = await runSync(drive, {}, 'Obsidian/V', dir);
  assert.deepEqual([drive.downloads, again.unchanged], [[], 2], '바뀐 게 없으면 받지 않는다');

  drive.remote = { 'Note.md': node('n2', 5, 'note2'), 'theirs.md': drive.remote['theirs.md'] };
  const third = await runSync(drive, {}, 'Obsidian/V', dir);
  assert.deepEqual([third.change, third.remove], [['Note.md'], ['Daily/d1.md']]);
  assert.deepEqual(await tree(dir), { 'Note.md': 'note2', 'mine.txt': 'local only', 'theirs.md': 'local version' });
});

test('runSync: 받다 실패한 파일은 목록 파일에 sync 것으로 남아 다음에 받는다 (남의 파일로 보지 않는다)', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'icloud-sync-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const drive = fakeDrive({ 'a.md': node('a1', 1, 'a'), 'b.md': node('b1', 1, 'b') }, { failOnce: new Set(['b.md']) });
  const first = await runSync(drive, {}, 'R', dir);
  assert.deepEqual(first.failed, [{ path: 'b.md', error: 'network' }]);
  assert.deepEqual(JSON.parse(await readFile(join(dir, MANIFEST), 'utf8')).files['b.md'], { etag: null, size: null, mtime: null });
  // 멈춘 사이 누가 같은 이름으로 반쯤 쓴 파일이 남았어도 sync 것이다.
  await writeFile(join(dir, 'b.md'), 'partial');
  const second = await runSync(drive, {}, 'R', dir);
  assert.deepEqual([second.change, second.conflict, second.failed], [['b.md'], [], []]);
  assert.equal(await readFile(join(dir, 'b.md'), 'utf8'), 'b');
});

test('runSync: --dry-run 은 아무것도 쓰지 않고, 다른 원격 폴더의 미러와 폴더 밖 경로가 적힌 목록 파일은 멈춘다', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'icloud-sync-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const drive = fakeDrive({ 'a.md': node('a1') });
  const dry = await runSync(drive, {}, 'R', join(dir, 'out'), { dryRun: true });
  assert.deepEqual(dry.add, ['a.md']);
  assert.deepEqual(await readdir(dir), []);

  await runSync(drive, {}, 'R', dir);
  await assert.rejects(runSync(drive, {}, 'Other', dir), /다른 원격 폴더\(R\)의 미러/);
  await mkdir(join(dir, 'x'));
  await writeFile(join(dir, MANIFEST), JSON.stringify({ version: 1, remote: 'R', files: { '../escape': { etag: 'e' } } }));
  await assert.rejects(runSync(drive, {}, 'R', dir), /폴더 밖을 가리키는 경로/);
});

test('runSync: 분해형(NFD) 원격 이름은 NFC 로 쓰고, 예전 판이 NFD 로 쓴 미러는 다시 받지 않고 NFC 로 옮긴다', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'icloud-sync-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const nfdRel = '한글 폴더/메모.md'.normalize('NFD');
  const nfcRel = '한글 폴더/메모.md'.normalize('NFC');
  const node = { etag: 'e1', size: 2, modified: '2026-01-01T00:00:00Z', content: 'hi' };
  const drive = fakeDrive({ [nfdRel]: node });

  // 예전 판이 남긴 미러: 파일과 목록 파일이 NFD 이름이다.
  await mkdir(join(dir, '한글 폴더'.normalize('NFD')), { recursive: true });
  await writeFile(join(dir, nfdRel), 'hi');
  await writeFile(join(dir, MANIFEST), JSON.stringify({ version: 1, remote: 'R', files: { [nfdRel]: { etag: 'e1', size: 2, mtime: node.modified } } }));

  const r = await runSync(drive, {}, 'R', dir);
  assert.deepEqual(drive.downloads, [], '이미 있는 파일은 다시 받지 않는다');
  assert.deepEqual([r.add, r.change, r.remove], [[], [], []]);
  assert.deepEqual(Object.keys(await tree(dir)).sort(), [`${'한글 폴더'.normalize('NFC')}/`, nfcRel].sort());
  const manifest = JSON.parse(await readFile(join(dir, MANIFEST), 'utf8'));
  assert.deepEqual(Object.keys(manifest.files), [nfcRel]);

  // 새 미러: NFD 원격 이름을 처음부터 NFC 로 쓴다.
  const fresh = join(dir, 'fresh');
  await runSync(fakeDrive({ [nfdRel]: node }), {}, 'R', fresh);
  assert.deepEqual(Object.keys(await tree(fresh)).sort(), [`${'한글 폴더'.normalize('NFC')}/`, nfcRel].sort());
});

test('runSync: 예전 목록 파일의 분해형 이름이 디스크 이름 한도(255바이트)를 넘어도 멈추지 않고 NFC 이름으로 받는다', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'icloud-sync-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const long = '가나다라마바사아자차카타파하'.repeat(6) + '.md'; // NFC 약 255바이트 밑, NFD 는 넘는다
  assert.ok(Buffer.byteLength(long.normalize('NFD')) > 255 && Buffer.byteLength(long.normalize('NFC')) <= 255);
  const node = { etag: 'e1', size: 2, modified: '2026-01-01T00:00:00Z', content: 'hi' };
  await writeFile(join(dir, MANIFEST), JSON.stringify({ version: 1, remote: 'R', files: { [long.normalize('NFD')]: { etag: null, size: null, mtime: null } } }));
  const drive = fakeDrive({ [long.normalize('NFD')]: node });
  const r = await runSync(drive, {}, 'R', dir);
  assert.deepEqual(r.failed, []);
  assert.deepEqual(Object.keys(await tree(dir)), [long.normalize('NFC')]);
});
