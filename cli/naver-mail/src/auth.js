import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const CONFIG_DIR = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'naver-mail');

// 계정 이름은 네이버 아이디다 (lucky_dave 나 lucky_dave@naver.com 이면 lucky_dave).
// 로그인 정보는 계정마다 account.<이름>.json, 기본 계정은 config.json의 default 칸에 둔다.
// default는 이름이 아니라 기본 계정을 가리키는 말이다 (-a default, NAVER_MAIL_ACCOUNT=default).
// 예전 기본 계정의 account.json은 처음 쓸 때 적힌 아이디로 이름을 정해 account.<이름>.json으로 옮기고 기본으로 둔다.
// 그 이름을 다른 계정이 쓰면 account.json을 그대로 두고 이름 default로 쓴다.
// 환경변수 NAVER_MAIL_USER, NAVER_MAIL_PASSWORD 가 있으면 -a 없이 쓸 때 그것을 쓴다. 이름은 그 아이디다.
export const DEFAULT_ACCOUNT = 'default';
const LEGACY = join(CONFIG_DIR, 'account.json');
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

export const authHint = (name = account) =>
  (!name || name === DEFAULT_ACCOUNT ? 'naver-mail auth' : `naver-mail auth --account ${name}`);

export const accountPath = (name) => (name === DEFAULT_ACCOUNT ? LEGACY : join(CONFIG_DIR, `account.${name}.json`));

// 네이버 아이디(메일 주소여도 된다)를 계정 이름으로. 소문자로 쓰고 영문, 숫자, _ . - 가 아닌 글자는 - 로 바꾼다.
// 영문이나 숫자로 시작하지 않거나 default면 만들지 못한다 (undefined).
export function nameFromUser(user) {
  const name = String(user ?? '').split('@')[0].trim().toLowerCase().replace(/[^\w.-]/g, '-');
  return /^[a-z0-9]/.test(name) && name !== DEFAULT_ACCOUNT ? name : undefined;
}

const sameUser = (a, b) => Boolean(a && b) && a.split('@')[0].trim().toLowerCase() === b.split('@')[0].trim().toLowerCase();

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

async function readConfig() {
  return (await readJson(CONFIG)) ?? {};
}

async function writeConfig(data) {
  await mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });
  await writeFile(CONFIG, JSON.stringify(data, null, 2) + '\n');
}

// 환경변수의 아이디. 둘 중 하나만 있으면 오류
function envUser() {
  const user = process.env.NAVER_MAIL_USER;
  const password = process.env.NAVER_MAIL_PASSWORD;
  if (!user && !password) return null;
  if (!user || !password) throw new Error('환경변수 NAVER_MAIL_USER 와 NAVER_MAIL_PASSWORD 를 둘 다 두세요.');
  return user;
}

const envName = (user) => nameFromUser(user) ?? DEFAULT_ACCOUNT;

// -a 없이 쓰거나 -a 로 환경변수 아이디의 이름을 주면 환경변수를 쓴다.
function fromEnv() {
  const user = envUser();
  if (!user || (account && account !== envName(user))) return null;
  return { user, password: process.env.NAVER_MAIL_PASSWORD, source: 'env' };
}

export async function getCredentials() {
  const env = fromEnv();
  if (env) return env;
  const name = await resolveAccount();
  const saved = await readJson(accountPath(name));
  if (!saved?.user || !saved?.password) {
    throw new Error(`${name} 계정의 로그인 정보가 없습니다. \`${authHint(name)}\` 를 먼저 실행하세요.`);
  }
  return { user: saved.user, password: saved.password, source: 'file' };
}

