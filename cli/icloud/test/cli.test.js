// icloud 명령을 실제로 띄워 가짜 Apple 서버에 로그인, 2단계 인증, 목록, 내려받기, sync 를 끝까지 해 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeApple } from './fake-apple.js';

const BIN = fileURLToPath(new URL('../bin/icloud.js', import.meta.url));
const home = await mkdtemp(join(tmpdir(), 'icloud-cli-'));
const apple = await new FakeApple().start();
test.after(async () => {
  await apple.stop();
  await rm(home, { recursive: true, force: true });
});

function icloud(args, input = '') {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, XDG_CONFIG_HOME: join(home, 'config'), ICLOUD_IDMSA_URL: apple.url, ICLOUD_SETUP_URL: apple.url, TZ: 'Asia/Seoul' };
    delete env.ICLOUD_ACCOUNT;
    const p = spawn(process.execPath, [BIN, ...args], { env, stdio: 'pipe' });
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (d) => (stdout += d));
    p.stderr.on('data', (d) => (stderr += d));
    p.on('error', reject);
    p.on('close', (code) => resolve({ code, stdout, stderr }));
    p.stdin.end(input);
  });
}

const lines = (s) => s.trim().split('\n');
const sessionFile = join(home, 'config', 'icloud', 'session.me.json');
const vault = join(home, 'vault');
const find = (name) => {
  const walk = (n) => (n.name === name ? n : (n.children ?? []).map(walk).find(Boolean));
  return apple.drive.apps.map(walk).find(Boolean);
};

test('로그인 전에는 끝 코드 2 와 icloud auth 안내', async () => {
  const r = await icloud(['ls']);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /`icloud auth` 를 먼저 실행하세요/);
});

test('auth: Apple ID, 비밀번호, 기기 코드로 로그인하고 비밀번호 없는 세션을 600 으로 저장', async () => {
  const r = await icloud(['auth'], 'me@example.com\npw\n123456\n');
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, 'me 계정으로 로그인했습니다 (me@example.com). 기본 계정입니다.\n');
  assert.match(r.stderr, /Apple ID: [\s\S]*비밀번호: [\s\S]*코드 6자리 또는 글자: /);
  assert.equal((await stat(sessionFile)).mode & 0o777, 0o600);
  const saved = await readFile(sessionFile, 'utf8');
  assert.ok(!saved.includes('"pw"'));
  assert.ok(apple.trustTokens.has(JSON.parse(saved).trustToken));

  assert.deepEqual(JSON.parse((await icloud(['accounts', '--json'])).stdout), [{ name: 'me', appleId: 'me@example.com', default: true }]);
  assert.equal((await icloud(['accounts'])).stdout, '*me me@example.com\n');
});

test('ls: Drive 맨 위, 앱 보관함, 앱 보관함 안 (루트에 없는 Obsidian 은 앱 보관함에서 찾는다)', async () => {
  assert.deepEqual(lines((await icloud(['ls'])).stdout), ['Documents/', 'Keynote/ (앱 보관함 com.apple.Keynote)']);
  assert.deepEqual(lines((await icloud(['ls', '--apps'])).stdout), ['Keynote/ (앱 보관함 com.apple.Keynote)', 'Obsidian/ (앱 보관함 iCloud.md.obsidian)']);
  assert.deepEqual(lines((await icloud(['ls', 'Obsidian'])).stdout), ['MyVault/']);
  assert.deepEqual(lines((await icloud(['ls', 'Documents'])).stdout), ['report.pdf (3B, 2026-11-30 10:02)']);
  const items = JSON.parse((await icloud(['ls', 'iCloud.md.obsidian/MyVault', '--json'])).stdout);
  assert.deepEqual(items.map((n) => [n.name, n.type]), [['.obsidian', 'folder'], ['Daily', 'folder'], ['empty.md', 'file'], ['Note.md', 'file']]);
  assert.deepEqual(items[3], {
    name: 'Note.md', type: 'file', size: 7, modified: '2026-12-01T09:00:00.000Z', etag: 'N1::1', zone: 'iCloud.md.obsidian', id: 'N1', drivewsid: 'FILE::iCloud.md.obsidian::N1',
  });
  const missing = await icloud(['ls', 'Nope']);
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /없습니다: Nope\. \/ 에 있는 것: Documents, Keynote\. 앱 보관함은 `icloud ls --apps`/);
});

test('get: 파일 하나를 -o 로, - 면 stdout 으로, 있는 파일은 덮어쓰지 않는다', async () => {
  const target = join(home, 'r.pdf');
  const r = await icloud(['get', 'Documents/report.pdf', '-o', target]);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stdout, `${target}\n`);
  assert.equal(await readFile(target, 'utf8'), 'PDF');
  assert.equal((await stat(target)).mtime.toISOString(), '2026-11-30T01:02:03.000Z');
  assert.equal((await icloud(['get', 'Obsidian/MyVault/Note.md', '-o', '-'])).stdout, '# Note\n');
  const again = await icloud(['get', 'Documents/report.pdf', '-o', target]);
  assert.equal(again.code, 1);
  assert.match(again.stderr, /덮어쓰지 않았습니다/);
  assert.equal((await icloud(['get', 'Documents'])).code, 1);
});

