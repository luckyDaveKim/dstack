// auth --no-browser --port: 브라우저를 열지 않고 stdout 에 AUTH_URL 을 찍고, 그 포트로 온 리디렉트로 토큰을 저장한다.
// bin 을 자식 프로세스로 돌린다. Google 응답은 FAKE_GOOGLE 이, 브라우저 여는 명령은 PATH 앞의 가짜 open, xdg-open 이 맡는다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { chmod, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CLI = 'gsheet';
const BIN = fileURLToPath(new URL(`../bin/${CLI}.js`, import.meta.url));
// 자식 프로세스에 node --import 로 먼저 읽혀 fetch 를 바꾼다. Google 에 가지 않는다.
// 토큰 주소에는 가짜 토큰(FAKE_GOOGLE_SCOPE 권한, FAKE_GOOGLE_EMAIL 의 id_token)을 주고 요청 본문을 FAKE_GOOGLE_LOG 에 적는다.
// 그 밖의 주소는 계정 email 을 묻는 API 로 보고 FAKE_GOOGLE_EMAIL 을 준다. CLI 마다 칸 이름이 달라 다 넣는다.
const FAKE_GOOGLE = `data:text/javascript,${encodeURIComponent(`
import { appendFileSync } from 'node:fs';
const email = process.env.FAKE_GOOGLE_EMAIL;
const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, init = {}) => {
  if (String(url) === 'https://oauth2.googleapis.com/token') {
    appendFileSync(process.env.FAKE_GOOGLE_LOG, init.body + '\\n');
    return json({
      access_token: 'fake-new', refresh_token: 'fake-new-refresh', expires_in: 3599, scope: process.env.FAKE_GOOGLE_SCOPE,
      id_token: 'x.' + Buffer.from(JSON.stringify({ email })).toString('base64url') + '.x',
    });
  }
  return json({ id: email, email, emailAddress: email, user: { emailAddress: email } });
};
`)}`;

const home = await mkdtemp(join(tmpdir(), `${CLI}-no-browser-`));
process.env.XDG_CONFIG_HOME = home;
const dir = join(home, CLI);
const fakeBin = join(home, 'bin');
const OPENED = join(home, 'opened');
const LOG = join(home, 'token-requests');
await mkdir(dir, { recursive: true });
await mkdir(fakeBin);
await writeFile(join(dir, 'credentials.json'), JSON.stringify({ installed: { client_id: 'fake-client' } }));
for (const opener of ['open', 'xdg-open']) {
  await writeFile(join(fakeBin, opener), '#!/bin/sh\nprintf %s "$1" > "$OPENED"\n');
  await chmod(join(fakeBin, opener), 0o755);
}
const auth = await import('../src/auth.js');
const SCOPE = auth.requestScope?.() ?? [...Object.keys(auth.REQUIRED_SCOPES), 'openid', 'email'].join(' ');

test.after(() => rm(home, { recursive: true, force: true }));

test.beforeEach(async () => {
  for (const f of await readdir(dir)) if (f !== 'credentials.json') await rm(join(dir, f));
  await rm(OPENED, { force: true });
  await rm(LOG, { force: true });
});

const readToken = async (name) => JSON.parse(await readFile(join(dir, name), 'utf8'));
const writeToken = (name, data) => writeFile(join(dir, name), JSON.stringify(data));
const exists = (path) => readFile(path).then(() => true, () => false);

async function freePort() {
  const s = createServer();
  await new Promise((resolve) => s.listen(0, '127.0.0.1', resolve));
  const { port } = s.address();
  await new Promise((resolve) => s.close(resolve));
  return port;
}

