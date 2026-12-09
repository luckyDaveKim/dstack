#!/usr/bin/env node
import { parseArgs } from 'node:util';
import * as c from '../src/commands.js';
import { setAccount } from '../src/auth.js';
import { VERSION, checkForUpdate } from '../src/update.js';

const HELP = `gcal: Google Calendar를 터미널에서 읽고 쓰기

사용법:
  gcal auth [--credentials <client_secret.json>] [--name <이름>]
                                                   로그인. 계정 이름은 email의 @ 앞부분 (처음 로그인한 계정이 기본 계정)
  gcal auth --logout                               저장한 토큰 지우기
  gcal auth --no-browser --port <n> [--replace]    브라우저 없는 기계에서 로그인 (README "브라우저 없는 기계에서 로그인")
  gcal accounts [--set-default <이름>]               로그인한 계정 목록 (* 표시가 기본 계정), 기본 계정 바꾸기
  gcal calendars                                   캘린더 목록
  gcal list [today|tomorrow|week|<날짜>]           일정 보기 (기본: 오늘)
      [--days N] [--from <언제>] [--to <언제>] [-q <검색어>] [--all] [--ids]
  gcal show <id>                                   일정 하나 자세히
  gcal add <제목> --start <언제> [--end <언제> | --duration 1h]
      [--all-day] [--location ..] [--desc ..]
  gcal update <id> [--title ..] [--start ..] [--end ..] [--duration ..]
      [--all-day] [--location ..] [--desc ..]
  gcal delete <id> [--yes]

공통 옵션:
  -a, --account <이름>  쓸 계정 (기본: 기본 계정, 환경변수 GCAL_ACCOUNT). default 는 기본 계정
  --cal <id|이름>   대상 캘린더 (기본: primary, 환경변수 GCAL_CALENDAR). list에서는 여러 번 줄 수 있음
  --json            API 응답을 JSON 한 줄로 출력
  --raw             --json과 같은 내용을 들여쓰기 해서 출력

list는 id를 숨깁니다. 고치거나 지울 일정은 --ids (또는 -q 와 함께) 로 id를 확인하세요.

<언제> 예:
  "2026-12-24 14:00"  "12-24 14:00"  "내일 9:30"  "tomorrow 9:30"  "14:00"  "+3 10:00"
  날짜만 주면 종일 일정. 종일 일정의 --end는 마지막 날을 포함합니다.
<길이> 예: 30m  1h  1h30m  2d

여러 계정:
  gcal auth                       계정 추가 (로그인). 이름은 email의 @ 앞부분 (me@gmail.com 이면 me)
  gcal auth --name work           이름을 직접 정해 추가 (그 이름을 다른 계정이 이미 쓸 때)
  gcal accounts                   계정 목록 (* 표시가 기본 계정)
  gcal accounts --set-default me  기본 계정 바꾸기
  gcal -a me list                 me 계정으로 실행 (-a 는 명령 앞뒤 어디든)
  export GCAL_ACCOUNT=me          이 셸에서 -a 없이 쓸 계정
  동의 화면이 "테스트" 상태면 추가할 계정을 먼저 Google Cloud Console의
  Google 인증 플랫폼 > 대상 > 테스트 사용자에 등록하세요. 안 하면 access_denied 가 뜹니다.

업데이트: 하루 한 번 새 버전을 확인해 알려 줍니다.
  GCAL_AUTO_UPDATE=1 이면 알리는 대신 백그라운드에서 설치합니다 (메이저 버전이 바뀔 때는 알리기만 함).
`;

const COMMON = {
  account: { type: 'string', short: 'a' },
  cal: { type: 'string', multiple: true },
  json: { type: 'boolean' },
  raw: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

const EVENT_FIELDS = {
  start: { type: 'string', short: 's' },
  end: { type: 'string', short: 'e' },
  duration: { type: 'string', short: 'd' },
  'all-day': { type: 'boolean' },
  location: { type: 'string', short: 'l' },
  desc: { type: 'string' },
};

const COMMANDS = {
  auth: [c.cmdAuth, {
    credentials: { type: 'string' }, logout: { type: 'boolean' }, name: { type: 'string' },
    'no-browser': { type: 'boolean' }, port: { type: 'string' }, replace: { type: 'boolean' },
  }],
  accounts: [c.cmdAccounts, { 'set-default': { type: 'string' } }],
  calendars: [c.cmdCalendars, {}],
  list: [c.cmdList, {
    from: { type: 'string' }, to: { type: 'string' }, days: { type: 'string' },
    query: { type: 'string', short: 'q' }, all: { type: 'boolean' }, ids: { type: 'boolean', short: 'i' },
  }],
  show: [c.cmdShow, {}],
  add: [c.cmdAdd, EVENT_FIELDS],
  update: [c.cmdUpdate, { ...EVENT_FIELDS, title: { type: 'string', short: 't' } }],
  delete: [c.cmdDelete, { yes: { type: 'boolean', short: 'y' } }],
};
const ALIASES = { ls: 'list', cals: 'calendars', rm: 'delete', new: 'add', edit: 'update', login: 'auth' };

// `gcal -a work list` 처럼 명령 앞에 온 계정 옵션을 명령 뒤로 옮긴다.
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
  setAccount(values.account ?? process.env.GCAL_ACCOUNT);
  await fn(positionals, values);
}

main(process.argv.slice(2)).catch((e) => {
  console.error(`gcal: ${e.message}`);
  process.exit(e.exitCode ?? 1);
});
