// 계정 이름(email의 @ 앞부분), 기본 계정(config.json), 예전 token.json 옮기기. 가짜 토큰 응답과 가짜 fetch만 쓴다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CLI = 'gtask';
// 토큰의 email을 알려 주는 API (예전 token.json에 email이 없을 때 묻는다)와 그 답
const EMAIL_API = /openidconnect\.googleapis\.com\/v1\/userinfo$/;
const emailBody = (email) => ({ email });
// 로그인 때 email을 id_token이 아니라 위 API로 알아내는가
const LOGIN_BY_API = false;

const home = await mkdtemp(join(tmpdir(), `${CLI}-accounts-`));
process.env.XDG_CONFIG_HOME = home;
const dir = join(home, CLI);
await mkdir(dir, { recursive: true });
await writeFile(join(dir, 'credentials.json'), JSON.stringify({ installed: { client_id: 'fake-client' } }));
const auth = await import('../src/auth.js');
const c = await import('../src/commands.js');

test.after(() => rm(home, { recursive: true, force: true }));

test.beforeEach(async () => {
  for (const f of await readdir(dir)) if (f !== 'credentials.json') await rm(join(dir, f));
  auth.setAccount(auth.DEFAULT_ACCOUNT);
  globalThis.fetch = async (url) => {
    throw new Error(`모르는 요청: ${url}`);
  };
});

const SCOPE = auth.requestScope?.() ?? [...Object.keys(auth.REQUIRED_SCOPES), 'openid', 'email'].join(' ');
const fakeIdToken = (email) => `x.${Buffer.from(JSON.stringify({ email })).toString('base64url')}.x`;
const readToken = async (name) => JSON.parse(await readFile(join(dir, name), 'utf8'));
const writeToken = (name, data) => writeFile(join(dir, name), JSON.stringify(data));
const readConfig = async () => JSON.parse(await readFile(join(dir, 'config.json'), 'utf8'));
const files = async () => (await readdir(dir)).sort();
const fresh = (extra) => ({ refresh_token: 'fake-refresh', access_token: 'fake-access', expires_at: Date.now() + 3_600_000, ...extra });

// email을 모르면(undefined) API가 401을 준다.
const emailFetch = (email) => async (url) => {
  if (!EMAIL_API.test(String(url))) throw new Error(`모르는 요청: ${url}`);
  return email ? new Response(JSON.stringify(emailBody(email)), { status: 200 }) : new Response('{}', { status: 401 });
};

// 로그인 끝에 Google이 주는 토큰 응답. email을 모르면(undefined) id_token이 없다.
function loginResponse(email) {
  const tok = { access_token: 'fake-new', refresh_token: 'fake-new-refresh', expires_in: 3599, scope: SCOPE };
  if (LOGIN_BY_API) {
    globalThis.fetch = emailFetch(email);
    return tok;
  }
  return email ? { ...tok, id_token: fakeIdToken(email) } : tok;
}

async function capture(fn) {
  const orig = process.stdout.write;
  let text = '';
  // node --test 가 같은 stdout 에 Buffer 로 보고를 쓰므로 문자열만 모은다.
  process.stdout.write = (s, ...rest) => (typeof s === 'string' ? ((text += s), true) : orig.call(process.stdout, s, ...rest));
  try {
    await fn();
  } finally {
    process.stdout.write = orig;
  }
  return text;
}

test('nameFromEmail: @ 앞부분을 소문자로, 쓸 수 없는 글자는 -', () => {
  assert.equal(auth.nameFromEmail('1k2m3g4@gmail.com'), '1k2m3g4');
  assert.equal(auth.nameFromEmail('Lucky.Dave.K@gmail.com'), 'lucky.dave.k');
  assert.equal(auth.nameFromEmail('a+b@example.com'), 'a-b');
  assert.equal(auth.nameFromEmail('default@example.com'), undefined);
  assert.equal(auth.nameFromEmail('_x@example.com'), undefined);
  assert.equal(auth.nameFromEmail(undefined), undefined);
});

test('setAccount: 이름 검사, default는 기본 계정, 로그인 안내', async () => {
  assert.throws(() => auth.setAccount('a/b'), /계정 이름/);
  auth.setAccount('nope');
  assert.equal(auth.currentAccount(), 'nope');
  await assert.rejects(auth.getAccessToken(), new RegExp(`nope 계정.*${CLI} auth --account nope`));
  auth.setAccount('default');
  assert.equal(auth.currentAccount(), 'default');
  await assert.rejects(auth.getAccessToken(), new RegExp(`로그인한 계정이 없습니다\\. \`${CLI} auth\` 를 먼저 실행하세요\\.`));
});

