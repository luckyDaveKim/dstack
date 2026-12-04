// 받은 권한(scope) 기록과 안내. 가짜 토큰 응답과 가짜 fetch만 쓴다. 토큰 값은 모두 가짜다.
// 어떤 scope 를 받는지는 src/scopes.js 에서 읽어 쓴다. scope 를 바꿔도 이 테스트는 그대로 돈다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const home = await mkdtemp(join(tmpdir(), 'gsheet-scopes-'));
process.env.XDG_CONFIG_HOME = home;
const dir = join(home, 'gsheet');
await mkdir(dir, { recursive: true });
await writeFile(join(dir, 'credentials.json'), JSON.stringify({ installed: { client_id: 'fake-client' } }));
const auth = await import('../src/auth.js');
const api = await import('../src/api.js');
const c = await import('../src/commands.js');
const { SCOPES: READ_SCOPES } = await import('../src/scopes.js');

test.after(() => rm(home, { recursive: true, force: true }));

const READ = Object.keys(READ_SCOPES);
const [FIRST, ...REST] = READ;
const EMAIL = 'https://www.googleapis.com/auth/userinfo.email';
const fakeIdToken = (email) => `x.${Buffer.from(JSON.stringify({ email })).toString('base64url')}.x`;
const readToken = async (name) => JSON.parse(await readFile(join(dir, name), 'utf8'));
const writeToken = (name, data) => writeFile(join(dir, name), JSON.stringify(data));
const fresh = (extra) => ({ refresh_token: 'fake-refresh', access_token: 'fake-access', expires_at: Date.now() + 3_600_000, ...extra });

async function capture(fn) {
  const lines = [];
  const write = c.io.write;
  c.io.write = (s) => lines.push(String(s));
  try {
    await fn();
  } finally {
    c.io.write = write;
  }
  return lines.join('');
}

function useAccount(name, t) {
  auth.setAccount(name);
  t.after(() => auth.setAccount(auth.DEFAULT_ACCOUNT));
}

test('scopes.js: spreadsheets 와 drive.metadata.readonly, 이름은 권한 화면 문구(scope 이름)', () => {
  assert.deepEqual(READ, [
    'https://www.googleapis.com/auth/spreadsheets',
    'https://www.googleapis.com/auth/drive.metadata.readonly',
  ]);
  for (const s of READ) assert.ok(READ_SCOPES[s].endsWith(`(${s.split('/').pop()})`), READ_SCOPES[s]);
});

test('requestScope: 꼭 필요한 권한과 openid email', () => {
  assert.deepEqual(auth.requiredScopes(), READ);
  assert.equal(auth.requestScope(), [...READ, 'openid', 'email'].join(' '));
});

test('missingScopes: 모르면 undefined, 받았으면 빈 배열, 빠지면 그 scope', () => {
  assert.equal(auth.missingScopes(undefined), undefined);
  assert.deepEqual(auth.missingScopes([...READ, 'openid', EMAIL]), []);
  assert.deepEqual(auth.missingScopes([...REST, 'openid', EMAIL]), [FIRST]);
  assert.equal(auth.scopeNames([FIRST]), READ_SCOPES[FIRST]);
});

test('로그인 토큰 응답의 scope 를 토큰 파일에 적는다', async (t) => {
  useAccount('login', t);
  await auth.acceptLoginToken({
    access_token: 'fake-access', refresh_token: 'fake-refresh', expires_in: 3599,
    scope: ['openid', ...READ, EMAIL].join(' '), id_token: fakeIdToken('login@example.com'),
  });
  const tok = await readToken('token.login.json');
  assert.deepEqual(tok.scopes, ['openid', ...READ, EMAIL]);
  assert.equal(tok.email, 'login@example.com');
});

test('로그인 때 꼭 필요한 권한이 빠지면 저장하지 않고 안내로 실패한다, 예전 토큰은 그대로 둔다', async (t) => {
  useAccount('partial', t);
  await auth.acceptLoginToken({
    access_token: 'fake-new', refresh_token: 'fake-new-refresh', expires_in: 3599,
    scope: [EMAIL, 'openid', ...REST].join(' '), id_token: fakeIdToken('me@example.com'),
  }).then(() => assert.fail('실패해야 한다'), (e) => {
    const name = READ_SCOPES[FIRST];
    assert.equal(e.message,
      `${name} 권한을 받지 않아 로그인 토큰을 저장하지 않았습니다.\n` +
      `권한 화면에서 ${name} 체크박스를 켜고 \`gsheet auth --account partial\` 로 다시 로그인하세요.`);
  });
  await assert.rejects(readToken('token.partial.json'), { code: 'ENOENT' });

  await writeToken('token.partial.json', fresh({ email: 'me@example.com' }));
  await assert.rejects(auth.acceptLoginToken({ access_token: 'fake-new', scope: 'openid' }), /저장하지 않았습니다/);
  assert.equal((await readToken('token.partial.json')).access_token, 'fake-access');
});

