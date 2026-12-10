// 새 버전 확인과 자동 업데이트.
//   <이름 대문자>_AUTO_UPDATE=1:      백그라운드에서 설치한다 (메이저 버전이 바뀌면 알리기만 한다)
//   <이름 대문자>_AUTO_UPDATE 없음, 0: 새 버전이 있으면 알리기만 한다
// <이름>은 package.json 의 패키지 이름(@dstack-cli/<이름>)에서 읽는다. naver-mail 이면 NAVER_MAIL_AUTO_UPDATE.
// 원본은 cli/shared/update.js 이고 각 CLI 의 src/update.js 는 그 복사본이다. 고칠 때는 원본을 고치고 `node cli/shared/sync.mjs` 로 복사한다.
// 명령을 늦추지 않도록 registry 확인과 설치는 떼어 낸 자식 프로세스가 하루 한 번 하고,
// 결과는 update.json에 남겨 다음 실행 때 읽는다.
import { spawn } from 'node:child_process';
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, sep } from 'node:path';
import { CONFIG_DIR } from './auth.js';

const PKG_DIR = join(dirname(fileURLToPath(import.meta.url)), '..');
const STATE = join(CONFIG_DIR, 'update.json');
const DAY = 86_400_000;

const pkg = JSON.parse(await readFile(join(PKG_DIR, 'package.json'), 'utf8'));
export const VERSION = pkg.version;
const NAME = pkg.name.replace(/^@dstack-cli\//, '');
const ENV = `${NAME.toUpperCase().replace(/-/g, '_')}_AUTO_UPDATE`;

const autoUpdate = () => process.env[ENV]?.trim() === '1';

// "1.2.3" 비교. 프리릴리스 꼬리는 무시한다.
export function newer(a, b) {
  const pa = a.split(/[.-]/).map(Number);
  const pb = b.split(/[.-]/).map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  return false;
}
const major = (v) => Number(v.split('.')[0]);
export const canAutoInstall = (from, to) => major(from) === major(to);

async function readState() {
  try {
    return JSON.parse(await readFile(STATE, 'utf8'));
  } catch {
    return {};
  }
}

async function writeState(s) {
  await mkdir(CONFIG_DIR, { recursive: true, mode: 0o700 });
  await writeFile(STATE, JSON.stringify(s, null, 2));
}

// npm link 등으로 소스 폴더에서 돌 때는 건너뛴다. 작업 중인 코드를 덮어쓰지 않기 위해서다.
async function installedFromRegistry() {
  return (await realpath(PKG_DIR)).split(sep).includes('node_modules');
}

// 명령을 실행하기 전에 부른다. 알릴 것이 있으면 stderr에 한 줄 찍고, 확인할 때가 되면 자식 프로세스를 띄운다.
export async function checkForUpdate() {
  try {
    if (!(await installedFromRegistry())) return;
    const state = await readState();
    const say = (msg) => process.stderr.isTTY && process.stderr.write(`${NAME}: ${msg}\n`);

    if (state.installed === VERSION && state.installedFrom) {
      say(`업데이트했습니다: ${state.installedFrom} → ${VERSION}`);
      await writeState({ ...state, installedFrom: undefined });
    } else if (state.latest && newer(state.latest, VERSION)) {
      const auto = autoUpdate() && canAutoInstall(VERSION, state.latest);
      if (!auto) {
        say(`새 버전이 있습니다: ${VERSION} → ${state.latest}. 업데이트: npm install -g ${pkg.name}@latest`);
      }
    }

    if (Date.now() - (state.checkedAt ?? 0) > DAY) {
      await writeState({ ...state, checkedAt: Date.now() });
      spawn(process.execPath, [fileURLToPath(import.meta.url), '--worker'], {
        detached: true,
        stdio: 'ignore',
        env: process.env,
      }).unref();
    }
  } catch {
    // 업데이트 확인은 부가 기능이다. 실패해도 명령은 그대로 돈다.
  }
}

// 자식 프로세스: registry에서 최신 버전을 받아 적고, 켜져 있으면 설치한다.
async function worker() {
  const res = await fetch(`https://registry.npmjs.org/${pkg.name.replace('/', '%2f')}/latest`, {
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) return;
  const { version: latest } = await res.json();
  const state = { ...(await readState()), latest };
  await writeState(state);
  if (!autoUpdate() || !newer(latest, VERSION) || !canAutoInstall(VERSION, latest)) return;

  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const ok = await new Promise((resolve) => {
    const p = spawn(npm, ['install', '-g', `${pkg.name}@${latest}`], {
      stdio: 'ignore',
      shell: process.platform === 'win32',
    });
    p.on('error', () => resolve(false));
    p.on('exit', (code) => resolve(code === 0));
  });
  if (ok) await writeState({ ...state, installed: latest, installedFrom: VERSION });
}

if (process.argv[1] === fileURLToPath(import.meta.url) && process.argv[2] === '--worker') {
  await worker().catch(() => {});
}