test('처음 로그인한 계정이 email 앞부분 이름으로 기본 계정이 되고, 다음 계정은 기본이 아니다', async () => {
  assert.deepEqual(await auth.acceptLoginToken(loginResponse('1k2m3g4@gmail.com')),
    { name: '1k2m3g4', email: '1k2m3g4@gmail.com', isDefault: true });
  assert.equal((await readToken('token.1k2m3g4.json')).email, '1k2m3g4@gmail.com');
  assert.deepEqual(await readConfig(), { default: '1k2m3g4' });

  assert.deepEqual(await auth.acceptLoginToken(loginResponse('Work.Me@company.com')),
    { name: 'work.me', email: 'Work.Me@company.com', isDefault: false });
  const rows = await auth.listAccounts();
  assert.deepEqual(rows.map((a) => [a.name, a.email, a.default]),
    [['1k2m3g4', '1k2m3g4@gmail.com', true], ['work.me', 'Work.Me@company.com', false]]);

  // -a 없이, -a default 는 기본 계정
  assert.equal(await auth.resolveAccount(), '1k2m3g4');
  auth.setAccount('default');
  assert.equal(await auth.resolveAccount(), '1k2m3g4');
  assert.equal(await auth.getAccessToken(), 'fake-new');
  auth.setAccount('work.me');
  assert.equal(await auth.resolveAccount(), 'work.me');
});

test('accounts: 기본 계정에 * 를 붙여 맨 앞에, --json 은 default 칸', async () => {
  await writeToken('token.b.json', fresh({ email: 'b@example.com' }));
  await writeToken('token.a.json', fresh({ email: 'a@example.com' }));
  await writeFile(join(dir, 'config.json'), JSON.stringify({ default: 'b' }));
  assert.equal(await capture(() => c.cmdAccounts([], {})), '*b b@example.com\na a@example.com\n');
  const rows = JSON.parse(await capture(() => c.cmdAccounts([], { json: true })));
  assert.deepEqual(rows.map((a) => [a.name, a.default]), [['b', true], ['a', false]]);
});

test('같은 email로 다시 로그인하면 그 계정 파일을 고친다 (예전에 지은 이름도 그대로)', async () => {
  await writeToken('token.work.json', fresh({ email: 'Me@Company.com' }));
  const me = await auth.acceptLoginToken(loginResponse('me@company.com'));
  assert.equal(me.name, 'work');
  assert.equal((await readToken('token.work.json')).access_token, 'fake-new');
  assert.deepEqual(await files(), ['config.json', 'credentials.json', 'token.work.json']);
});

test('그 이름을 다른 계정이 쓰면 저장하지 않고, --name 으로 이름을 주면 저장한다', async () => {
  await writeToken('token.me.json', fresh({ email: 'me@gmail.com' }));
  await assert.rejects(auth.acceptLoginToken(loginResponse('me@company.com')), (e) => {
    assert.equal(e.message,
      'me 이름은 이미 다른 계정(me@gmail.com)이 씁니다. 토큰을 저장하지 않았습니다. ' +
      `\`${CLI} auth --name <이름>\` 으로 다른 이름을 주거나 --replace 로 덮어쓰세요.`);
    assert.equal(e.exitCode, 3);
    return true;
  });
  assert.equal((await readToken('token.me.json')).access_token, 'fake-access');

  const me = await auth.acceptLoginToken(loginResponse('me@company.com'), { name: 'me-company' });
  assert.equal(me.name, 'me-company');
  assert.equal((await readToken('token.me-company.json')).email, 'me@company.com');

  await assert.rejects(auth.acceptLoginToken(loginResponse('me@gmail.com'), { name: 'other' }),
    /me@gmail\.com 계정은 이미 me 이름으로 로그인되어 있어 other 이름으로 저장하지 않았습니다/);
  await assert.rejects(auth.acceptLoginToken(loginResponse('x@example.com'), { name: 'default' }), /default는 기본 계정/);
});

test('-a 로 준 이름과 로그인한 계정이 다르면 저장하지 않는다', async () => {
  auth.setAccount('work');
  await assert.rejects(auth.acceptLoginToken(loginResponse('me@gmail.com')), (e) => {
    assert.equal(e.message,
      '로그인한 계정(me@gmail.com)이 work 계정이 아니라 토큰을 저장하지 않았습니다. ' +
      `이 계정을 work 이름으로 더하려면 \`${CLI} auth --name work\` 를 쓰세요.`);
    return true;
  });
  assert.deepEqual(await files(), ['credentials.json']);
  auth.setAccount('me');
  assert.equal((await auth.acceptLoginToken(loginResponse('me@gmail.com'))).name, 'me');
});

