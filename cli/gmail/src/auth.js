import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { chmod, copyFile, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

// gmail.modify 는 읽기, 라벨, 읽음 표시, 보관, 휴지통, 임시 보관함, 보내기를 모두 할 수 있다 (영구 삭제는 못 한다).
// openid email 은 계정 목록에 이메일을 보여 주려고 함께 받는다.
export const MODIFY_SCOPE = 'https://www.googleapis.com/auth/gmail.modify';
const SCOPE = `${MODIFY_SCOPE} openid email`;
// 이것 없이는 명령이 돌지 않는 권한과, Google 권한 화면에 뜨는 이름 (화면 문구는 짐작이라 scope 이름을 함께 쓴다).
export const REQUIRED_SCOPES = {
  [MODIFY_SCOPE]: "'Gmail 이메일 읽기, 작성, 보내기'(gmail.modify)",
};
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';

export const CONFIG_DIR = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'gmail');
const CREDENTIALS = join(CONFIG_DIR, 'credentials.json');

// 계정마다 토큰을 따로 둔다. default는 예전부터 쓰던 token.json, 나머지는 token.<이름>.json.
export const DEFAULT_ACCOUNT = 'default';
let account = DEFAULT_ACCOUNT;

export function setAccount(name) {
  if (!name) return;
  if (!/^[\w.-]+$/.test(name)) throw new Error(`계정 이름에는 영문, 숫자, _ . - 만 쓸 수 있습니다: ${name}`);
  account = name;
}

export const currentAccount = () => account;

const authHint = () => (account === DEFAULT_ACCOUNT ? 'gmail auth' : `gmail auth --account ${account}`);

const tokenPath = (name = account) =>
  join(CONFIG_DIR, name === DEFAULT_ACCOUNT ? 'token.json' : `token.${name}.json`);

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

async function writeSecret(path, data) {
  await mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });
  await writeFile(path, JSON.stringify(data, null, 2), { mode: 0o600 });
}

async function loadClient() {
  const raw = await readJson(CREDENTIALS);
  if (!raw) {
    throw new Error(
      `OAuth 클라이언트 파일이 없습니다: ${CREDENTIALS}\n` +
      '먼저 `gmail auth --credentials <다운로드한 client_secret.json>` 을 실행하세요. (README의 "처음 설정" 참고)\n' +
      'gcal을 쓰고 있다면 같은 클라이언트를 쓸 수 있습니다: gmail auth --credentials ~/.config/gcal/credentials.json',
    );
  }
  const c = raw.installed || raw.web;
  if (!c?.client_id) throw new Error(`${CREDENTIALS} 에서 client_id를 찾지 못했습니다. Desktop app 클라이언트인지 확인하세요.`);
  return c;
}

async function postToken(params) {
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`토큰 요청 실패: ${body.error_description || body.error || res.status}`);
  return body;
}

function openBrowser(url) {
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
  try {
    spawn(cmd, [url], { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
  } catch {
    // 브라우저를 못 열어도 위에 찍은 URL로 진행할 수 있다.
  }
}

// 루프백 주소로 리디렉트를 받는 설치형 앱 OAuth 흐름 (PKCE 사용).
export async function login({ credentials } = {}) {
  if (credentials) {
    await mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });
    await copyFile(credentials, CREDENTIALS);
    await chmod(CREDENTIALS, 0o600);
  }
  const client = await loadClient();
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const state = randomBytes(16).toString('hex');

  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const redirectUri = `http://127.0.0.1:${server.address().port}`;

  const url = `${AUTH_URL}?${new URLSearchParams({
    client_id: client.client_id,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state,
  })}`;

  console.error('브라우저에서 Google 로그인을 마치세요. 열리지 않으면 아래 주소를 여세요:\n');
  console.error(url + '\n');
  openBrowser(url);

  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('5분 안에 로그인이 끝나지 않았습니다.')), 5 * 60_000);
    server.on('request', (req, res) => {
      const q = new URL(req.url, redirectUri).searchParams;
      if (!q.has('code') && !q.has('error')) {
        res.writeHead(404).end();
        return;
      }
      res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
      clearTimeout(timer);
      if (q.get('error')) {
        res.end('로그인이 취소되었습니다. 터미널로 돌아가세요.');
        const hint = q.get('error') === 'access_denied'
          ? '\n동의 화면이 "테스트" 상태라면 이 Google 계정을 테스트 사용자로 등록했는지 확인하세요.' +
            '\n(Google Cloud Console > Google 인증 플랫폼 > 대상 > 테스트 사용자. 자세한 건 gmail --help)'
          : '';
        reject(new Error(`로그인 실패: ${q.get('error')}${hint}`));
      } else if (q.get('state') !== state) {
        res.end('state 값이 맞지 않습니다.');
        reject(new Error('state 값이 맞지 않습니다. 다시 시도하세요.'));
      } else {
        res.end('로그인되었습니다. 이 창을 닫고 터미널로 돌아가세요.');
        resolve(q.get('code'));
      }
    });
  }).finally(() => server.close());

  const tok = await postToken({
    client_id: client.client_id,
    client_secret: client.client_secret ?? '',
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri,
    grant_type: 'authorization_code',
  });
  await acceptLoginToken(tok);
}

// 로그인 끝에 받은 토큰 응답을 저장한다. 테스트가 브라우저 없이 가짜 응답으로 부를 수 있게 떼어 둔다.
// 꼭 필요한 권한이 빠졌으면 저장하지 않고 실패로 끝낸다 (그 계정의 예전 토큰은 그대로 둔다).
// 응답에 scope 칸이 없으면 받은 권한을 모르므로 막지 않는다.
export async function acceptLoginToken(tok) {
  const missing = missingScopes(parseScopes(tok.scope));
  if (missing?.length) throw new Error(loginMissingMessage(missing));
  return saveToken(tok, { email: emailFromIdToken(tok.id_token) });
}

