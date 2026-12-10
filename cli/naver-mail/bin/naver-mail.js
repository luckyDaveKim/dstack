#!/usr/bin/env node
import { parseArgs } from 'node:util';
import * as c from '../src/commands.js';
import { setAccount } from '../src/auth.js';
import { VERSION, checkForUpdate } from '../src/update.js';
import { safeText } from '../src/terminal.js';

const HELP = `naver-mail: 네이버 메일을 터미널에서 읽기 (IMAP, 읽기 전용)

사용법:
  naver-mail auth [--user <아이디>] [--name <이름>]
                                          아이디와 비밀번호 저장. 계정 이름은 아이디 (처음 저장한 계정이 기본 계정)
  naver-mail auth --logout                저장한 정보 지우기
  naver-mail accounts [--set-default <이름>]
                                          저장한 계정 목록 (* 표시가 기본 계정), 기본 계정 바꾸기
  naver-mail mailboxes                    메일함 목록
  naver-mail list [-q <검색어>] [-n <개수>] [--ids] [--since <시각>] [--body]
                                          최근 메일 (기본: 받은메일함 20통, 새 메일부터)
  naver-mail show <uid|id>                메일 한 통 본문
  naver-mail attachment <uid|id> [--name <파일명> [-o <폴더>]]
                                          첨부 목록 (이름, 크기, MIME 타입). --name 이면 그 첨부를 저장

공통 옵션:
  -a, --account <이름>   쓸 계정 (기본: 기본 계정, 환경변수 NAVER_MAIL_ACCOUNT). default 는 기본 계정
  -m, --mailbox <이름>   메일함 (기본: INBOX, 환경변수 NAVER_MAIL_MAILBOX). 이름은 mailboxes 로 확인
                         all 이면 스팸, 휴지통을 뺀 모든 메일함 (gmail 의 -l all 과 같음)
  --json                 JSON 한 줄로 출력 (필요한 필드만)
  --raw                  해석한 내용을 JSON 그대로 출력 (크다. 꼭 필요할 때만)

list:
  -q, --query <검색어>   제목이나 보낸 사람에 들어 있는 메일
  -n, --limit <개수>     최대 몇 통 (기본: 20)
  -i, --ids              줄 끝에 #uid 를 붙임. show 에 넘길 uid 를 확인할 때
  --since <시각>         이 시각 이후에 받은 메일만
                         예: 2026-12-01  2026-12-01T09:00  2026-12-01T00:00:00Z  1764547200000  30m  12h  7d
                         (시간대가 없으면 로컬 시각)
  --body                 본문까지 함께. --json 이면 to, cc, text, attachments 칸이 더해짐

attachment:
  --name <파일명>        이 첨부 하나를 저장하고 저장한 절대 경로를 찍음. 파일명은 목록에 나온 그대로
  -o, --out <폴더>       저장할 폴더 (기본: 현재 폴더. 없으면 만듦)
                         파일 이름의 경로(../, /)와 앞의 점은 버리고 이 폴더 안에만 씁니다.
                         같은 이름의 파일이 있으면 덮어쓰지 않고 멈춥니다. 저장만 하고 열지 않습니다.
                         --json 이면 목록은 [{name, size, type}], 저장은 {name, size, type, path}

uid는 메일함마다 따로 매겨집니다. 다른 메일함의 메일은 show, attachment 에도 같은 -m 을 주세요.
-m all 이면 list 는 줄마다 [메일함]을 붙이고, show, attachment 는 uid 대신 id 를 받습니다.
--json 의 id(<UIDVALIDITY>-<UID>)는 서버가 uid를 다시 매겨도 헷갈리지 않습니다. show, attachment 는 uid와 id를 둘 다 받습니다.

다른 프로그램이 메일을 모을 때:
  naver-mail list --since <시각> --body --json -n 500
  메일마다 id(바뀌지 않음), box(메일함), date, from, to, subject, text(본문)를 줍니다.

여러 계정:
  naver-mail auth                       계정 추가. 이름은 네이버 아이디 (me 나 me@naver.com 이면 me)
  naver-mail auth --name work           이름을 직접 정해 추가 (그 이름을 다른 계정이 이미 쓸 때)
  naver-mail accounts --set-default me  기본 계정 바꾸기
  naver-mail -a me list                 me 계정으로 실행 (-a 는 명령 앞뒤 어디든)
  export NAVER_MAIL_ACCOUNT=me          이 셸에서 -a 없이 쓸 계정

로그인 정보:
  환경변수 NAVER_MAIL_USER, NAVER_MAIL_PASSWORD 가 있으면 -a 없이 쓸 때 그것을 씁니다. 계정 이름은 그 아이디입니다.
  2단계 인증을 쓰면 비밀번호 자리에 애플리케이션 비밀번호를 넣습니다.
  네이버 메일 > 환경설정 > POP3/IMAP 설정에서 IMAP/SMTP 사용을 "사용함"으로 켜야 합니다.

읽기만 합니다: 메일을 보내거나 지우지 않고, 읽음 표시도 바꾸지 않습니다.

업데이트: 하루 한 번 새 버전을 확인해 알려 줍니다.
  NAVER_MAIL_AUTO_UPDATE=1 이면 알리는 대신 백그라운드에서 설치합니다 (메이저 버전이 바뀔 때는 알리기만 함).
`;

const COMMON = {
  account: { type: 'string', short: 'a' },
  mailbox: { type: 'string', short: 'm' },
  json: { type: 'boolean' },
  raw: { type: 'boolean' },
  help: { type: 'boolean', short: 'h' },
};

const COMMANDS = {
  auth: [c.cmdAuth, { user: { type: 'string', short: 'u' }, logout: { type: 'boolean' }, name: { type: 'string' } }],
  accounts: [c.cmdAccounts, { 'set-default': { type: 'string' } }],
  mailboxes: [c.cmdMailboxes, {}],
  list: [c.cmdList, {
    query: { type: 'string', short: 'q' },
    limit: { type: 'string', short: 'n' },
    ids: { type: 'boolean', short: 'i' },
    since: { type: 'string' },
    body: { type: 'boolean' },
  }],
  show: [c.cmdShow, {}],
  attachment: [c.cmdAttachment, { name: { type: 'string' }, out: { type: 'string', short: 'o' } }],
};
const ALIASES = { ls: 'list', login: 'auth', read: 'show', folders: 'mailboxes' };

// `naver-mail -a work list` 처럼 명령 앞에 온 계정 옵션을 명령 뒤로 옮긴다.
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
  setAccount(values.account ?? process.env.NAVER_MAIL_ACCOUNT);
  await fn(positionals, values);
}

main(process.argv.slice(2)).catch((e) => {
  // 오류에도 첨부 이름, 서버 응답처럼 바깥에서 온 글자가 섞일 수 있다.
  console.error(`naver-mail: ${safeText(e.message)}`);
  process.exit(1);
});
