#!/usr/bin/env node
import { parseArgs } from 'node:util';
import * as c from '../src/commands.js';
import { setAccount } from '../src/auth.js';
import { VERSION, checkForUpdate } from '../src/update.js';

const HELP = `gmail: Gmail 메일을 터미널에서 읽기 (읽기 전용)

사용법:
  gmail auth [--credentials <client_secret.json>]  로그인 (처음 한 번)
  gmail auth --logout                              저장한 토큰 지우기
  gmail accounts                                   로그인한 계정 목록 (* 표시가 지금 쓰는 계정)
  gmail list [<검색어>] [-n <개수>] [--ids]         메일 목록, 최신순 (기본 ${c.DEFAULT_MAX}통)
      [-l <라벨>] [--since <시각>] [--body]
  gmail show <id>                                  메일 한 통 본문

공통 옵션:
  -a, --account <이름>  쓸 계정 (기본: default, 환경변수 GMAIL_ACCOUNT). 새 이름으로 auth하면 계정이 추가됨
  --json                JSON 한 줄로 출력 (필요한 필드만)
  --raw                 API 응답을 JSON 그대로 출력 (크다. 꼭 필요할 때만)

list 옵션:
  <검색어>, -q <검색어>  Gmail 검색창과 같은 검색어. 안 주면 스팸, 휴지통을 뺀 전부
  -n, --max <개수>      최대 몇 통 (기본 ${c.DEFAULT_MAX})
  -i, --ids             줄 끝에 #id 붙이기 (show 할 메일의 id 확인)
  -l, --label <라벨>    이 라벨의 메일만. 라벨 이름이나 id (예: INBOX, SENT, 프로젝트).
                        안 주거나 all 이면 라벨로 거르지 않음 (스팸, 휴지통을 뺀 전부)
  --since <시각>        이 시각 이후에 받은 메일만
                        예: 2026-12-01  2026-12-01T09:00  2026-12-01T00:00:00Z  1764547200000  30m  12h  7d
                        (시간대가 없으면 로컬 시각)
  --body                본문까지 함께. --json 이면 to, cc, text 칸이 더해짐

검색어 예: is:unread  in:inbox  from:boss@example.com  subject:회의  after:2026/12/01  has:attachment
  여러 개를 띄어 쓰면 모두 맞는 메일만 찾습니다. 공백이 든 검색어는 따옴표로 묶으세요.

다른 프로그램이 메일을 모을 때:
  gmail list --since <시각> --body --json -n 500
  메일마다 id(바뀌지 않음), date(받은 시각), from, to, subject, text(본문)를 줍니다.

여러 계정:
  gmail auth -a work        work 계정 추가 (로그인). 이름은 마음대로
  gmail -a work list        work 계정으로 실행 (-a 는 명령 앞뒤 어디든)
  export GMAIL_ACCOUNT=work 기본 계정 바꾸기
  동의 화면이 "테스트" 상태면 추가할 계정을 먼저 Google Cloud Console의
  Google 인증 플랫폼 > 대상 > 테스트 사용자에 등록하세요. 안 하면 access_denied 가 뜹니다.

업데이트: 하루 한 번 새 버전을 확인해 알려 줍니다.
  GMAIL_AUTO_UPDATE=1 이면 알리는 대신 백그라운드에서 설치합니다 (메이저 버전이 바뀔 때는 알리기만 함).
`;

const COMMON = {
  account: { type: 'string', short: 'a' },
  json: { type: 'boolean' },
  raw: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

const COMMANDS = {
  auth: [c.cmdAuth, { credentials: { type: 'string' }, logout: { type: 'boolean' } }],
  accounts: [c.cmdAccounts, {}],
  list: [c.cmdList, {
    query: { type: 'string', short: 'q' },
    max: { type: 'string', short: 'n' },
    ids: { type: 'boolean', short: 'i' },
    label: { type: 'string', short: 'l' },
    since: { type: 'string' },
    body: { type: 'boolean' },
  }],
  show: [c.cmdShow, {}],
};
const ALIASES = { ls: 'list', search: 'list', read: 'show', cat: 'show', login: 'auth' };

// `gmail -a work list` 처럼 명령 앞에 온 계정 옵션을 명령 뒤로 옮긴다.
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
  setAccount(values.account ?? process.env.GMAIL_ACCOUNT);
  await fn(positionals, values);
}

main(process.argv.slice(2)).catch((e) => {
  console.error(`gmail: ${e.message}`);
  process.exit(1);
});
