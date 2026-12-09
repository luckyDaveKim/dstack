import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// CONFIG_DIR 은 auth.js 를 불러올 때 정해지므로 환경변수를 먼저 바꾸고 불러온다.
const home = await mkdtemp(join(tmpdir(), 'icloud-test-'));
process.env.XDG_CONFIG_HOME = home;
const auth = await import('../src/auth.js');
const dir = join(home, 'icloud');

test.after(() => rm(home, { recursive: true, force: true }));

test.beforeEach(async () => {
  await rm(dir, { recursive: true, force: true });
  auth.setAccount(auth.DEFAULT_ACCOUNT);
});

const login = async (appleId, given) => auth.storeLogin(await auth.loginName(appleId, given), { appleId, sessionToken: `t-${appleId}` });

test('nameFromAppleId: @ 앞부분을 소문자로', () => {
  assert.equal(auth.nameFromAppleId('Lucky.Dave@icloud.com'), 'lucky.dave');
  assert.equal(auth.nameFromAppleId('+821012345678'), undefined);
  assert.equal(auth.nameFromAppleId('default@icloud.com'), undefined);
});

test('세션: 계정마다 파일 하나, 권한 600, 처음 로그인한 계정이 기본, 목록에 토큰은 없다', async () => {
  assert.deepEqual(await auth.listAccounts(), []);
  await assert.rejects(auth.loadSession(), (e) => e instanceof auth.SessionExpired && /icloud auth/.test(e.message));

  assert.deepEqual(await login('me@icloud.com'), { name: 'me', isDefault: true });
  assert.deepEqual(await login('work@example.com'), { name: 'work', isDefault: false });

  assert.equal((await stat(auth.sessionPath('me'))).mode & 0o777, 0o600);
  assert.equal((await stat(dir)).mode & 0o777, 0o700);
  assert.deepEqual(JSON.parse(await readFile(join(dir, 'config.json'), 'utf8')), { default: 'me' });
  assert.deepEqual(await auth.listAccounts(), [
    { name: 'me', appleId: 'me@icloud.com', default: true },
    { name: 'work', appleId: 'work@example.com', default: false },
  ]);
  assert.equal((await auth.loadSession()).session.appleId, 'me@icloud.com');
  auth.setAccount('work');
  assert.equal((await auth.loadSession()).name, 'work');
  auth.setAccount('default');

  await auth.setDefaultAccount('work');
  assert.equal((await auth.loadSession()).name, 'work');
  await assert.rejects(auth.setDefaultAccount('nobody'), /nobody 계정이 없습니다/);

  assert.equal(await auth.removeSession(), 'work');
  assert.deepEqual((await auth.listAccounts()).map((a) => [a.name, a.default]), [['me', false]]);
  await assert.rejects(auth.loadSession(), /기본 계정이 없습니다.*있는 계정: me/);
});

test('같은 Apple ID 는 그 이름에, 다른 Apple ID 가 쓰는 이름이나 -a 와 다른 Apple ID 는 저장하지 않는다', async () => {
  await login('me@icloud.com', 'mine');
  assert.equal(await auth.loginName('ME@icloud.com'), 'mine');
  await assert.rejects(auth.loginName('me@icloud.com', 'other'), /이미 mine 이름으로/);
  await login('me@example.com', 'me');
  await assert.rejects(auth.loginName('me@gmail.com'), /me 이름은 이미 다른 계정\(me@example.com\)/);
  auth.setAccount('work');
  await assert.rejects(auth.loginName('boss@example.com'), /work 계정이 아닙니다.*--name work/);
  await assert.rejects(auth.loginName('a@b.c', 'default'), /default는/);
});

test('세션이 없는 계정을 -a 로 고르면 다시 로그인할 명령을 알린다', async () => {
  auth.setAccount('ghost');
  await assert.rejects(auth.loadSession(), (e) => e instanceof auth.SessionExpired && /`icloud auth -a ghost`/.test(e.message));
});
