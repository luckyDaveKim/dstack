#!/usr/bin/env node
import { parseArgs } from 'node:util';
import * as c from '../src/commands.js';
import { setAccount } from '../src/auth.js';
import { DEFAULT_MAX } from '../src/drive.js';
import { VERSION, checkForUpdate } from '../src/update.js';

const HELP = `gdoc: Google Docs 문서를 터미널에서 읽고 쓰기

사용법:
  gdoc auth [--credentials <client_secret.json>] [--name <이름>]
                                                  로그인. 계정 이름은 email의 @ 앞부분 (처음 로그인한 계정이 기본 계정)
  gdoc auth --logout                              저장한 토큰 지우기
  gdoc auth --no-browser --port <n> [--replace]   브라우저 없는 기계에서 로그인 (README "브라우저 없는 기계에서 로그인")
  gdoc accounts [--set-default <이름>]              로그인한 계정 목록 (* 표시가 기본 계정), 기본 계정 바꾸기
  gdoc list [<검색어>] [-n <개수>]                 문서 목록, 바뀐 때 최신순 (기본 ${DEFAULT_MAX}개)
  gdoc show <id>                                  제목, 바뀐 때, 고친 사람, 주인
  gdoc read <id> [--markdown | --text | --json]   본문 (기본: Markdown. 탭이 여럿이면 모든 탭)
  gdoc create <제목> [--text] < body.md           새 문서 만들기 (본문은 표준 입력, 없으면 빈 문서)
  gdoc append <id> [--text] < body.md             첫 탭 끝에 붙이기

<id> 는 문서 id 나 주소 (https://docs.google.com/document/d/<id>/edit).

공통 옵션:
  -a, --account <이름>  쓸 계정 (기본: 기본 계정, 환경변수 GDOC_ACCOUNT). default 는 기본 계정
  --json                API 응답을 JSON 한 줄로 출력
  --raw                 --json과 같은 내용을 들여쓰기 해서 출력

list 옵션:
  <검색어>, -q <검색어>  이름에 이 글자가 든 문서만
  -n, --max <개수>      최대 몇 개 (기본 ${DEFAULT_MAX})

쓰기 명령(create, append) 옵션:
  본문은 표준 입력으로 받습니다. 기본은 Markdown (# 제목, - 목록, **굵게**, *기울임*, [링크](주소), \`코드\`).
  --text                Markdown 으로 읽지 않고 한 줄을 한 문단으로 넣음
  --dry-run             무엇이 바뀔지 보여 주기만 하고 바꾸지 않음

여러 계정:
  gdoc auth                       계정 추가 (로그인). 이름은 email의 @ 앞부분 (me@gmail.com 이면 me)
  gdoc auth --name work           이름을 직접 정해 추가 (그 이름을 다른 계정이 이미 쓸 때)
  gdoc accounts                   계정 목록 (* 표시가 기본 계정)
  gdoc accounts --set-default me  기본 계정 바꾸기
  gdoc -a me list                 me 계정으로 실행 (-a 는 명령 앞뒤 어디든)
  export GDOC_ACCOUNT=me          이 셸에서 -a 없이 쓸 계정
  동의 화면이 "테스트" 상태면 추가할 계정을 먼저 Google Cloud Console의
  Google 인증 플랫폼 > 대상 > 테스트 사용자에 등록하세요. 안 하면 access_denied 가 뜹니다.

업데이트: 하루 한 번 새 버전을 확인해 알려 줍니다.
  GDOC_AUTO_UPDATE=1 이면 알리는 대신 백그라운드에서 설치합니다 (메이저 버전이 바뀔 때는 알리기만 함).
`;

const COMMON = {
  account: { type: 'string', short: 'a' },
  json: { type: 'boolean' },
  raw: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

const WRITE = { text: { type: 'boolean' }, 'dry-run': { type: 'boolean' } };

const COMMANDS = {
  auth: [c.cmdAuth, {
    credentials: { type: 'string' }, logout: { type: 'boolean' }, name: { type: 'string' },
    'no-browser': { type: 'boolean' }, port: { type: 'string' }, replace: { type: 'boolean' },
  }],
  accounts: [c.cmdAccounts, { 'set-default': { type: 'string' } }],
  list: [c.cmdList, { query: { type: 'string', short: 'q' }, max: { type: 'string', short: 'n' } }],
  show: [c.cmdShow, {}],
  read: [c.cmdRead, { markdown: { type: 'boolean' }, text: { type: 'boolean' } }],
  create: [c.cmdCreate, WRITE],
  append: [c.cmdAppend, WRITE],
};
const ALIASES = { ls: 'list', search: 'list', info: 'show', cat: 'read', new: 'create', login: 'auth' };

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
  setAccount(values.account ?? process.env.GDOC_ACCOUNT);
  await fn(positionals, values);
}

main(process.argv.slice(2)).catch((e) => {
  console.error(`gdoc: ${e.message}`);
  process.exit(e.exitCode ?? 1);
});