// 저장한 로그인 정보가 있는 계정 이름. 옮기지 못한 account.json은 default
async function savedNames() {
  let files;
  try {
    files = await readdir(CONFIG_DIR);
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  return files
    .map((f) => (f === 'account.json' ? DEFAULT_ACCOUNT : f.match(/^account\.(.+)\.json$/)?.[1]))
    .filter(Boolean);
}

// 기본 계정 이름. config.json의 default, 없으면 옮기지 못한 account.json(default). 둘 다 없으면 undefined.
async function defaultName() {
  const name = (await readConfig()).default;
  if (name) return name;
  return (await readJson(LEGACY)) ? DEFAULT_ACCOUNT : undefined;
}

// 지금 쓸 계정 이름. -a로 준 이름, 주지 않았으면 환경변수의 아이디, 없으면 기본 계정이다.
export async function resolveAccount() {
  if (account) return account;
  const user = envUser();
  if (user) return envName(user);
  await migrateLegacy();
  const name = await defaultName();
  if (name) return name;
  const names = (await savedNames()).sort();
  throw new Error(names.length
    ? `기본 계정이 없습니다. \`naver-mail accounts --set-default <이름>\` 으로 정하거나 -a <이름> 을 주세요. 있는 계정: ${names.join(', ')}`
    : '저장한 계정이 없습니다. `naver-mail auth` 를 먼저 실행하세요.\n환경변수 NAVER_MAIL_USER, NAVER_MAIL_PASSWORD 로 줄 수도 있습니다.');
}

// 예전 account.json을 아이디 이름으로 옮기고 기본 계정으로 둔다. 여러 번 불러도 같다.
async function migrateLegacy() {
  const saved = await readJson(LEGACY);
  const name = nameFromUser(saved?.user);
  if (!name) return;
  const target = accountPath(name);
  const there = await readJson(target);
  if (there && !sameUser(there.user, saved.user)) return;
  try {
    // 같은 계정의 정보가 그 이름으로 이미 있으면 그것을 쓴다.
    if (there) await rm(LEGACY, { force: true });
    else await rename(LEGACY, target);
  } catch (e) {
    // 함께 돈 다른 명령이 먼저 옮겼다.
    if (e.code !== 'ENOENT') throw e;
  }
  const config = await readConfig();
  if (!config.default) await writeConfig({ ...config, default: name });
}

// 로그인할 아이디를 저장할 이름. --name으로 준 이름, 같은 아이디로 저장한 계정이 있으면 그 이름, 아니면 아이디다.
// -a로 이름을 주었으면 아이디가 그 이름이어야 한다. 그 이름을 다른 계정이 쓰고 있으면 저장하지 않는다.
// 비밀번호를 묻기 전에 부른다.
export async function loginName(user, given) {
  await migrateLegacy();
  if (given) {
    checkName(given);
    if (given === DEFAULT_ACCOUNT) throw new Error('default는 기본 계정을 가리키는 말이라 계정 이름으로 쓸 수 없습니다.');
    if (account && account !== given) throw new Error(`-a ${account} 와 --name ${given} 이 다릅니다. 하나만 주세요.`);
  }
  const saved = await Promise.all((await savedNames()).map(async (n) => ({ name: n, user: (await readJson(accountPath(n)))?.user })));
  const same = saved.find((a) => sameUser(a.user, user));
  const wanted = given ?? account;
  if (same) {
    if (wanted && wanted !== same.name) {
      throw new Error(`${user} 계정은 이미 ${same.name} 이름으로 저장되어 있어 ${wanted} 이름으로 저장하지 않습니다.`);
    }
    return same.name;
  }
  const auto = nameFromUser(user);
  const name = wanted ?? auto;
  if (!name) throw new Error(`${user} 에서 계정 이름을 만들지 못했습니다. \`naver-mail auth --name <이름>\` 으로 이름을 주세요.`);
  const there = saved.find((a) => a.name === name);
  if (there) {
    throw new Error(`${name} 이름은 이미 다른 계정${there.user ? `(${there.user})` : ''}이 씁니다. ` +
      '`naver-mail auth --name <이름>` 으로 다른 이름을 주세요.');
  }
  if (account && !given && auto !== account) {
    throw new Error(`${user} 는 ${account} 계정이 아닙니다. 이 아이디를 ${account} 이름으로 더하려면 \`naver-mail auth --name ${account}\` 를 쓰세요.`);
  }
  return name;
}

// loginName으로 정한 이름에 저장하고 { name, isDefault }를 돌려준다. 기본 계정이 없으면 이 계정이 기본이 된다.
export async function saveCredentials(name, { user, password }) {
  await mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });
  await writeFile(accountPath(name), JSON.stringify({ user, password }, null, 2), { mode: 0o600 });
  const config = await readConfig();
  if (!config.default && name !== DEFAULT_ACCOUNT && !(await readJson(LEGACY))) {
    await writeConfig({ ...config, default: name });
  }
  return { name, isDefault: (await defaultName()) === name };
}

// 지금 쓸 계정의 저장한 정보를 지우고 그 이름을 돌려준다. 기본 계정이었으면 기본 표시도 지운다.
export async function removeCredentials() {
  const name = await resolveAccount();
  await rm(accountPath(name), { force: true });
  const { default: def, ...rest } = await readConfig();
  if (def === name) await writeConfig(rest);
  return name;
}

// 저장한 계정 목록: [{ name, user, default, env }]. 기본 계정이 맨 앞이다. 비밀번호는 넣지 않는다.
// 환경변수가 있으면 그 아이디의 계정이 기본이고 env: true다 (저장한 정보가 없어도 목록에 넣는다).
export async function listAccounts() {
  await migrateLegacy();
  const user = envUser();
  const def = user ? envName(user) : await defaultName();
  const names = await savedNames();
  if (user && !names.includes(def)) names.push(def);
  names.sort((a, b) => (a === def ? -1 : b === def ? 1 : a.localeCompare(b)));
  return Promise.all(names.map(async (name) => ({
    name,
    user: name === def && user ? user : (await readJson(accountPath(name)))?.user,
    default: name === def,
    ...(name === def && user ? { env: true } : {}),
  })));
}

// 기본 계정을 바꾼다. default를 주면 옮기지 못한 account.json을 기본으로 되돌린다.
export async function setDefaultAccount(name) {
  checkName(name);
  await migrateLegacy();
  const names = (await savedNames()).sort();
  if (!names.includes(name)) throw new Error(`${name} 계정이 없습니다. 있는 계정: ${names.join(', ') || '없음'}`);
  const { default: _, ...rest } = await readConfig();
  await writeConfig(name === DEFAULT_ACCOUNT ? rest : { ...rest, default: name });
}
