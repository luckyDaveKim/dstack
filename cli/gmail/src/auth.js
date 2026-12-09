import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { chmod, copyFile, mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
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

// 계정 이름은 로그인한 Google 계정 email의 @ 앞부분이다 (1k2m3g4@gmail.com 이면 1k2m3g4).
// 토큰은 계정마다 token.<이름>.json, 기본 계정은 config.json의 default 칸에 둔다.
// default는 이름이 아니라 기본 계정을 가리키는 말이다 (-a default, GMAIL_ACCOUNT=default).
// 예전 기본 계정의 token.json은 처음 쓸 때 email로 이름을 정해 token.<이름>.json으로 옮기고 기본으로 둔다.
// email을 알아내지 못하거나 그 이름을 다른 계정이 쓰면 token.json을 그대로 두고 이름 default로 쓴다.
export const DEFAULT_ACCOUNT = 'default';
const LEGACY_TOKEN = join(CONFIG_DIR, 'token.json');
const CONFIG = join(CONFIG_DIR, 'config.json');
// -a로 준 계정 이름. null이면 기본 계정
let account = null;

function checkName(name) {
  if (!/^[\w.-]+$/.test(name)) throw new Error(`계정 이름에는 영문, 숫자, _ . - 만 쓸 수 있습니다: ${name}`);
}

export function setAccount(name) {
  if (!name) return;
  checkName(name);
  account = name === DEFAULT_ACCOUNT ? null : name;
}

// -a로 준 이름. 주지 않았으면 default
export const currentAccount = () => account ?? DEFAULT_ACCOUNT;

const authHint = (name = account) =>
  (!name || name === DEFAULT_ACCOUNT ? 'gmail auth' : `gmail auth --account ${name}`);

const tokenPath = (name) => (name === DEFAULT_ACCOUNT ? LEGACY_TOKEN : join(CONFIG_DIR, `token.${name}.json`));

// email의 @ 앞부분을 계정 이름으로. 소문자로 쓰고 영문, 숫자, _ . - 가 아닌 글자는 - 로 바꾼다.
// 영문이나 숫자로 시작하지 않거나 default면 만들지 못한다 (undefined).
export function nameFromEmail(email) {
  const name = String(email ?? '').split('@')[0].trim().toLowerCase().replace(/[^\w.-]/g, '-');
  return /^[a-z0-9]/.test(name) && name !== DEFAULT_ACCOUNT ? name : undefined;
}

const sameEmail = (a, b) => Boolean(a && b) && a.trim().toLowerCase() === b.trim().toLowerCase();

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

async function readConfig() {
  return (await readJson(CONFIG)) ?? {};
}

async function writeConfig(data) {
  await mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });
  await writeFile(CONFIG, JSON.stringify(data, null, 2) + '\n');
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

// 127.0.0.1:<port>에서 듣는다. port가 0이면 OS가 고른다.
async function listen(server, port) {
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', resolve);
    });
  } catch (e) {
    if (e.code === 'EADDRINUSE') throw new Error(`127.0.0.1:${port} 포트를 이미 다른 프로그램이 씁니다. 그 프로그램을 끄거나 다른 --port 를 주세요.`);
    if (e.code === 'EACCES') throw new Error(`127.0.0.1:${port} 포트를 열 권한이 없습니다. 1024 이상의 --port 를 주세요.`);
    throw e;
  }
}

// 루프백 주소로 리디렉트를 받는 설치형 앱 OAuth 흐름 (PKCE 사용).
// noBrowser면 브라우저를 열지 않고 로그인 주소를 stdout에 `AUTH_URL <주소>` 한 줄로 쓴다.
// 다른 기계의 브라우저가 ssh -L 로 이 기계의 port에 리디렉트를 보내게 하려는 것이다.
// 그때 -a 로 준 이름은 --name 처럼 저장할 이름이다.
export async function login({ credentials, name, port = 0, noBrowser = false, replace = false } = {}) {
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
  await listen(server, port);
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

  if (noBrowser) {
    await new Promise((resolve) => process.stdout.write(`AUTH_URL ${url}\n`, resolve));
    console.error(`브라우저에서 위 AUTH_URL 주소를 열어 Google 로그인을 마치세요. ${redirectUri} 로 오는 리디렉트를 기다립니다.`);
  } else {
    console.error('브라우저에서 Google 로그인을 마치세요. 열리지 않으면 아래 주소를 여세요:\n');
    console.error(url + '\n');
    openBrowser(url);
  }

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
  return acceptLoginToken(tok, { name: name ?? (noBrowser ? account : undefined), replace });
}

