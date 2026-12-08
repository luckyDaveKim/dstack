import { mkdir, readdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const CONFIG_DIR = join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'icloud');

// 계정 이름은 Apple ID 의 @ 앞부분이다 (me@icloud.com 이면 me).
// 로그인 세션은 계정마다 session.<이름>.json(권한 600), 기본 계정은 config.json 의 default 칸에 둔다.
// default 는 이름이 아니라 기본 계정을 가리키는 말이다 (-a default, ICLOUD_ACCOUNT=default).
// 비밀번호는 어디에도 저장하지 않는다.
export const DEFAULT_ACCOUNT = 'default';
const CONFIG = join(CONFIG_DIR, 'config.json');
// -a 로 준 계정 이름. null 이면 기본 계정
let account = null;

/** 세션이 없거나 끝나 다시 로그인해야 할 때. bin 이 종료 코드 2로 끝낸다. */
export class SessionExpired extends Error {}

function checkName(name) {
  if (!/^[\w.-]+$/.test(name)) throw new Error(`계정 이름에는 영문, 숫자, _ . - 만 쓸 수 있습니다: ${name}`);
}

export function setAccount(name) {
  if (!name) return;
  checkName(name);
  account = name === DEFAULT_ACCOUNT ? null : name;
}

/** 다시 로그인할 때 칠 명령. */
export const authCommand = (name, appleId) =>
  ['icloud auth', name && name !== DEFAULT_ACCOUNT ? `-a ${name}` : '', appleId ? `--user ${appleId}` : ''].filter(Boolean).join(' ');

export const sessionPath = (name) => join(CONFIG_DIR, `session.${name}.json`);

// Apple ID 를 계정 이름으로. 소문자로 쓰고 영문, 숫자, _ . - 가 아닌 글자는 - 로 바꾼다.
// 영문이나 숫자로 시작하지 않거나 default 면 만들지 못한다 (undefined).
export function nameFromAppleId(appleId) {
  const name = String(appleId ?? '').split('@')[0].trim().toLowerCase().replace(/[^\w.-]/g, '-');
  return /^[a-z0-9]/.test(name) && name !== DEFAULT_ACCOUNT ? name : undefined;
}

const sameId = (a, b) => Boolean(a && b) && a.trim().toLowerCase() === b.trim().toLowerCase();

async function readJson(path) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

// 임시 파일에 쓰고 옮긴다. 쓰다 멈춰도 예전 파일이 그대로 남는다.
async function writeJson(path, data, mode) {
  await mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2) + '\n', { mode });
  await rename(tmp, path);
}

const readConfig = async () => (await readJson(CONFIG)) ?? {};
const writeConfig = (data) => writeJson(CONFIG, data, 0o644);

async function savedNames() {
  let files;
  try {
    files = await readdir(CONFIG_DIR);
  } catch (e) {
    if (e.code === 'ENOENT') return [];
    throw e;
  }
  return files.map((f) => f.match(/^session\.(.+)\.json$/)?.[1]).filter(Boolean).sort();
}

// 지금 쓸 계정 이름. -a 로 준 이름, 주지 않았으면 기본 계정이다.
export async function resolveAccount() {
  if (account) return account;
  const name = (await readConfig()).default;
  if (name) return name;
  const names = await savedNames();
  if (names.length) {
    throw new Error(`기본 계정이 없습니다. \`icloud accounts --set-default <이름>\` 으로 정하거나 -a <이름> 을 주세요. 있는 계정: ${names.join(', ')}`);
  }
  throw new SessionExpired('로그인한 계정이 없습니다. `icloud auth` 를 먼저 실행하세요.');
}

/** 지금 계정의 저장한 세션. 없으면 SessionExpired. */
export async function loadSession() {
  const name = await resolveAccount();
  const session = await readJson(sessionPath(name));
  if (!session) throw new SessionExpired(`${name} 계정은 로그인하지 않았습니다. \`${authCommand(name)}\` 를 실행하세요.`);
  return { name, session };
}

