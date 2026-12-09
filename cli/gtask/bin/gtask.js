#!/usr/bin/env node
import { parseArgs } from 'node:util';
import * as c from '../src/commands.js';
import { setAccount } from '../src/auth.js';
import { VERSION, checkForUpdate } from '../src/update.js';

const HELP = `gtask: Google Tasks를 터미널에서 읽고 쓰기

사용법:
  gtask auth [--credentials <client_secret.json>] [--name <이름>]
                                                   로그인. 계정 이름은 email의 @ 앞부분 (처음 로그인한 계정이 기본 계정)
  gtask auth --logout                              저장한 토큰 지우기
  gtask auth --no-browser --port <n> [--replace]   브라우저 없는 기계에서 로그인 (README "브라우저 없는 기계에서 로그인")
  gtask accounts [--set-default <이름>]              로그인한 계정 목록 (* 표시가 기본 계정), 기본 계정 바꾸기
  gtask lists                                      할 일 목록들 (* 표시가 기본 목록)
  gtask lists add <이름>                           새 목록 만들기
  gtask list [today|week|overdue|<날짜>]           할 일 보기 (기본: 안 끝낸 일 전부)
      [--done] [-q <검색어>] [--all] [--ids]
  gtask show <id>                                  할 일 하나 자세히
  gtask add <제목> [--due <날짜>] [--notes ..] [--parent <id>]
  gtask update <id> [--title ..] [--due <날짜|none>] [--notes ..]
                                                   준 칸만 고치기. --due none 은 마감, --notes "" 는 메모 지우기
  gtask done <id> [<id> ...]                       끝냄
  gtask undone <id> [<id> ...]                     끝낸 것 되돌리기
  gtask delete <id> [--yes]
  gtask clear [--yes]                              끝낸 일을 목록에서 숨기기

공통 옵션:
  -a, --account <이름>  쓸 계정 (기본: 기본 계정, 환경변수 GTASK_ACCOUNT). default 는 기본 계정
  -l, --list <id|이름>  대상 목록 (기본: 기본 목록, 환경변수 GTASK_LIST). list에서는 여러 번 줄 수 있음
  --json                API 응답을 JSON 한 줄로 출력
  --raw                 --json과 같은 내용을 들여쓰기 해서 출력

list 필터:
  today    오늘까지 (지난 것 포함)     week     7일 안 (지난 것 포함)
  overdue  어제까지 지난 것            <날짜>   그 날 마감인 것
  필터를 주면 마감일 순, 안 주면 Google Tasks의 "내 순서"로 찍습니다.

list는 id를 숨깁니다. 끝내거나 고칠 일은 --ids (또는 -q 와 함께) 로 id를 확인하세요.

<날짜> 예: 2026-12-24  12-24  내일  tomorrow  모레  +3  금  fri
  Google Tasks는 마감 시각을 저장하지 않아서 날짜만 씁니다.

여러 계정:
  gtask auth                       계정 추가 (로그인). 이름은 email의 @ 앞부분 (me@gmail.com 이면 me)
  gtask auth --name work           이름을 직접 정해 추가 (그 이름을 다른 계정이 이미 쓸 때)
  gtask accounts                   계정 목록 (* 표시가 기본 계정)
  gtask accounts --set-default me  기본 계정 바꾸기
  gtask -a me list                 me 계정으로 실행 (-a 는 명령 앞뒤 어디든)
  export GTASK_ACCOUNT=me          이 셸에서 -a 없이 쓸 계정
  동의 화면이 "테스트" 상태면 추가할 계정을 먼저 Google Cloud Console의
  Google 인증 플랫폼 > 대상 > 테스트 사용자에 등록하세요. 안 하면 access_denied 가 뜹니다.

업데이트: 하루 한 번 새 버전을 확인해 알려 줍니다.
  GTASK_AUTO_UPDATE=1 이면 알리는 대신 백그라운드에서 설치합니다 (메이저 버전이 바뀔 때는 알리기만 함).
`;

const COMMON = {
  account: { type: 'string', short: 'a' },
  list: { type: 'string', short: 'l', multiple: true },
  json: { type: 'boolean' },
  raw: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

const TASK_FIELDS = {
  due: { type: 'string', short: 'd' },
  notes: { type: 'string', short: 'n' },
};

const YES = { yes: { type: 'boolean', short: 'y' } };

const COMMANDS = {
  auth: [c.cmdAuth, {
    credentials: { type: 'string' }, logout: { type: 'boolean' }, name: { type: 'string' },
    'no-browser': { type: 'boolean' }, port: { type: 'string' }, replace: { type: 'boolean' },
  }],
  accounts: [c.cmdAccounts, { 'set-default': { type: 'string' } }],
  lists: [c.cmdLists, {}],
  list: [c.cmdList, {
    done: { type: 'boolean' }, query: { type: 'string', short: 'q' },
    all: { type: 'boolean' }, ids: { type: 'boolean', short: 'i' },
  }],
  show: [c.cmdShow, {}],
  add: [c.cmdAdd, { ...TASK_FIELDS, parent: { type: 'string', short: 'p' } }],
  update: [c.cmdUpdate, { ...TASK_FIELDS, title: { type: 'string', short: 't' } }],
  done: [c.cmdDone, {}],
  undone: [c.cmdUndone, {}],
  delete: [c.cmdDelete, YES],
  clear: [c.cmdClear, YES],
};
const ALIASES = { ls: 'list', rm: 'delete', new: 'add', edit: 'update', login: 'auth', check: 'done', uncheck: 'undone' };

// `gtask -a work list` 처럼 명령 앞에 온 계정 옵션을 명령 뒤로 옮긴다.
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
  if (values.raw) values.json = true;
  setAccount(values.account ?? process.env.GTASK_ACCOUNT);
  await fn(positionals, values);
}

main(process.argv.slice(2)).catch((e) => {
  console.error(`gtask: ${e.message}`);
  process.exit(e.exitCode ?? 1);
});
