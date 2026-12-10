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

test('reminders: 목록, 안 끝난 미리 알림, --all, --list, --due 날짜, --json (CloudKit changes/zone 을 syncToken 으로 이어 받는다)', async () => {
  apple.requests.length = 0;
  const lists = await icloud(['reminders', 'lists']);
  assert.equal(lists.code, 0, lists.stderr);
  assert.deepEqual(lines(lists.stdout), ['장보기 (2)', '할 일 (2)']);
  const zone = apple.requests.filter((q) => q.path.endsWith('/changes/zone'));
  assert.deepEqual(zone.map((q) => q.body.zones[0].syncToken), [undefined, 'tok-3', 'tok-6', 'tok-9'], '10개를 3개씩 네 번에 받는다');
  assert.equal(zone[0].body.resultsLimit, 200);
  assert.equal(zone[0].headers['content-type'], 'text/plain');
  assert.deepEqual(JSON.parse((await icloud(['reminders', 'lists', '--json'])).stdout), [
    { id: 'L-SHOP', name: '장보기', open: 2 }, { id: 'L-TODO', name: '할 일', open: 2 },
  ]);

  assert.deepEqual(lines((await icloud(['reminders', 'list'])).stdout), [
    '[ ] 세금 (할 일, 2026-12-01)',
    '[ ] 우유 (장보기, 2026-12-10)',
    '  [ ] 저지방 (장보기)',
    '[ ] !!! 보고서 (할 일, 2026-12-10 15:00, 깃발)',
  ], '하위 항목은 부모 바로 아래에 들여쓴다');
  assert.deepEqual(JSON.parse((await icloud(['reminders', 'list', '--json'])).stdout).map((r) => [r.id, r.parentId]), [
    ['R-TAX', null], ['R-MILK', null], ['R-SKIM', 'R-MILK'], ['R-REPORT', null],
  ]);
  assert.deepEqual(lines((await icloud(['reminders', 'list', '--all', '--list', '할 일'])).stdout), [
    '[ ] 세금 (할 일, 2026-12-01)',
    '[ ] !!! 보고서 (할 일, 2026-12-10 15:00, 깃발)',
    '[x] 끝난 일 (할 일)',
  ]);
  assert.deepEqual(JSON.parse((await icloud(['reminders', 'list', '--due', '2026-12-10', '--list', '할 일', '--json'])).stdout), [{
    id: 'R-REPORT', title: '보고서', notes: '3쪽까지', list: '할 일', listId: 'L-TODO', completed: false, completedAt: null,
    due: '2026-12-10T06:00:00.000Z', allDay: false, timeZone: 'Asia/Seoul', priority: 'high', flagged: true, parentId: null,
    created: '2026-11-01T00:00:00.000Z', modified: '2026-11-02T00:00:00.000Z',
  }]);
  assert.equal((await icloud(['reminders', 'list', '--due', '2026-11-11'])).stdout, '미리 알림 없음\n');

  const missing = await icloud(['reminders', 'list', '--list', '없음']);
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /없는 목록입니다: 없음\. 있는 목록: 장보기, 할 일/);
  const bad = await icloud(['reminders', 'list', '--due', 'tomorrow']);
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /--due 에는 today, overdue, YYYY-MM-DD/);
  assert.equal((await icloud(['reminders'])).code, 1);
  assert.equal((await icloud(['reminders', 'lists', '--all'])).code, 1);

  // 미리 알림은 changes/zone 과 세션 확인만 보낸다.
  const allowed = /^(POST \/ckdatabasews\/database\/1\/com\.apple\.reminders\/production\/private\/changes\/zone|POST \/setup\/ws\/1\/(validate|accountLogin))$/;
  assert.deepEqual(apple.requests.map((q) => `${q.method} ${q.path}`).filter((p) => !allowed.test(p)), []);
});

test('reminders: 0.1.0 세션(ckdatabasews 없음)은 이어 쓸 때 주소를 받아 저장하고, Drive 가 없는 계정은 Drive 명령만 멈춘다', async () => {
  const saved = JSON.parse(await readFile(sessionFile, 'utf8'));
  const { ckdatabasews, ...old } = saved.webservices;
  assert.ok(ckdatabasews);
  await writeFile(sessionFile, JSON.stringify({ ...saved, webservices: old }));
  const r = await icloud(['reminders', 'lists']);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(JSON.parse(await readFile(sessionFile, 'utf8')).webservices.ckdatabasews, ckdatabasews);

  apple.services = ['ckdatabasews'];
  try {
    const ls = await icloud(['ls']);
    assert.equal(ls.code, 1);
    assert.match(ls.stderr, /iCloud Drive 를 쓸 수 없습니다/);
    assert.equal((await icloud(['reminders', 'list'])).code, 0);
  } finally {
    apple.services = ['drivews', 'docws', 'ckdatabasews'];
  }
  assert.equal((await icloud(['ls'])).code, 0, 'Apple 이 Drive 주소를 다시 주면 Drive 명령이 돈다');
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
