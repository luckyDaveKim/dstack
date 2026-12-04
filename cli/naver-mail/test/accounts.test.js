import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// CONFIG_DIR 은 auth.js 를 불러올 때 정해지므로 환경변수를 먼저 바꾸고 불러온다.
const home = await mkdtemp(join(tmpdir(), 'naver-mail-test-'));
process.env.XDG_CONFIG_HOME = home;
delete process.env.NAVER_MAIL_USER;
delete process.env.NAVER_MAIL_PASSWORD;
const auth = await import('../src/auth.js');
const c = await import('../src/commands.js');
const dir = join(home, 'naver-mail');

test.after(() => rm(home, { recursive: true, force: true }));

test.beforeEach(async () => {
  await rm(dir, { recursive: true, force: true });
  auth.setAccount(auth.DEFAULT_ACCOUNT);
  delete process.env.NAVER_MAIL_USER;
  delete process.env.NAVER_MAIL_PASSWORD;
});

const files = async () => (await readdir(dir)).sort();
const readJson = async (name) => JSON.parse(await readFile(join(dir, name), 'utf8'));
const write = (name, data) => writeFile(join(dir, name), JSON.stringify(data));
const save = async (user, password, given) => auth.saveCredentials(await auth.loginName(user, given), { user, password });

async function capture(fn) {
  let text = '';
  const orig = c.io.write;
  c.io.write = (s) => (text += s);
  try {
    await fn();
  } finally {
    c.io.write = orig;
  }
  return text;
}

test('nameFromUser: 아이디나 메일 주소의 @ 앞부분', () => {
  assert.equal(auth.nameFromUser('lucky_dave'), 'lucky_dave');
  assert.equal(auth.nameFromUser('Lucky_Dave@naver.com'), 'lucky_dave');
  assert.equal(auth.nameFromUser('default'), undefined);
});

test('저장한 정보: 이름은 아이디, 계정마다 파일 하나, 권한 600, 처음 저장한 계정이 기본, 목록에 비밀번호는 없다', async () => {
  assert.deepEqual(await auth.listAccounts(), []);
  await assert.rejects(auth.getCredentials(), /저장한 계정이 없습니다\. `naver-mail auth` 를 먼저[\s\S]*NAVER_MAIL_USER/);

  assert.deepEqual(await save('me', 'secret'), { name: 'me', isDefault: true });
  assert.deepEqual(await save('work_id@naver.com', 'secret2'), { name: 'work_id', isDefault: false });

  assert.equal((await stat(auth.accountPath('me'))).mode & 0o777, 0o600);
  assert.equal((await stat(dir)).mode & 0o777, 0o700);
  assert.deepEqual(await auth.listAccounts(), [
    { name: 'me', user: 'me', default: true },
    { name: 'work_id', user: 'work_id@naver.com', default: false },
  ]);
  assert.deepEqual(await auth.getCredentials(), { user: 'me', password: 'secret', source: 'file' });
  auth.setAccount('work_id');
  assert.equal((await auth.getCredentials()).password, 'secret2');
  auth.setAccount('default');
  assert.equal((await auth.getCredentials()).user, 'me');

  assert.equal(await capture(() => c.cmdAccounts([], {})), '*me me\nwork_id work_id@naver.com\n');
  assert.equal(await capture(() => c.cmdAccounts([], { 'set-default': 'work_id' })), '기본 계정을 work_id 로 바꿨습니다.\n');
  assert.equal((await auth.getCredentials()).user, 'work_id@naver.com');

  assert.equal(await auth.removeCredentials(), 'work_id');
  assert.deepEqual((await auth.listAccounts()).map((a) => [a.name, a.default]), [['me', false]]);
  await assert.rejects(auth.getCredentials(), /기본 계정이 없습니다\. `naver-mail accounts --set-default <이름>`.*있는 계정: me/);
});

test('같은 아이디는 그 이름에, 다른 아이디가 쓰는 이름이나 -a 와 다른 아이디는 저장하지 않는다', async () => {
  await save('me', 'old', 'mine');
  assert.deepEqual(await save('me@naver.com', 'new'), { name: 'mine', isDefault: true });
  assert.equal((await readJson('account.mine.json')).password, 'new');

  await write('account.you.json', { user: 'someone', password: 'x' });
  await assert.rejects(auth.loginName('you'), /you 이름은 이미 다른 계정\(someone\)이 씁니다\. `naver-mail auth --name <이름>`/);
  assert.equal((await save('you', 'pw', 'you2')).name, 'you2');

  auth.setAccount('work');
  await assert.rejects(auth.loginName('me2'), /me2 는 work 계정이 아닙니다.*naver-mail auth --name work/);
  await assert.rejects(auth.loginName('me'), /me 계정은 이미 mine 이름으로 저장되어 있어 work 이름으로 저장하지 않습니다/);
  auth.setAccount('default');
  await assert.rejects(auth.loginName('x', 'default'), /default는 기본 계정/);
});

test('예전 account.json: 아이디 이름으로 옮기고 기본 계정으로 둔다. 다시 저장하지 않아도 된다', async () => {
  await mkdir(dir, { recursive: true });
  await write('account.json', { user: 'Lucky_Dave', password: 'pw' });
  assert.deepEqual(await auth.getCredentials(), { user: 'Lucky_Dave', password: 'pw', source: 'file' });
  assert.deepEqual(await files(), ['account.lucky_dave.json', 'config.json']);
  assert.deepEqual(await readJson('config.json'), { default: 'lucky_dave' });

  // 그 이름을 다른 아이디가 쓰면 옮기지 않고 default 로 둔다.
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  await write('account.json', { user: 'me', password: 'pw' });
  await write('account.me.json', { user: 'other', password: 'pw2' });
  assert.deepEqual((await auth.listAccounts()).map((a) => [a.name, a.default]), [['default', true], ['me', false]]);
});

test('환경변수는 -a 없이 쓸 때 먼저 쓰고, 이름은 그 아이디다', async () => {
  await save('work_id', 'secret2');
  process.env.NAVER_MAIL_USER = 'env_id';
  process.env.NAVER_MAIL_PASSWORD = 'env_pw';
  assert.deepEqual(await auth.getCredentials(), { user: 'env_id', password: 'env_pw', source: 'env' });
  assert.equal(await auth.resolveAccount(), 'env_id');
  assert.deepEqual(await auth.listAccounts(), [
    { name: 'env_id', user: 'env_id', default: true, env: true },
    { name: 'work_id', user: 'work_id', default: false },
  ]);
  auth.setAccount('env_id');
  assert.equal((await auth.getCredentials()).source, 'env');
  auth.setAccount('work_id');
  assert.equal((await auth.getCredentials()).user, 'work_id');
  auth.setAccount(auth.DEFAULT_ACCOUNT);
  delete process.env.NAVER_MAIL_PASSWORD;
  await assert.rejects(auth.getCredentials(), /둘 다/);
});

test('setAccount: 이름 검사와 로그인 안내', async () => {
  assert.throws(() => auth.setAccount('a/b'), /계정 이름/);
  auth.setAccount('nope');
  assert.equal(auth.currentAccount(), 'nope');
  await assert.rejects(auth.getCredentials(), /nope 계정.*naver-mail auth --account nope/);
});