export const readSession = (name) => readJson(sessionPath(name));

export const saveSession = (name, session) => writeJson(sessionPath(name), session, 0o600);

// 로그인할 Apple ID 를 저장할 이름. --name 으로 준 이름, 같은 Apple ID 로 저장한 계정이 있으면 그 이름, 아니면 @ 앞부분이다.
// -a 로 이름을 주었으면 Apple ID 가 그 이름이어야 한다. 그 이름을 다른 Apple ID 가 쓰고 있으면 저장하지 않는다.
// 비밀번호를 묻기 전에 부른다.
export async function loginName(appleId, given) {
  if (given) {
    checkName(given);
    if (given === DEFAULT_ACCOUNT) throw new Error('default는 기본 계정을 가리키는 말이라 계정 이름으로 쓸 수 없습니다.');
    if (account && account !== given) throw new Error(`-a ${account} 와 --name ${given} 이 다릅니다. 하나만 주세요.`);
  }
  const saved = await Promise.all((await savedNames()).map(async (n) => ({ name: n, appleId: (await readSession(n))?.appleId })));
  const same = saved.find((a) => sameId(a.appleId, appleId));
  const wanted = given ?? account;
  if (same) {
    if (wanted && wanted !== same.name) {
      throw new Error(`${appleId} 계정은 이미 ${same.name} 이름으로 저장되어 있어 ${wanted} 이름으로 저장하지 않습니다.`);
    }
    return same.name;
  }
  const auto = nameFromAppleId(appleId);
  const name = wanted ?? auto;
  if (!name) throw new Error(`${appleId} 에서 계정 이름을 만들지 못했습니다. \`icloud auth --name <이름>\` 으로 이름을 주세요.`);
  const there = saved.find((a) => a.name === name);
  if (there) {
    throw new Error(`${name} 이름은 이미 다른 계정${there.appleId ? `(${there.appleId})` : ''}이 씁니다. ` +
      '`icloud auth --name <이름>` 으로 다른 이름을 주세요.');
  }
  if (account && !given && auto !== account) {
    throw new Error(`${appleId} 는 ${account} 계정이 아닙니다. 이 Apple ID 를 ${account} 이름으로 더하려면 \`icloud auth --name ${account}\` 를 쓰세요.`);
  }
  return name;
}

/** 로그인 결과를 저장하고 { name, isDefault } 를 돌려준다. 기본 계정이 없으면 이 계정이 기본이 된다. */
export async function storeLogin(name, session) {
  await saveSession(name, session);
  const config = await readConfig();
  if (!config.default) await writeConfig({ ...config, default: name });
  return { name, isDefault: (config.default ?? name) === name };
}

/** 지금 계정의 세션을 지우고 그 이름을 돌려준다. 기본 계정이었으면 기본 표시도 지운다. Apple 에는 묻지 않는다. */
export async function removeSession() {
  const name = await resolveAccount();
  await rm(sessionPath(name), { force: true });
  const { default: def, ...rest } = await readConfig();
  if (def === name) await writeConfig(rest);
  return name;
}

/** 저장한 계정 목록: [{ name, appleId, default }]. 기본 계정이 맨 앞이다. 토큰은 넣지 않는다. */
export async function listAccounts() {
  const def = (await readConfig()).default;
  const names = (await savedNames()).sort((a, b) => (a === def ? -1 : b === def ? 1 : a.localeCompare(b)));
  return Promise.all(names.map(async (name) => ({
    name,
    appleId: (await readSession(name))?.appleId,
    default: name === def,
  })));
}

export async function setDefaultAccount(name) {
  checkName(name);
  const names = await savedNames();
  if (!names.includes(name)) throw new Error(`${name} 계정이 없습니다. 있는 계정: ${names.join(', ') || '없음'}`);
  await writeConfig({ ...(await readConfig()), default: name });
}