test('로그인한 계정의 email을 모르면 -a 나 --name 으로 준 이름으로만 저장한다', async () => {
  await assert.rejects(auth.acceptLoginToken(loginResponse(undefined)),
    new RegExp(`email을 알아내지 못해 토큰을 저장하지 않았습니다\\. \`${CLI} auth --name <이름>\``));
  auth.setAccount('old');
  assert.equal((await auth.acceptLoginToken(loginResponse(undefined))).name, 'old');
});

test('예전 token.json: 적힌 email로 이름을 정해 옮기고 기본 계정으로 둔다. 다시 로그인하지 않아도 된다', async () => {
  await writeToken('token.json', fresh({ email: '1K2M3G4@gmail.com' }));
  const rows = await auth.listAccounts();
  assert.deepEqual(rows.map((a) => [a.name, a.email, a.default]), [['1k2m3g4', '1K2M3G4@gmail.com', true]]);
  assert.deepEqual(await files(), ['config.json', 'credentials.json', 'token.1k2m3g4.json']);
  assert.deepEqual(await readConfig(), { default: '1k2m3g4' });
  assert.equal((await readToken('token.1k2m3g4.json')).refresh_token, 'fake-refresh');
  assert.equal(await auth.getAccessToken(), 'fake-access');
});

test('예전 token.json은 -a 없이 처음 쓸 때 옮긴다', async () => {
  await writeToken('token.json', fresh({ email: 'me@gmail.com' }));
  assert.equal(await auth.getAccessToken(), 'fake-access');
  assert.deepEqual(await files(), ['config.json', 'credentials.json', 'token.me.json']);
});

test('예전 token.json에 email이 없으면 API로 한 번 묻고, 모르면 그대로 default로 쓴다', async () => {
  await writeToken('token.json', fresh());
  globalThis.fetch = emailFetch(undefined);
  assert.deepEqual((await auth.listAccounts()).map((a) => [a.name, a.default]), [['default', true]]);
  assert.equal(await auth.resolveAccount(), 'default');
  assert.equal(await auth.getAccessToken(), 'fake-access');

  globalThis.fetch = emailFetch('me@gmail.com');
  assert.deepEqual((await auth.listAccounts()).map((a) => [a.name, a.email, a.default]), [['me', 'me@gmail.com', true]]);
  assert.equal((await readToken('token.me.json')).refresh_token, 'fake-refresh');
  assert.deepEqual(await files(), ['config.json', 'credentials.json', 'token.me.json']);
});

test('예전 token.json의 이름을 다른 계정이 쓰면 옮기지 않고, 같은 계정이면 있는 파일을 쓴다', async () => {
  await writeToken('token.json', fresh({ email: 'me@gmail.com' }));
  await writeToken('token.me.json', fresh({ email: 'me@company.com' }));
  assert.deepEqual((await auth.listAccounts()).map((a) => [a.name, a.default]), [['default', true], ['me', false]]);

  await writeToken('token.me.json', fresh({ email: 'ME@gmail.com' }));
  assert.deepEqual((await auth.listAccounts()).map((a) => [a.name, a.default]), [['me', true]]);
  assert.deepEqual(await files(), ['config.json', 'credentials.json', 'token.me.json']);
});

test('accounts --set-default 와 logout: 기본 계정을 바꾸고, 기본 계정에서 로그아웃하면 기본 표시도 지운다', async () => {
  await writeToken('token.a.json', fresh({ email: 'a@example.com' }));
  await writeToken('token.b.json', fresh({ email: 'b@example.com' }));
  await assert.rejects(auth.resolveAccount(),
    new RegExp(`기본 계정이 없습니다\\. \`${CLI} accounts --set-default <이름>\` .*있는 계정: a, b`));
  assert.equal(await capture(() => c.cmdAccounts([], { 'set-default': 'b' })), '기본 계정을 b 로 바꿨습니다.\n');
  assert.equal(await auth.resolveAccount(), 'b');
  await assert.rejects(auth.setDefaultAccount('nope'), /nope 계정이 없습니다\. 있는 계정: a, b/);

  assert.equal(await auth.logout(), 'b');
  assert.deepEqual(await readConfig(), {});
  assert.deepEqual(await files(), ['config.json', 'credentials.json', 'token.a.json']);
  auth.setAccount('a');
  assert.equal(await auth.logout(), 'a');
});