// 로그인 끝에 받은 토큰 응답을 저장하고 { name, email, isDefault }를 돌려준다.
// 테스트가 브라우저 없이 가짜 응답으로 부를 수 있게 떼어 둔다.
// 꼭 필요한 권한이 빠졌으면 저장하지 않고 실패로 끝낸다 (그 계정의 예전 토큰은 그대로 둔다).
// 응답에 scope 칸이 없으면 받은 권한을 모르므로 막지 않는다.
// 기본 계정이 없으면 이 계정이 기본이 된다. replace면 다른 계정이 쓰는 이름이어도 덮어쓴다.
export async function acceptLoginToken(tok, { name: given, replace = false } = {}) {
  const missing = missingScopes(parseScopes(tok.scope));
  if (missing?.length) throw new Error(loginMissingMessage(missing));
  const email = emailFromIdToken(tok.id_token);
  const name = await loginName(email, given, replace);
  await saveToken(name, tok, { email });
  const config = await readConfig();
  if (!config.default && name !== DEFAULT_ACCOUNT && !(await readJson(LEGACY_TOKEN))) {
    await writeConfig({ ...config, default: name });
  }
  return { name, email, isDefault: (await defaultName()) === name };
}

// 로그인한 계정을 저장할 이름. --name으로 준 이름, 같은 email로 로그인한 계정이 있으면 그 이름,
// 아니면 email의 @ 앞부분이다. -a로 이름을 주었으면 로그인한 계정이 그 이름이어야 한다.
// 그 이름을 다른 계정이 쓰고 있으면 저장하지 않는다 (--name으로 다른 이름을 주거나 --replace로 덮어쓴다).
async function loginName(email, given, replace) {
  await migrateLegacyToken();
  if (given) {
    checkName(given);
    if (given === DEFAULT_ACCOUNT) throw new Error('default는 기본 계정을 가리키는 말이라 계정 이름으로 쓸 수 없습니다.');
    if (account && account !== given) throw new Error(`-a ${account} 와 --name ${given} 이 다릅니다. 하나만 주세요.`);
  }
  const saved = await Promise.all((await tokenNames()).map(async (n) => ({ name: n, email: (await readJson(tokenPath(n)))?.email })));
  const same = email ? saved.find((a) => sameEmail(a.email, email)) : undefined;
  const wanted = given ?? account;
  if (same) {
    if (wanted && wanted !== same.name) {
      throw new Error(`${email} 계정은 이미 ${same.name} 이름으로 로그인되어 있어 ${wanted} 이름으로 저장하지 않았습니다.`);
    }
    return same.name;
  }
  const auto = nameFromEmail(email);
  const name = wanted ?? auto;
  if (!name) {
    throw new Error(`${email ? `${email} 에서 계정 이름을 만들지 못해` : '로그인한 계정의 email을 알아내지 못해'} 토큰을 저장하지 않았습니다. ` +
      '`gmail auth --name <이름>` 으로 이름을 주세요.');
  }
  const there = saved.find((a) => a.name === name);
  // 그 이름의 토큰은 다른 계정의 것이다. email을 모르는 예전 토큰은 이름을 직접 주었을 때만 덮어쓴다.
  if (there && (there.email || !wanted) && !replace) {
    // 종료 코드 3은 이 경우만 쓴다. 부르는 프로그램이 --replace 로 다시 부를지 정할 수 있게 한다.
    throw Object.assign(new Error(`${name} 이름은 이미 다른 계정${there.email ? `(${there.email})` : ''}이 씁니다. 토큰을 저장하지 않았습니다. ` +
      '`gmail auth --name <이름>` 으로 다른 이름을 주거나 --replace 로 덮어쓰세요.'), { exitCode: 3 });
  }
  if (account && !given && email && auto !== account && !there) {
    throw new Error(`로그인한 계정(${email})이 ${account} 계정이 아니라 토큰을 저장하지 않았습니다. ` +
      `이 계정을 ${account} 이름으로 더하려면 \`gmail auth --name ${account}\` 를 쓰세요.`);
  }
  return name;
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

// 토큰의 계정 email. 예전 token.json에 email이 적혀 있지 않을 때 계정 이름을 정하려고 묻는다. 모르면 undefined.
async function fetchEmail(accessToken) {
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', { headers: { authorization: `Bearer ${accessToken}` } });
  return res.ok ? (await res.json()).emailAddress : undefined;
}

// 토큰 응답의 scope 칸(공백으로 나눈 목록)을 배열로. 칸이 없으면 undefined (모름).
export const parseScopes = (s) => (typeof s === 'string' ? s.split(/\s+/).filter(Boolean) : undefined);

// 받은 권한 중 빠진 꼭 필요한 권한. 받은 권한을 모르면 undefined.
export const missingScopes = (scopes) =>
  scopes ? Object.keys(REQUIRED_SCOPES).filter((s) => !scopes.includes(s)) : undefined;

export const scopeNames = (scopes) => scopes.map((s) => REQUIRED_SCOPES[s] ?? s).join(', ');

// API가 403 insufficient authentication scopes 를 줄 때의 안내. 받은 권한을 알면 빠진 것만, 모르면 꼭 필요한 것 전부를 말한다.
export async function insufficientScopeMessage() {
  const name = await resolveAccount();
  const tok = await readJson(tokenPath(name));
  const missing = missingScopes(tok?.scopes);
  const names = scopeNames(missing?.length ? missing : Object.keys(REQUIRED_SCOPES));
  return `이 계정은 ${names} 권한을 받지 않았습니다. ` +
    `\`gmail auth --logout --account ${name}\` 뒤 \`${authHint(name)}\` 로 다시 로그인해 권한 화면에서 체크박스를 켜세요.`;
}

// 쓰기 명령에 쓰는 안내. 0.4.0 전에 로그인한 토큰은 gmail.readonly 라 읽기만 된다.
export async function writeScopeMessage() {
  const name = await resolveAccount();
  return `쓰기 권한이 없습니다. \`gmail auth --logout --account ${name}\` 뒤 \`${authHint(name)}\` 로 다시 로그인하세요. ` +
    `권한 화면에서 ${scopeNames([MODIFY_SCOPE])} 체크박스를 켜세요.`;
}

// 쓰기 명령 전에 부른다. 받은 권한이 적혀 있고 gmail.modify 가 없으면 API를 부르지 않고 알린다.
// 받은 권한을 모르는 토큰은 막지 않는다 (API가 403을 주면 그때 같은 안내를 한다).
export async function requireWriteScope() {
  const tok = await readJson(tokenPath(await resolveAccount()));
  if (tok?.scopes && !tok.scopes.includes(MODIFY_SCOPE)) throw new Error(await writeScopeMessage());
}

async function saveToken(name, tok, prev = {}) {
  const data = {
    access_token: tok.access_token,
    refresh_token: tok.refresh_token || prev.refresh_token,
    expires_at: Date.now() + (tok.expires_in ?? 3600) * 1000,
    email: prev.email,
    // refresh 응답에 scope 가 없으면 전에 적어 둔 값을 둔다. 예전 토큰은 둘 다 없어 모름으로 남는다.
    scopes: parseScopes(tok.scope) ?? prev.scopes,
  };
  await writeSecret(tokenPath(name), data);
  return data;
}

// 지금 쓸 계정의 토큰을 지우고 그 이름을 돌려준다. 기본 계정이었으면 기본 표시도 지운다.
export async function logout() {
  const name = await resolveAccount();
  await rm(tokenPath(name), { force: true });
  const { default: def, ...rest } = await readConfig();
  if (def === name) await writeConfig(rest);
  return name;
}

// 토큰 파일이 있는 계정 이름. 옮기지 못한 token.json은 default
async function tokenNames() {
  let files;
  try {
    files = await readdir(CONFIG_DIR);
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  return files
    .map((f) => (f === 'token.json' ? DEFAULT_ACCOUNT : f.match(/^token\.(.+)\.json$/)?.[1]))
    .filter(Boolean);
}

// 기본 계정 이름. config.json의 default, 없으면 옮기지 못한 token.json(default). 둘 다 없으면 undefined.
async function defaultName() {
  const name = (await readConfig()).default;
  if (name) return name;
  return (await readJson(LEGACY_TOKEN)) ? DEFAULT_ACCOUNT : undefined;
}

// 지금 쓸 계정 이름. -a로 준 이름, 주지 않았으면 기본 계정이다.
export async function resolveAccount() {
  if (account) return account;
  await migrateLegacyToken();
  const name = await defaultName();
  if (name) return name;
  const names = (await tokenNames()).sort();
  throw new Error(names.length
    ? `기본 계정이 없습니다. \`gmail accounts --set-default <이름>\` 으로 정하거나 -a <이름> 을 주세요. 있는 계정: ${names.join(', ')}`
    : '로그인한 계정이 없습니다. `gmail auth` 를 먼저 실행하세요.');
}

// 예전 token.json을 email의 @ 앞부분 이름으로 옮기고 기본 계정으로 둔다. 여러 번 불러도 같다.
// email이 적혀 있지 않으면 API로 한 번 묻는다. 알아내지 못하거나 그 이름을 다른 계정이 쓰면 그대로 둔다.
async function migrateLegacyToken() {
  const tok = await readJson(LEGACY_TOKEN);
  if (!tok) return;
  let { email } = tok;
  if (!email) {
    try {
      email = await fetchEmail(await accessTokenOf(DEFAULT_ACCOUNT));
    } catch {
      return;
    }
  }
  const name = nameFromEmail(email);
  if (!name) return;
  const target = tokenPath(name);
  const there = await readJson(target);
  if (there && !sameEmail(there.email, email)) return;
  try {
    if (there) {
      // 같은 계정의 토큰이 그 이름으로 이미 있다. 그것을 쓴다.
      await rm(LEGACY_TOKEN, { force: true });
    } else {
      if (!tok.email) {
        const latest = await readJson(LEGACY_TOKEN);
        if (!latest) return;
        await writeSecret(LEGACY_TOKEN, { ...latest, email });
      }
      await rename(LEGACY_TOKEN, target);
    }
  } catch (e) {
    // 함께 돈 다른 명령이 먼저 옮겼다.
    if (e.code !== 'ENOENT') throw e;
  }
  const config = await readConfig();
  if (!config.default) await writeConfig({ ...config, default: name });
}

// 로그인한 계정 목록: [{ name, email, default, scopes, missing }]. 기본 계정이 맨 앞이다.
// 받은 권한을 모르는 예전 토큰은 scopes, missing 이 없다.
export async function listAccounts() {
  await migrateLegacyToken();
  const def = await defaultName();
  const names = (await tokenNames()).sort((a, b) => (a === def ? -1 : b === def ? 1 : a.localeCompare(b)));
  return Promise.all(names.map(async (name) => {
    const tok = await readJson(tokenPath(name));
    return { name, email: tok?.email, default: name === def, scopes: tok?.scopes, missing: missingScopes(tok?.scopes) };
  }));
}

// 기본 계정을 바꾼다. default를 주면 옮기지 못한 token.json을 기본으로 되돌린다.
export async function setDefaultAccount(name) {
  checkName(name);
  await migrateLegacyToken();
  const names = (await tokenNames()).sort();
  if (!names.includes(name)) throw new Error(`${name} 계정이 없습니다. 있는 계정: ${names.join(', ') || '없음'}`);
  const { default: _, ...rest } = await readConfig();
  await writeConfig(name === DEFAULT_ACCOUNT ? rest : { ...rest, default: name });
}

// 지금 쓸 계정의 access token. 만료가 1분 안쪽이거나 force면 refresh token으로 새로 받는다.
export async function getAccessToken({ force = false } = {}) {
  return accessTokenOf(await resolveAccount(), { force });
}

async function accessTokenOf(name, { force = false } = {}) {
  const tok = await readJson(tokenPath(name));
  if (!tok?.refresh_token) {
    throw new Error(`${name} 계정의 로그인 정보가 없습니다. \`${authHint(name)}\` 를 먼저 실행하세요.`);
  }
  if (!force && tok.expires_at - Date.now() > 60_000) return tok.access_token;
  const client = await loadClient();
  const fresh = await postToken({
    client_id: client.client_id,
    client_secret: client.client_secret ?? '',
    refresh_token: tok.refresh_token,
    grant_type: 'refresh_token',
  }).catch((e) => {
    throw new Error(`${e.message}\n로그인이 만료되었을 수 있습니다. \`${authHint(name)}\` 를 다시 실행하세요.`);
  });
  return (await saveToken(name, fresh, tok)).access_token;
}
