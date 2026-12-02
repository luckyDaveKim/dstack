import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// CONFIG_DIR 은 auth.js 를 불러올 때 정해지므로 환경변수를 먼저 바꾸고 불러온다.
const home = await mkdtemp(join(tmpdir(), 'naver-mail-test-'));
process.env.XDG_CONFIG_HOME = home;
delete process.env.NAVER_MAIL_USER;
delete process.env.NAVER_MAIL_PASSWORD;
const auth = await import('../src/auth.js');

test.after(() => rm(home, { recursive: true, force: true }));

test('저장한 정보: 계정마다 파일 하나, 권한 600, 목록에 비밀번호는 없다', async () => {
  assert.deepEqual(await auth.listAccounts(), []);
  await assert.rejects(auth.getCredentials(), /default 계정의 로그인 정보가 없습니다[\s\S]*NAVER_MAIL_USER/);

  auth.setAccount('work');
  await auth.saveCredentials({ user: 'work_id', password: 'secret2' });
  auth.setAccount(auth.DEFAULT_ACCOUNT);
  await auth.saveCredentials({ user: 'me', password: 'secret' });

  assert.equal((await stat(auth.accountPath())).mode & 0o777, 0o600);
  assert.equal((await stat(join(home, 'naver-mail'))).mode & 0o777, 0o700);
  assert.deepEqual(await auth.listAccounts(), [
    { name: 'default', user: 'me' },
    { name: 'work', user: 'work_id' },
  ]);
  assert.deepEqual(await auth.getCredentials(), { user: 'me', password: 'secret', source: 'file' });

  await auth.removeCredentials();
  assert.deepEqual((await auth.listAccounts()).map((a) => a.name), ['work']);
});

test('환경변수는 default 계정에서 먼저 쓴다', async () => {
  process.env.NAVER_MAIL_USER = 'env_id';
  process.env.NAVER_MAIL_PASSWORD = 'env_pw';
  try {
    assert.deepEqual(await auth.getCredentials(), { user: 'env_id', password: 'env_pw', source: 'env' });
    auth.setAccount('work');
    assert.equal((await auth.getCredentials()).user, 'work_id');
    auth.setAccount(auth.DEFAULT_ACCOUNT);
    delete process.env.NAVER_MAIL_PASSWORD;
    await assert.rejects(auth.getCredentials(), /둘 다/);
  } finally {
    delete process.env.NAVER_MAIL_USER;
    delete process.env.NAVER_MAIL_PASSWORD;
    auth.setAccount(auth.DEFAULT_ACCOUNT);
  }
});

test('setAccount: 이름 검사와 로그인 안내', async () => {
  assert.throws(() => auth.setAccount('a/b'), /계정 이름/);
  auth.setAccount('nope');
  await assert.rejects(auth.getCredentials(), /nope 계정.*naver-mail auth --account nope/);
  auth.setAccount(auth.DEFAULT_ACCOUNT);
});