function loginMissingMessage(missing) {
  const names = scopeNames(missing);
  return `${names} 권한을 받지 않아 로그인 토큰을 저장하지 않았습니다.\n` +
    `권한 화면에서 ${names} 체크박스를 켜고 \`${authHint()}\` 로 다시 로그인하세요.`;
}

// 로그인 응답의 id_token(JWT) 본문에서 이메일을 꺼낸다. 서명 검증은 필요 없다: 방금 Google에서 직접 받은 값이다.
export function emailFromIdToken(idToken) {
  try {
    return JSON.parse(Buffer.from(idToken.split('.')[1], 'base64url').toString('utf8')).email;
  } catch {
    return undefined;
  }
}

// 토큰 응답의 scope 칸(공백으로 나눈 목록)을 배열로. 칸이 없으면 undefined (모름).
export const parseScopes = (s) => (typeof s === 'string' ? s.split(/\s+/).filter(Boolean) : undefined);

// 받은 권한 중 빠진 꼭 필요한 권한. 받은 권한을 모르면 undefined.
export const missingScopes = (scopes) =>
  scopes ? Object.keys(REQUIRED_SCOPES).filter((s) => !scopes.includes(s)) : undefined;

export const scopeNames = (scopes) => scopes.map((s) => REQUIRED_SCOPES[s] ?? s).join(', ');

// API가 403 insufficient authentication scopes 를 줄 때의 안내. 받은 권한을 알면 빠진 것만, 모르면 꼭 필요한 것 전부를 말한다.
export async function insufficientScopeMessage() {
  const tok = await readJson(tokenPath());
  const missing = missingScopes(tok?.scopes);
  const names = scopeNames(missing?.length ? missing : Object.keys(REQUIRED_SCOPES));
  return `이 계정은 ${names} 권한을 받지 않았습니다. ` +
    `\`gmail auth --logout --account ${account}\` 뒤 \`${authHint()}\` 로 다시 로그인해 권한 화면에서 체크박스를 켜세요.`;
}

// 쓰기 명령에 쓰는 안내. 0.4.0 전에 로그인한 토큰은 gmail.readonly 라 읽기만 된다.
export const writeScopeMessage = () =>
  `쓰기 권한이 없습니다. \`gmail auth --logout --account ${account}\` 뒤 \`${authHint()}\` 로 다시 로그인하세요. ` +
  `권한 화면에서 ${scopeNames([MODIFY_SCOPE])} 체크박스를 켜세요.`;

// 쓰기 명령 전에 부른다. 받은 권한이 적혀 있고 gmail.modify 가 없으면 API를 부르지 않고 알린다.
// 받은 권한을 모르는 토큰은 막지 않는다 (API가 403을 주면 그때 같은 안내를 한다).
export async function requireWriteScope() {
  const tok = await readJson(tokenPath());
  if (tok?.scopes && !tok.scopes.includes(MODIFY_SCOPE)) throw new Error(writeScopeMessage());
}

async function saveToken(tok, prev = {}) {
  const data = {
    access_token: tok.access_token,
    refresh_token: tok.refresh_token || prev.refresh_token,
    expires_at: Date.now() + (tok.expires_in ?? 3600) * 1000,
    email: prev.email,
    // refresh 응답에 scope 가 없으면 전에 적어 둔 값을 둔다. 예전 토큰은 둘 다 없어 모름으로 남는다.
    scopes: parseScopes(tok.scope) ?? prev.scopes,
  };
  await writeSecret(tokenPath(), data);
  return data;
}

export async function logout() {
  await rm(tokenPath(), { force: true });
}

// 로그인한 계정 목록: [{ name, email, scopes, missing }]. 받은 권한을 모르는 예전 토큰은 scopes, missing 이 없다.
export async function listAccounts() {
  let files;
  try {
    files = await readdir(CONFIG_DIR);
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  const names = files
    .map((f) => (f === 'token.json' ? DEFAULT_ACCOUNT : f.match(/^token\.(.+)\.json$/)?.[1]))
    .filter(Boolean)
    .sort((a, b) => (a === DEFAULT_ACCOUNT ? -1 : b === DEFAULT_ACCOUNT ? 1 : a.localeCompare(b)));
  return Promise.all(names.map(async (name) => {
    const tok = await readJson(tokenPath(name));
    return { name, email: tok?.email, scopes: tok?.scopes, missing: missingScopes(tok?.scopes) };
  }));
}

// 유효한 access token을 돌려준다. 만료가 1분 안쪽이거나 force면 refresh token으로 새로 받는다.
export async function getAccessToken({ force = false } = {}) {
  const tok = await readJson(tokenPath());
  if (!tok?.refresh_token) {
    throw new Error(`${account} 계정의 로그인 정보가 없습니다. \`${authHint()}\` 를 먼저 실행하세요.`);
  }
  if (!force && tok.expires_at - Date.now() > 60_000) return tok.access_token;
  const client = await loadClient();
  const fresh = await postToken({
    client_id: client.client_id,
    client_secret: client.client_secret ?? '',
    refresh_token: tok.refresh_token,
    grant_type: 'refresh_token',
  }).catch((e) => {
    throw new Error(`${e.message}\n로그인이 만료되었을 수 있습니다. \`${authHint()}\` 를 다시 실행하세요.`);
  });
  return (await saveToken(fresh, tok)).access_token;
}
