import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// CONFIG_DIR은 auth.js를 불러올 때 정해지므로 환경변수를 먼저 바꾸고 불러온다.
const home = await mkdtemp(join(tmpdir(), 'gsheet-test-'));
process.env.XDG_CONFIG_HOME = home;
const auth = await import('../src/auth.js');

test.after(() => rm(home, { recursive: true, force: true }));

test('listAccounts: token 파일마다 계정 하나, default가 맨 앞', async () => {
  assert.deepEqual(await auth.listAccounts(), []);
  const dir = join(home, 'gsheet');
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'token.work.json'), JSON.stringify({ email: 'me@work.com' }));
  await writeFile(join(dir, 'token.json'), JSON.stringify({ email: 'me@gmail.com' }));
  await writeFile(join(dir, 'credentials.json'), '{}');
  assert.deepEqual(await auth.listAccounts(), [
    { name: 'default', email: 'me@gmail.com', scopes: undefined, missing: undefined },
    { name: 'work', email: 'me@work.com', scopes: undefined, missing: undefined },
  ]);
});

test('setAccount: 이름 검사와 로그인 안내', async () => {
  assert.throws(() => auth.setAccount('a/b'), /계정 이름/);
  auth.setAccount('nope');
  assert.equal(auth.currentAccount(), 'nope');
  await assert.rejects(auth.getAccessToken(), /nope 계정.*gsheet auth --account nope/);
  auth.setAccount(auth.DEFAULT_ACCOUNT);
});