test('sync: --dry-run 은 쓰지 않고, 처음엔 전부 받고, 바뀐 것만 받고 없어진 것만 지우며 남의 파일은 둔다', async () => {
  const dry = await icloud(['sync', 'Obsidian/MyVault', vault, '--dry-run', '--json']);
  assert.equal(dry.code, 0, dry.stderr);
  assert.deepEqual(JSON.parse(dry.stdout).added, ['.obsidian/app.json', 'Daily/2026-12-01.md', 'Note.md', 'empty.md']);
  await assert.rejects(stat(vault));

  const first = await icloud(['sync', 'Obsidian/MyVault', vault]);
  assert.equal(first.code, 0, first.stderr);
  assert.deepEqual(lines(first.stdout), [
    '+ .obsidian/app.json', '+ Daily/2026-12-01.md', '+ Note.md', '+ empty.md', '새 파일 4, 바뀐 파일 0, 지운 파일 0, 그대로 0',
  ]);
  assert.equal(await readFile(join(vault, 'Note.md'), 'utf8'), '# Note\n');
  assert.equal(await readFile(join(vault, 'empty.md'), 'utf8'), '');
  assert.equal(await readFile(join(vault, '.obsidian', 'app.json'), 'utf8'), '{}');
  await writeFile(join(vault, 'local-only.md'), 'mine');

  const note = find('Note');
  Object.assign(note, { content: '# Note v2\n', size: 10, etag: 'N1::2' });
  const daily = find('Daily');
  daily.children = [];
  find('MyVault').children.push({ ...note, drivewsid: 'FILE::iCloud.md.obsidian::N3', docwsid: 'N3', name: 'New', content: 'new', size: 3, etag: 'N3::1' });
  apple.requests.length = 0;
  const second = await icloud(['sync', 'Obsidian/MyVault', vault, '--json']);
  assert.equal(second.code, 0, second.stderr);
  const r = JSON.parse(second.stdout);
  assert.deepEqual([r.added, r.changed, r.removed, r.unchanged, r.conflicts, r.failed], [['New.md'], ['Note.md'], ['Daily/2026-12-01.md'], 2, [], []]);
  assert.equal(await readFile(join(vault, 'Note.md'), 'utf8'), '# Note v2\n');
  assert.equal(await readFile(join(vault, 'local-only.md'), 'utf8'), 'mine');
  assert.deepEqual((await readdir(join(vault, 'Daily'))), []);
  assert.equal(apple.requests.filter((q) => q.path.includes('/download/')).length, 2, '바뀐 파일과 새 파일만 받는다');

  // iCloud 쪽에는 목록, 내려받기, 세션 확인만 보낸다.
  const allowed = /^(POST \/drivews\/retrieveItemDetailsInFolders|GET \/drivews\/retrieveAppLibraries|GET \/docws\/ws\/[^/]+\/download\/by_id|GET \/content\/.+|POST \/setup\/ws\/1\/(validate|accountLogin))$/;
  assert.deepEqual(apple.requests.map((q) => `${q.method} ${q.path}`).filter((p) => !allowed.test(p)), []);
});

test('세션: 쿠키가 끝나면 세션 토큰으로 다시 열고, 세션 토큰도 끝나면 끝 코드 2 와 다시 로그인할 명령', async () => {
  apple.expireWeb();
  const renewed = await icloud(['ls', 'Obsidian']);
  assert.equal(renewed.code, 0, renewed.stderr);

  apple.expireAll();
  const r = await icloud(['sync', 'Obsidian/MyVault', vault]);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /iCloud 세션이 끝났습니다 .*다시 로그인하세요: icloud auth -a me --user me@example\.com/);

  const again = await icloud(['auth', '-a', 'me', '--user', 'me@example.com'], 'pw\n');
  assert.equal(again.code, 0, again.stderr);
  assert.doesNotMatch(again.stderr, /코드/, '신뢰 토큰이 살아 있으면 2단계 인증을 다시 묻지 않는다');
  assert.equal((await icloud(['sync', 'Obsidian/MyVault', vault])).code, 0);
});

test('auth --logout: 이 계정의 세션 파일만 지운다', async () => {
  const r = await icloud(['auth', '--logout']);
  assert.equal(r.stdout, 'me 계정의 세션 파일을 지웠습니다.\n');
  await assert.rejects(stat(sessionFile));
  assert.equal((await icloud(['ls'])).code, 2);
});
