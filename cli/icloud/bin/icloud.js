#!/usr/bin/env node
import { parseArgs } from 'node:util';
import * as c from '../src/commands.js';
import { SessionExpired, setAccount } from '../src/auth.js';
import { safeText } from '../src/terminal.js';
import { VERSION, checkForUpdate } from '../src/update.js';

const HELP = `icloud: iCloud Drive 를 터미널에서 읽고 폴더를 로컬로 미러링, 미리 알림 읽기 (읽기 전용)

사용법:
  icloud auth [--user <Apple ID>] [--name <이름>]
                                    Apple ID 와 비밀번호, 2단계 인증 코드를 묻고 세션을 저장. 계정 이름은 Apple ID 의 @ 앞부분
  icloud auth --logout              이 계정의 세션 파일 지우기
  icloud accounts [--set-default <이름>]
                                    로그인한 계정 목록 (* 표시가 기본 계정), 기본 계정 바꾸기
  icloud ls [<경로>]                 폴더 목록. 경로를 안 주면 iCloud Drive 맨 위 (/)
  icloud ls --apps                  앱 보관함 목록 (Obsidian, Pages 같은 앱의 iCloud 폴더)
  icloud get <경로> [-o <파일|폴더|->]
                                    파일 하나 받기. -o 를 안 주면 현재 폴더에 같은 이름으로. - 면 stdout
  icloud sync <원격 폴더> <로컬 폴더> [--dry-run]
                                    원격 폴더를 로컬 폴더로 한 방향 미러
  icloud reminders lists            미리 알림 목록과 안 끝난 미리 알림 수
  icloud reminders list [--list <이름>] [--due today|overdue|<YYYY-MM-DD>] [--all]
                                    미리 알림. 기본은 안 끝난 것만, --all 이면 끝난 것도

공통 옵션:
  -a, --account <이름>   쓸 계정 (기본: 기본 계정, 환경변수 ICLOUD_ACCOUNT). default 는 기본 계정
  --json                 JSON 한 줄로 출력

경로:
  / 는 iCloud Drive 맨 위, Documents/a.pdf 처럼 이름을 / 로 잇습니다. 파일 이름은 확장자까지 씁니다.
  첫 조각이 맨 위에 없으면 앱 보관함 이름(Obsidian)이나 컨테이너(iCloud.md.obsidian)로 찾습니다.
  예: icloud ls Obsidian        icloud sync Obsidian/MyVault ~/vault

sync:
  로컬 폴더의 .icloud-sync.json 에 sync 가 받은 파일을 적고, 다음에는 바뀐 파일만 받습니다.
  원격에서 없어진 파일은 sync 가 받은 것만 지웁니다. 그 밖의 로컬 파일은 지우거나 덮어쓰지 않습니다.
  --dry-run 이면 무엇을 받고 지울지 찍기만 합니다.

reminders list:
  --list <이름>   이 목록의 것만 (이름은 reminders lists 로 봅니다)
  --due today     기한이 오늘인 것 (로컬 시간대)
  --due overdue   기한이 지난 것
  --due <날짜>    기한이 그 날짜(YYYY-MM-DD)인 것
  한 줄에 [ ] 제목 (목록, 기한, 깃발) 을 찍습니다. 끝난 것은 [x], 우선순위는 !!! !! ! 입니다.
  하위 항목은 부모 바로 아래에 두 칸 들여씁니다.

끝 코드: 0 성공, 2 세션이 끝남(찍힌 icloud auth 명령으로 다시 로그인), 1 그 밖의 오류

읽기만 합니다: iCloud 의 파일과 미리 알림을 만들거나 바꾸거나 지우지 않습니다.
비밀번호는 저장하지 않습니다. 세션은 몇 주에서 몇 달 뒤 끝나며 그때 icloud auth 를 다시 실행합니다.
고급 데이터 보호(Advanced Data Protection)를 켠 계정은 쓸 수 없습니다.

업데이트: 하루 한 번 새 버전을 확인해 알려 줍니다.
  ICLOUD_AUTO_UPDATE=1 이면 알리는 대신 백그라운드에서 설치합니다 (메이저 버전이 바뀔 때는 알리기만 함).
`;

const COMMON = {
  account: { type: 'string', short: 'a' },
  json: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

const COMMANDS = {
  auth: [c.cmdAuth, { user: { type: 'string', short: 'u' }, name: { type: 'string' }, logout: { type: 'boolean' } }],
  accounts: [c.cmdAccounts, { 'set-default': { type: 'string' } }],
  ls: [c.cmdLs, { apps: { type: 'boolean' } }],
  get: [c.cmdGet, { out: { type: 'string', short: 'o' } }],
  sync: [c.cmdSync, { 'dry-run': { type: 'boolean', short: 'n' } }],
  reminders: [c.cmdReminders, { list: { type: 'string' }, due: { type: 'string' }, all: { type: 'boolean' } }],
};
const ALIASES = { login: 'auth', list: 'ls' };

// `icloud -a work ls` 처럼 명령 앞에 온 계정 옵션을 명령 뒤로 옮긴다.
function hoistAccount(argv) {
  const m = argv[0]?.match(/^(?:-a|--account)(?:=(.*))?$/);
  if (!m) return argv;
  return m[1] !== undefined
    ? [...argv.slice(1), `--account=${m[1]}`]
    : [...argv.slice(2), '--account', argv[1] ?? ''];
}

async function main(argv) {
  const [name, ...rest] = hoistAccount(argv);
  if (name === '-v' || name === '--version' || name === 'version') {
    process.stdout.write(VERSION + '\n');
    return;
  }
  await checkForUpdate();
  if (!name || name === 'help' || name === '-h' || name === '--help') {
    process.stdout.write(HELP);
    return;
  }
  const cmd = COMMANDS[ALIASES[name] ?? name];
  if (!cmd) throw new Error(`모르는 명령입니다: ${name}\n\n${HELP}`);
  const [fn, options] = cmd;
  const { values, positionals } = parseArgs({
    args: rest,
    options: { ...COMMON, ...options },
    allowPositionals: true,
    strict: true,
  });
  if (values.help) {
    process.stdout.write(HELP);
    return;
  }
  setAccount(values.account ?? process.env.ICLOUD_ACCOUNT);
  await fn(positionals, values);
}

main(process.argv.slice(2)).catch((e) => {
  // 오류에도 원격 파일 이름, 서버 응답처럼 바깥에서 온 글자가 섞일 수 있다.
  console.error(`icloud: ${safeText(e.message)}`);
  process.exit(e instanceof SessionExpired ? 2 : 1);
});