// CLI 를 띄운다. Google 로그인을 마친 계정은 email 이다.
function run(args, email) {
  const child = spawn(process.execPath, ['--import', FAKE_GOOGLE, BIN, 'auth', ...args], {
    env: {
      PATH: `${fakeBin}:${process.env.PATH}`, HOME: home, XDG_CONFIG_HOME: home, OPENED,
      FAKE_GOOGLE_EMAIL: email, FAKE_GOOGLE_SCOPE: SCOPE, FAKE_GOOGLE_LOG: LOG,
    },
  });
  const io = { stdout: '', stderr: '' };
  child.stdout.setEncoding('utf8').on('data', (d) => { io.stdout += d; });
  child.stderr.setEncoding('utf8').on('data', (d) => { io.stderr += d; });
  const code = new Promise((resolve) => child.on('close', resolve));
  // stdout 의 AUTH_URL 줄을 기다려 주소를 돌려준다.
  const authUrl = () => new Promise((resolve, reject) => {
    const check = () => {
      const m = io.stdout.match(/^AUTH_URL (\S+)\n/);
      if (m) resolve(new URL(m[1]));
    };
    child.stdout.on('data', check);
    code.then(() => reject(new Error(`AUTH_URL 없이 끝남: ${io.stderr}`)));
    check();
  });
  return { io, code, authUrl };
}

// 브라우저가 Google 동의 뒤 하는 리디렉트를 흉내 낸다.
async function redirect(url, query) {
  const res = await fetch(`${url.searchParams.get('redirect_uri')}/?${new URLSearchParams(query)}`);
  return { status: res.status, text: await res.text() };
}

const tokenRequests = async () => (await readFile(LOG, 'utf8')).trim().split('\n').map((l) => Object.fromEntries(new URLSearchParams(l)));

test('--no-browser --port: AUTH_URL 한 줄, 브라우저는 열지 않고, 리디렉트를 받으면 저장하고 SAVED 를 찍는다', async () => {
  const port = await freePort();
  const p = run(['--no-browser', '--port', String(port)], 'me@gmail.com');
  const url = await p.authUrl();
  assert.equal(url.origin + url.pathname, 'https://accounts.google.com/o/oauth2/v2/auth');
  assert.equal(url.searchParams.get('redirect_uri'), `http://127.0.0.1:${port}`);
  assert.equal(url.searchParams.get('client_id'), 'fake-client');

  assert.deepEqual(await redirect(url, { code: 'fake-code', state: url.searchParams.get('state') }),
    { status: 200, text: '로그인되었습니다. 이 창을 닫고 터미널로 돌아가세요.' });
  assert.equal(await p.code, 0);
  assert.equal(p.io.stdout, `AUTH_URL ${url.href}\nSAVED me me@gmail.com\n`);
  assert.match(p.io.stderr, /me 계정으로 로그인했습니다 \(me@gmail\.com\)\. 기본 계정입니다\./);
  // 가짜 open 은 떼어 낸 프로세스라 CLI 가 끝난 뒤에 파일을 쓸 수 있다. 조금 기다려 본다.
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(await exists(OPENED), false);

  const [req] = await tokenRequests();
  assert.equal(req.code, 'fake-code');
  assert.equal(req.redirect_uri, `http://127.0.0.1:${port}`);
  const tok = await readToken('token.me.json');
  assert.equal(tok.access_token, 'fake-new');
  assert.equal(tok.email, 'me@gmail.com');
});

test('--port 만 주면 그 포트로 듣고 예전처럼 브라우저를 연다', async () => {
  const port = await freePort();
  const p = run(['--port', String(port)], 'me@gmail.com');
  let opened;
  while (!(opened = await readFile(OPENED, 'utf8').catch(() => ''))) await new Promise((r) => setTimeout(r, 20));
  const url = new URL(opened);
  assert.equal(url.searchParams.get('redirect_uri'), `http://127.0.0.1:${port}`);
  await redirect(url, { code: 'fake-code', state: url.searchParams.get('state') });
  assert.equal(await p.code, 0);
  assert.equal(p.io.stdout, 'me 계정으로 로그인했습니다 (me@gmail.com). 기본 계정입니다.\n');
});

