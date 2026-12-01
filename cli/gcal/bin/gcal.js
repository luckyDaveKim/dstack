#!/usr/bin/env node
import { parseArgs } from 'node:util';
import * as c from '../src/commands.js';

const HELP = `gcal: Google Calendar를 터미널에서 읽고 쓰기

사용법:
  gcal auth [--credentials <client_secret.json>]   로그인 (처음 한 번)
  gcal auth --logout                               저장한 토큰 지우기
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
  --cal <id|이름>   대상 캘린더 (기본: primary, 환경변수 GCAL_CALENDAR). list에서는 여러 번 줄 수 있음
  --json            API 응답을 JSON 그대로 출력 (크다. 꼭 필요할 때만)

list는 id를 숨깁니다. 고치거나 지울 일정은 --ids (또는 -q 와 함께) 로 id를 확인하세요.

<언제> 예:
  "2026-12-24 14:00"  "12-24 14:00"  "내일 9:30"  "tomorrow 9:30"  "14:00"  "+3 10:00"
  날짜만 주면 종일 일정. 종일 일정의 --end는 마지막 날을 포함합니다.
<길이> 예: 30m  1h  1h30m  2d
`;

const COMMON = {
  cal: { type: 'string', multiple: true },
  json: { type: 'boolean' },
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
  auth: [c.cmdAuth, { credentials: { type: 'string' }, logout: { type: 'boolean' } }],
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

async function main(argv) {
  const [name, ...rest] = argv;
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
  await fn(positionals, values);
}

main(process.argv.slice(2)).catch((e) => {
  console.error(`gcal: ${e.message}`);
  process.exit(1);
});
