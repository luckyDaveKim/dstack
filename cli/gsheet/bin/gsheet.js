#!/usr/bin/env node
import { parseArgs } from 'node:util';
import * as c from '../src/commands.js';
import { setAccount } from '../src/auth.js';
import { DEFAULT_MAX } from '../src/drive.js';
import { VERSION, checkForUpdate } from '../src/update.js';

const HELP = `gsheet: Google Sheets 스프레드시트를 터미널에서 읽고 쓰기

사용법:
  gsheet auth [--credentials <client_secret.json>] [--name <이름>]
                                                    로그인. 계정 이름은 email의 @ 앞부분 (처음 로그인한 계정이 기본 계정)
  gsheet auth --logout                              저장한 토큰 지우기
  gsheet auth --no-browser --port <n> [--replace]   브라우저 없는 기계에서 로그인 (README "브라우저 없는 기계에서 로그인")
  gsheet accounts [--set-default <이름>]              로그인한 계정 목록 (* 표시가 기본 계정), 기본 계정 바꾸기
  gsheet list [<검색어>] [-n <개수>]                 스프레드시트 목록, 바뀐 때 최신순 (기본 ${DEFAULT_MAX}개)
  gsheet show <id>                                  시트 탭 목록과 크기
  gsheet read <id> [--sheet <탭>] [--range A1:D20]  셀 값 읽기 (기본: 첫 탭 전체)
      [--csv | --json]
  gsheet append <id> [--sheet <탭>] < rows.csv      표 끝에 행 더하기 (기본: 첫 탭)
  gsheet write <id> --range A1:C3 [--sheet <탭>] < values.csv
                                                    범위에 값 쓰기 (있던 값을 덮어씀)

<id> 는 스프레드시트 id 나 주소 (https://docs.google.com/spreadsheets/d/<id>/edit).

쓰기 명령(append, write) 옵션:
  값은 표준 입력으로 받습니다. [ 나 { 로 시작하면 JSON 행 배열 ([["a",1],["b",2]]), 아니면 CSV.
  --dry-run             무엇이 바뀔지 보여 주기만 하고 바꾸지 않음 (write 는 지금 값도 보여 줌)
  --literal             값을 글자 그대로 넣음. 안 주면 손으로 친 것처럼 숫자, 날짜, =수식을 알아봄

공통 옵션:
  -a, --account <이름>  쓸 계정 (기본: 기본 계정, 환경변수 GSHEET_ACCOUNT). default 는 기본 계정
  --json                API 응답을 JSON 한 줄로 출력
  --raw                 --json과 같은 내용을 들여쓰기 해서 출력

list 옵션:
  <검색어>, -q <검색어>  이름에 이 글자가 든 스프레드시트만
  -n, --max <개수>      최대 몇 개 (기본 ${DEFAULT_MAX})

read 옵션:
  -s, --sheet <탭>      읽을 탭 이름
  -r, --range <범위>    A1 범위 (예: A1:D20, B:B, 2:2). 탭 이름까지 넣어도 됨 ('요약'!A1:C5)
  --csv                 CSV 로 출력. 안 주면 칸을 탭으로 나눠 찍음
  --json                values API 응답 (range, majorDimension, values)

여러 계정:
  gsheet auth                       계정 추가 (로그인). 이름은 email의 @ 앞부분 (me@gmail.com 이면 me)
  gsheet auth --name work           이름을 직접 정해 추가 (그 이름을 다른 계정이 이미 쓸 때)
  gsheet accounts                   계정 목록 (* 표시가 기본 계정)
  gsheet accounts --set-default me  기본 계정 바꾸기
  gsheet -a me list                 me 계정으로 실행 (-a 는 명령 앞뒤 어디든)
  export GSHEET_ACCOUNT=me          이 셸에서 -a 없이 쓸 계정
  동의 화면이 "테스트" 상태면 추가할 계정을 먼저 Google Cloud Console의
  Google 인증 플랫폼 > 대상 > 테스트 사용자에 등록하세요. 안 하면 access_denied 가 뜹니다.

업데이트: 하루 한 번 새 버전을 확인해 알려 줍니다.
  GSHEET_AUTO_UPDATE=1 이면 알리는 대신 백그라운드에서 설치합니다 (메이저 버전이 바뀔 때는 알리기만 함).
`;

const COMMON = {
  account: { type: 'string', short: 'a' },
  json: { type: 'boolean' },
  raw: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

const COMMANDS = {
  auth: [c.cmdAuth, {
    credentials: { type: 'string' }, logout: { type: 'boolean' }, name: { type: 'string' },
    'no-browser': { type: 'boolean' }, port: { type: 'string' }, replace: { type: 'boolean' },
  }],
  accounts: [c.cmdAccounts, { 'set-default': { type: 'string' } }],
  list: [c.cmdList, { query: { type: 'string', short: 'q' }, max: { type: 'string', short: 'n' } }],
  show: [c.cmdShow, {}],
  read: [c.cmdRead, {
    sheet: { type: 'string', short: 's' },
    range: { type: 'string', short: 'r' },
    csv: { type: 'boolean' },
  }],
  append: [c.cmdAppend, {
    sheet: { type: 'string', short: 's' },
    'dry-run': { type: 'boolean' },
    literal: { type: 'boolean' },
  }],
  write: [c.cmdWrite, {
    sheet: { type: 'string', short: 's' },
    range: { type: 'string', short: 'r' },
    'dry-run': { type: 'boolean' },
    literal: { type: 'boolean' },
  }],
};
const ALIASES = { ls: 'list', search: 'list', info: 'show', cat: 'read', get: 'read', login: 'auth' };

// -a 를 명령 이름 앞에 줘도 되게 뒤로 옮긴다.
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
  values.dryRun = values['dry-run'];
  setAccount(values.account ?? process.env.GSHEET_ACCOUNT);
  await fn(positionals, values);
}

main(process.argv.slice(2)).catch((e) => {
  console.error(`gsheet: ${e.message}`);
  process.exit(e.exitCode ?? 1);
});
