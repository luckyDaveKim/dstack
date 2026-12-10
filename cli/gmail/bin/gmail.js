#!/usr/bin/env node
import { parseArgs } from 'node:util';
import * as c from '../src/commands.js';
import { setAccount } from '../src/auth.js';
import { VERSION, checkForUpdate } from '../src/update.js';
import { safeText } from '../src/terminal.js';

const HELP = `gmail: Gmail 메일을 터미널에서 읽고 쓰기

사용법:
  gmail auth [--credentials <client_secret.json>] [--name <이름>]
                                                   로그인. 계정 이름은 email의 @ 앞부분 (처음 로그인한 계정이 기본 계정)
  gmail auth --logout                              저장한 토큰 지우기
  gmail auth --no-browser --port <n> [--replace]   브라우저 없는 기계에서 로그인 (README "브라우저 없는 기계에서 로그인")
  gmail accounts [--set-default <이름>]              로그인한 계정 목록 (* 표시가 기본 계정), 기본 계정 바꾸기
  gmail list [<검색어>] [-n <개수>] [--ids]         메일 목록, 최신순 (기본 ${c.DEFAULT_MAX}통)
      [-l <라벨>] [--since <시각>] [--body]
  gmail show <id>                                  메일 한 통 본문
  gmail labels                                     라벨 목록 (시스템 라벨과 내가 만든 라벨)

쓰기 (본문은 표준 입력으로만 받습니다):
  gmail send --to <주소> [--cc <주소>] --subject <제목> --yes < 본문
                                                   메일 보내기. --yes 가 없으면 미리 보기만
  gmail draft create --to <주소> [--cc <주소>] --subject <제목> < 본문
                                                   임시 보관함에 넣기
  gmail draft send <id> --yes                      임시 보관함 메일 보내기. --yes 가 없으면 미리 보기만
  gmail label add|remove <id> <라벨>               라벨 붙이기, 떼기 (라벨 이름이나 id)
  gmail read <id>  /  gmail unread <id>            읽음, 안 읽음으로 표시
  gmail archive <id>                               보관 (받은편지함에서 빼기)
  gmail trash <id>                                 휴지통으로 옮기기

공통 옵션:
  -a, --account <이름>  쓸 계정 (기본: 기본 계정, 환경변수 GMAIL_ACCOUNT). default 는 기본 계정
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

labels 출력: 글자는 "시스템: ..." 과 "내 라벨: ..." 두 줄 (이름만, list -l 에 그대로 씀).
  --json 이면 라벨마다 id, name, type(system 또는 user). 읽기 권한(gmail.readonly)만으로 됩니다.

쓰기 옵션:
  --to <주소>, --cc <주소>  받는 사람, 참조. 여러 번 주거나 쉼표로 나눔. 예: --to '홍길동 <hong@example.com>'
  -s, --subject <제목>      제목
  -y, --yes                 정말 보내기 (send, draft send)
  --dry-run                 바꾸거나 보내지 않고 할 일만 보여 주기 (쓰기 명령 모두)
  예: echo "내일 회의는 10시입니다." | gmail send --to hong@example.com --subject 회의 --yes

검색어 예: is:unread  in:inbox  from:boss@example.com  subject:회의  after:2026/12/01  has:attachment
  여러 개를 띄어 쓰면 모두 맞는 메일만 찾습니다. 공백이 든 검색어는 따옴표로 묶으세요.

다른 프로그램이 메일을 모을 때:
  gmail list --since <시각> --body --json -n 500
  메일마다 id(바뀌지 않음), date(받은 시각), from, to, subject, text(본문)를 줍니다.

여러 계정:
  gmail auth                       계정 추가 (로그인). 이름은 email의 @ 앞부분 (me@gmail.com 이면 me)
  gmail auth --name work           이름을 직접 정해 추가 (그 이름을 다른 계정이 이미 쓸 때)
  gmail accounts                   계정 목록 (* 표시가 기본 계정)
  gmail accounts --set-default me  기본 계정 바꾸기
  gmail -a me list                 me 계정으로 실행 (-a 는 명령 앞뒤 어디든)
  export GMAIL_ACCOUNT=me          이 셸에서 -a 없이 쓸 계정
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

const WRITE = { 'dry-run': { type: 'boolean' } };
const COMPOSE = {
  to: { type: 'string', multiple: true },
  cc: { type: 'string', multiple: true },
  subject: { type: 'string', short: 's' },
  yes: { type: 'boolean', short: 'y' },
};

const COMMANDS = {
  auth: [c.cmdAuth, {
    credentials: { type: 'string' }, logout: { type: 'boolean' }, name: { type: 'string' },
    'no-browser': { type: 'boolean' }, port: { type: 'string' }, replace: { type: 'boolean' },
  }],
  accounts: [c.cmdAccounts, { 'set-default': { type: 'string' } }],
  list: [c.cmdList, {
    query: { type: 'string', short: 'q' },
    max: { type: 'string', short: 'n' },
    ids: { type: 'boolean', short: 'i' },
    label: { type: 'string', short: 'l' },
    since: { type: 'string' },
    body: { type: 'boolean' },
  }],
  show: [c.cmdShow, {}],
  labels: [c.cmdLabels, {}],
  send: [c.cmdSend, { ...COMPOSE, ...WRITE }],
  draft: [c.cmdDraft, { ...COMPOSE, ...WRITE }],
  label: [c.cmdLabel, WRITE],
  read: [c.cmdRead, WRITE],
  unread: [c.cmdUnread, WRITE],
  archive: [c.cmdArchive, WRITE],
  trash: [c.cmdTrash, WRITE],
};
// 0.3.0 까지 read 는 show 의 별칭이었다. 0.4.0 부터 read 는 읽음 표시다.
const ALIASES = { ls: 'list', search: 'list', cat: 'show', login: 'auth' };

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
  // 오류에도 첨부 이름, 서버 응답처럼 바깥에서 온 글자가 섞일 수 있다.
  console.error(`gmail: ${safeText(e.message)}`);
  process.exit(e.exitCode ?? 1);
});