test('--account 로 준 이름으로 저장한다', async () => {
  const p = run(['--no-browser', '--port', String(await freePort()), '--account', 'work'], 'me@gmail.com');
  const url = await p.authUrl();
  await redirect(url, { code: 'fake-code', state: url.searchParams.get('state') });
  assert.equal(await p.code, 0);
  assert.match(p.io.stdout, /\nSAVED work me@gmail\.com\n$/);
  assert.equal((await readToken('token.work.json')).email, 'me@gmail.com');
});

test('그 이름을 다른 email 이 쓰면 종료 코드 3, --replace 면 덮어쓴다', async () => {
  await writeToken('token.me.json', { access_token: 'old', refresh_token: 'old-refresh', expires_at: Date.now() + 3_600_000, email: 'me@company.com' });
  await writeFile(join(dir, 'config.json'), JSON.stringify({ default: 'me' }));

  const clash = run(['--no-browser', '--port', String(await freePort()), '--account', 'me'], 'me@gmail.com');
  let url = await clash.authUrl();
  await redirect(url, { code: 'fake-code', state: url.searchParams.get('state') });
  assert.equal(await clash.code, 3);
  assert.equal(clash.io.stdout, `AUTH_URL ${url.href}\n`);
  assert.match(clash.io.stderr, /me 이름은 이미 다른 계정\(me@company\.com\)이 씁니다\. 토큰을 저장하지 않았습니다\..*--replace 로 덮어쓰세요/);
  assert.equal((await readToken('token.me.json')).access_token, 'old');

  const replace = run(['--no-browser', '--port', String(await freePort()), '--account', 'me', '--replace'], 'me@gmail.com');
  url = await replace.authUrl();
  await redirect(url, { code: 'fake-code', state: url.searchParams.get('state') });
  assert.equal(await replace.code, 0);
  assert.equal(replace.io.stdout, `AUTH_URL ${url.href}\nSAVED me me@gmail.com\n`);
  const tok = await readToken('token.me.json');
  assert.equal(tok.access_token, 'fake-new');
  assert.equal(tok.email, 'me@gmail.com');
});

test('같은 email 로 다시 로그인하면 --replace 없이 덮어쓴다', async () => {
  await writeToken('token.me.json', { access_token: 'old', refresh_token: 'old-refresh', expires_at: Date.now() + 3_600_000, email: 'me@gmail.com' });
  const p = run(['--no-browser', '--port', String(await freePort()), '--account', 'me'], 'me@gmail.com');
  const url = await p.authUrl();
  await redirect(url, { code: 'fake-code', state: url.searchParams.get('state') });
  assert.equal(await p.code, 0);
  assert.equal((await readToken('token.me.json')).access_token, 'fake-new');
});

test('포트를 다른 프로그램이 쓰면 AUTH_URL 없이 알리고 실패한다', async () => {
  const busy = createServer();
  await new Promise((resolve) => busy.listen(0, '127.0.0.1', resolve));
  const { port } = busy.address();
  try {
    const p = run(['--no-browser', '--port', String(port)], 'me@gmail.com');
    assert.equal(await p.code, 1);
    assert.equal(p.io.stdout, '');
    assert.equal(p.io.stderr, `${CLI}: 127.0.0.1:${port} 포트를 이미 다른 프로그램이 씁니다. 그 프로그램을 끄거나 다른 --port 를 주세요.\n`);
  } finally {
    busy.close();
  }
});

test('--port 는 1에서 65535 사이의 숫자여야 한다', async () => {
  for (const bad of ['0', '70000', 'abc', '80x']) {
    const p = run(['--no-browser', '--port', bad], 'me@gmail.com');
    assert.equal(await p.code, 1);
    assert.equal(p.io.stderr, `${CLI}: --port 는 1에서 65535 사이의 숫자여야 합니다: ${bad}\n`);
  }
});