test('빠진 권한이 여럿이면 모두 쉼표로 알린다', async (t) => {
  useAccount('none', t);
  await assert.rejects(auth.acceptLoginToken({ access_token: 'fake', scope: 'openid' }), (e) => {
    assert.ok(e.message.startsWith(`${READ.map((s) => READ_SCOPES[s]).join(', ')} 권한을 받지 않아`), e.message);
    return true;
  });
});

test('로그인 응답에 scope 칸이 없으면 모르므로 막지 않는다', async (t) => {
  useAccount('noscope', t);
  await auth.acceptLoginToken({ access_token: 'fake-access', refresh_token: 'fake-refresh', expires_in: 3599 });
  assert.equal((await readToken('token.noscope.json')).scopes, undefined);
});

test('refresh 응답에 scope 가 오면 채우고, 안 오면 있던 값을 둔다', async (t) => {
  useAccount('old', t);
  await writeToken('token.old.json', fresh({ expires_at: 0 }));
  const bodies = [{ access_token: 'fake-a1', expires_in: 3599, scope: [...READ, 'openid'].join(' ') }, { access_token: 'fake-a2', expires_in: 3599 }];
  globalThis.fetch = async (url) => {
    assert.equal(String(url), 'https://oauth2.googleapis.com/token');
    return new Response(JSON.stringify(bodies.shift()), { status: 200 });
  };
  assert.equal(await auth.getAccessToken(), 'fake-a1');
  assert.deepEqual((await readToken('token.old.json')).scopes, [...READ, 'openid']);
  assert.equal(await auth.getAccessToken({ force: true }), 'fake-a2');
  assert.deepEqual((await readToken('token.old.json')).scopes, [...READ, 'openid']);
});

test('accounts: 받은 권한과 부족한 권한을 보이고, 모르는 토큰은 비워 둔다', async () => {
  // 앞 시험의 로그인이 기본 계정을 정했다. 예전 token.json만 있던 때처럼 지운다.
  await rm(join(dir, 'config.json'), { force: true });
  await writeToken('token.json', fresh({ email: 'a@example.com' }));
  await writeToken('token.ok.json', fresh({ email: 'b@example.com', scopes: [...READ, 'openid'] }));
  await writeToken('token.lack.json', fresh({ email: 'c@example.com', scopes: ['openid', EMAIL, ...REST] }));
  const text = await capture(() => c.cmdAccounts([], { json: true }));
  assert.equal(text.slice(0, -1).includes('\n'), false, '한 줄이어야 함');
  const by = Object.fromEntries(JSON.parse(text).map((r) => [r.name, r]));
  assert.deepEqual(by.a, { name: 'a', email: 'a@example.com', default: true });
  assert.deepEqual(by.ok, { name: 'ok', email: 'b@example.com', default: false, scopes: [...READ, 'openid'], missing: [] });
  assert.deepEqual(by.lack, { name: 'lack', email: 'c@example.com', default: false, scopes: ['openid', EMAIL, ...REST], missing: [FIRST] });

  const human = await capture(() => c.cmdAccounts([], {}));
  assert.match(human, /^\*a a@example\.com\n/);
  assert.ok(human.includes(`\nlack c@example.com 권한 부족: ${READ_SCOPES[FIRST]}\n`), human);
  assert.match(human, /\nok b@example\.com\n/);
});

const scope403 = () => new Response(JSON.stringify({
  error: {
    code: 403,
    message: 'Request had insufficient authentication scopes.',
    status: 'PERMISSION_DENIED',
    details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason: 'ACCESS_TOKEN_SCOPE_INSUFFICIENT' }],
  },
}), { status: 403 });

test('API 403 insufficient scopes: 원문 대신 빠진 권한과 다시 로그인하는 법을 알린다', async (t) => {
  useAccount('lack403', t);
  await writeToken('token.lack403.json', fresh({ scopes: ['openid', ...REST] }));
  globalThis.fetch = async () => scope403();
  await assert.rejects(api.get(api.SHEETS + '/x'), (e) => {
    assert.equal(e.status, 403);
    assert.equal(e.message,
      `이 계정은 ${READ_SCOPES[FIRST]} 권한을 받지 않았습니다. ` +
      '`gsheet auth --logout --account lack403` 뒤 `gsheet auth --account lack403` 로 다시 로그인해 권한 화면에서 체크박스를 켜세요.');
    return true;
  });
});

test('다른 403 은 원문 그대로', async (t) => {
  useAccount('other403', t);
  await writeToken('token.other403.json', fresh());
  globalThis.fetch = async () => new Response(JSON.stringify({ error: { code: 403, message: 'Google Sheets API has not been used' } }), { status: 403 });
  await assert.rejects(api.get(api.SHEETS + '/x'), /^Error: Sheets API 403: Google Sheets API has not been used$/);
});
