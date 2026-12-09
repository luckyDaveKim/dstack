#!/usr/bin/env node
import { parseArgs } from 'node:util';
import * as c from '../src/commands.js';
import { setAccount } from '../src/auth.js';
import { DEFAULT_MAX } from '../src/drive.js';
import { VERSION, checkForUpdate } from '../src/update.js';

const HELP = `gdrive: Google Drive 파일을 터미널에서 찾고, 받고, 올리기

사용법:
  gdrive auth [--credentials <client_secret.json>] [--name <이름>]
                                                    로그인. 계정 이름은 email의 @ 앞부분 (처음 로그인한 계정이 기본 계정)
  gdrive auth --logout                              저장한 토큰 지우기
  gdrive auth --no-browser --port <n> [--replace]   브라우저 없는 기계에서 로그인 (README "브라우저 없는 기계에서 로그인")
  gdrive accounts [--set-default <이름>]              로그인한 계정 목록 (* 표시가 기본 계정), 기본 계정 바꾸기
  gdrive list [<검색어>] [-n <개수>] [--folder <id>] 파일 목록, 바뀐 때 최신순 (기본 ${DEFAULT_MAX}개)
      [--type <종류>] [--since <시각>]
  gdrive show <id>                                  파일 정보
  gdrive download <id> [-o <경로>] [--text]         내려받기. Google 문서 종류는 PDF로 (--text 면 글자로)
  gdrive upload <경로> [--folder <id>] [--name <이름>]  파일 올리기
  gdrive mkdir <이름> [--folder <id>]               폴더 만들기

<id> 는 파일 id 나 주소 (https://drive.google.com/file/d/<id>/view, …/folders/<id>).

공통 옵션:
  -a, --account <이름>  쓸 계정 (기본: 기본 계정, 환경변수 GDRIVE_ACCOUNT). default 는 기본 계정
  --json                API 응답을 JSON 한 줄로 출력
  --raw                 --json과 같은 내용을 들여쓰기 해서 출력

list 옵션:
  <검색어>, -q <검색어>  이름에 이 글자가 든 파일만
  -n, --max <개수>      최대 몇 개 (기본 ${DEFAULT_MAX})
  --folder <id>         이 폴더 바로 안의 파일만
  -t, --type <종류>     folder doc sheet slide form drawing shortcut pdf image video audio text, 또는 mimeType
  --since <시각>        이 시각 뒤에 바뀐 파일만
                        예: 2026-12-01  2026-12-01T09:00  2026-12-01T00:00:00Z  1764547200000  30m  12h  7d
                        (시간대가 없으면 로컬 시각)

download 옵션:
  -o, --output <경로>   저장할 파일이나 폴더 (기본: 지금 폴더에 파일 이름으로). - 면 표준 출력
                        있는 파일은 덮어쓰지 않습니다
  --text                Google 문서와 슬라이드는 .txt, 시트는 첫 탭 .csv 로

쓰기 명령(upload, mkdir) 옵션:
  --folder <id>         넣을 폴더 (기본: 내 드라이브 맨 위)
  --name <이름>         upload: Drive 에 둘 이름 (기본: 파일 이름)
  --dry-run             무엇이 바뀔지 보여 주기만 하고 바꾸지 않음

다른 프로그램이 바뀐 파일을 모을 때:
  gdrive list --since <시각> --json -n 1000
  파일마다 id(바뀌지 않음), name, mimeType, modifiedTime, webViewLink 를 줍니다.

여러 계정:
  gdrive auth                       계정 추가 (로그인). 이름은 email의 @ 앞부분 (me@gmail.com 이면 me)
  gdrive auth --name work           이름을 직접 정해 추가 (그 이름을 다른 계정이 이미 쓸 때)
  gdrive accounts                   계정 목록 (* 표시가 기본 계정)
  gdrive accounts --set-default me  기본 계정 바꾸기
  gdrive -a me list                 me 계정으로 실행 (-a 는 명령 앞뒤 어디든)
  export GDRIVE_ACCOUNT=me          이 셸에서 -a 없이 쓸 계정
  동의 화면이 "테스트" 상태면 추가할 계정을 먼저 Google Cloud Console의
  Google 인증 플랫폼 > 대상 > 테스트 사용자에 등록하세요. 안 하면 access_denied 가 뜹니다.

업데이트: 하루 한 번 새 버전을 확인해 알려 줍니다.
  GDRIVE_AUTO_UPDATE=1 이면 알리는 대신 백그라운드에서 설치합니다 (메이저 버전이 바뀔 때는 알리기만 함).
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
  list: [c.cmdList, {
    query: { type: 'string', short: 'q' },
    max: { type: 'string', short: 'n' },
    folder: { type: 'string' },
    type: { type: 'string', short: 't' },
    since: { type: 'string' },
  }],
  show: [c.cmdShow, {}],
  download: [c.cmdDownload, { output: { type: 'string', short: 'o' }, text: { type: 'boolean' } }],
  upload: [c.cmdUpload, { folder: { type: 'string' }, name: { type: 'string' }, 'dry-run': { type: 'boolean' } }],
  mkdir: [c.cmdMkdir, { folder: { type: 'string' }, 'dry-run': { type: 'boolean' } }],
};
const ALIASES = { ls: 'list', search: 'list', info: 'show', get: 'download', dl: 'download', put: 'upload', login: 'auth' };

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
  setAccount(values.account ?? process.env.GDRIVE_ACCOUNT);
  await fn(positionals, values);
}

main(process.argv.slice(2)).catch((e) => {
  console.error(`gdrive: ${e.message}`);
  process.exit(e.exitCode ?? 1);
});
