// 네이버 아이디와 비밀번호. 코드나 저장소에는 두지 않고 환경변수나 ~/.config/naver-mail/ 에서 읽는다.
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const CONFIG_DIR = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'naver-mail');

// 계정마다 파일을 따로 둔다. default는 account.json, 나머지는 account.<이름>.json.
export const DEFAULT_ACCOUNT = 'default';
let account = DEFAULT_ACCOUNT;

export function setAccount(name) {
  if (!name) return;
  if (!/^[\w.-]+$/.test(name)) throw new Error(`계정 이름에는 영문, 숫자, _ . - 만 쓸 수 있습니다: ${name}`);
  account = name;
}

export const currentAccount = () => account;

export const authHint = () => (account === DEFAULT_ACCOUNT ? 'naver-mail auth' : `naver-mail auth --account ${account}`);

export const accountPath = (name = account) =>
  join(CONFIG_DIR, name === DEFAULT_ACCOUNT ? 'account.json' : `account.${name}.json`);

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

// default 계정은 환경변수 NAVER_MAIL_USER, NAVER_MAIL_PASSWORD 가 있으면 그것을 먼저 쓴다.
function fromEnv() {
  if (account !== DEFAULT_ACCOUNT) return null;
  const user = process.env.NAVER_MAIL_USER;
  const password = process.env.NAVER_MAIL_PASSWORD;
  if (!user && !password) return null;
  if (!user || !password) throw new Error('환경변수 NAVER_MAIL_USER 와 NAVER_MAIL_PASSWORD 를 둘 다 두세요.');
  return { user, password, source: 'env' };
}

// { user, password, source: 'env' | 'file' }
export async function getCredentials() {
  const env = fromEnv();
  if (env) return env;
  const saved = await readJson(accountPath());
  if (!saved?.user || !saved?.password) {
    throw new Error(
      `${account} 계정의 로그인 정보가 없습니다. \`${authHint()}\` 를 먼저 실행하세요.` +
      (account === DEFAULT_ACCOUNT ? '\n환경변수 NAVER_MAIL_USER, NAVER_MAIL_PASSWORD 로 줄 수도 있습니다.' : ''),
    );
  }
  return { user: saved.user, password: saved.password, source: 'file' };
}

// 비밀번호가 들어 있으므로 폴더는 700, 파일은 600 으로 저장한다.
export async function saveCredentials({ user, password }) {
  await mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });
  await writeFile(accountPath(), JSON.stringify({ user, password }, null, 2), { mode: 0o600 });
}

export async function removeCredentials() {
  await rm(accountPath(), { force: true });
}

// 저장한 계정 목록: [{ name, user }]. 비밀번호는 돌려주지 않는다.
export async function listAccounts() {
  let files;
  try {
    files = await readdir(CONFIG_DIR);
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  const names = files
    .map((f) => (f === 'account.json' ? DEFAULT_ACCOUNT : f.match(/^account\.(.+)\.json$/)?.[1]))
    .filter(Boolean)
    .sort((a, b) => (a === DEFAULT_ACCOUNT ? -1 : b === DEFAULT_ACCOUNT ? 1 : a.localeCompare(b)));
  return Promise.all(names.map(async (name) => ({ name, user: (await readJson(accountPath(name)))?.user })));
}
