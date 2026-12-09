import { createInterface } from 'node:readline/promises';
import * as api from './api.js';
import { listAccounts, login, logout, scopeNames, setDefaultAccount } from './auth.js';
import { addDays, hm, parseDuration, parseRange, parseWhen, parseYmd, rfc3339, ymd } from './time.js';

const TZ = Intl.DateTimeFormat().resolvedOptions().timeZone;
const DEFAULT_CAL = process.env.GCAL_CALENDAR || 'primary';

const out = (s = '') => process.stdout.write(s + '\n');
// --json 은 API 응답을 한 줄로, --raw 는 같은 내용을 들여쓰기 해서 찍는다.
const json = (v, opts) => out(JSON.stringify(v, null, opts.raw ? 2 : undefined));

// --cal 값은 캘린더 id 또는 이름. 이름이면 캘린더 목록에서 찾는다.
async function resolveCalendars(names) {
  const wanted = names?.length ? names : [DEFAULT_CAL];
  if (wanted.every((n) => n === 'primary' || n.includes('@'))) return wanted.map((id) => ({ id, summary: id }));
  const cals = await api.listCalendars();
  return wanted.map((n) => {
    if (n === 'primary') return cals.find((c) => c.primary) ?? { id: 'primary', summary: 'primary' };
    const hit =
      cals.find((c) => c.id === n) ??
      cals.find((c) => c.summary?.toLowerCase() === n.toLowerCase()) ??
      cals.filter((c) => c.summary?.toLowerCase().includes(n.toLowerCase())).at(0);
    if (!hit) throw new Error(`캘린더를 찾지 못했습니다: "${n}" (gcal calendars 로 목록을 보세요)`);
    return hit;
  });
}

async function oneCalendar(cal) {
  if (cal?.length > 1) throw new Error('이 명령은 --cal 을 하나만 받습니다.');
  return (await resolveCalendars(cal))[0].id;
}

// ---------- 시간 계산 ----------

function eventStart(ev) {
  return ev.start.dateTime ? new Date(ev.start.dateTime) : parseYmd(ev.start.date);
}
function eventEnd(ev) {
  return ev.end.dateTime ? new Date(ev.end.dateTime) : parseYmd(ev.end.date);
}

/**
 * start/end/duration 입력으로 API의 { start, end } 를 만든다.
 *   start: { date, allDay }  (parseWhen 결과)
 *   end:   사용자가 준 --end 문자열 (all-day면 마지막 날 포함)
 *   keepMs: end도 duration도 없을 때 쓸 길이 (update에서 원래 길이 유지용)
 */
export function buildTimes({ start, end, duration, keepMs }) {
  if (end && duration) throw new Error('--end 와 --duration 은 함께 쓸 수 없습니다.');
  if (start.allDay) {
    let last; // 포함하는 마지막 날
    if (end) last = parseWhen(end).date;
    else if (duration) last = addDays(start.date, Math.max(1, Math.round(parseDuration(duration) / 86_400_000)) - 1);
    else if (keepMs) last = addDays(start.date, Math.max(1, Math.round(keepMs / 86_400_000)) - 1);
    else last = start.date;
    if (last < start.date) throw new Error('끝 날짜가 시작 날짜보다 앞섭니다.');
    return { start: { date: ymd(start.date) }, end: { date: ymd(addDays(last, 1)) } };
  }
  let e;
  if (end) {
    // "15:00" 처럼 시각만 주면 시작한 날 기준으로 읽는다.
    const p = /^\s*\d{1,2}:\d{2}\s*$/.test(end) ? parseWhen(end, start.date) : parseWhen(end);
    e = p.allDay ? addDays(p.date, 1) : p.date;
  } else {
    e = new Date(start.date.getTime() + (duration ? parseDuration(duration) : keepMs ?? 3_600_000));
  }
  if (e <= start.date) throw new Error('끝 시각이 시작 시각보다 앞섭니다.');
  return {
    start: { dateTime: rfc3339(start.date), timeZone: TZ },
    end: { dateTime: rfc3339(e), timeZone: TZ },
  };
}

// ---------- 출력 ----------

const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];

function whenText(ev) {
  const s = eventStart(ev);
  const e = eventEnd(ev);
  if (ev.start.date) {
    const last = addDays(e, -1);
    return last > s ? `종일 ~${ymd(last).slice(5)}` : '종일';
  }
  const sameDay = ymd(s) === ymd(e);
  return `${hm(s)}-${sameDay ? hm(e) : `${ymd(e).slice(5)} ${hm(e)}`}`;
}

// 한 줄 요약: "14:00-15:00 팀 회의 @3층 [업무] #id". 토큰을 아끼려고 군더더기를 뺐다.
export function eventLine(ev, { showCal, showId }) {
  let s = `${whenText(ev)} ${ev.summary || '(제목 없음)'}`;
  if (ev.location) s += ` @${ev.location}`;
  if (showCal) s += ` [${ev._cal}]`;
  if (showId) s += ` #${ev.id}`;
  return s;
}

function printEvents(events, opts) {
  if (!events.length) {
    out('일정 없음');
    return;
  }
  let day = null;
  for (const ev of events) {
    const s = eventStart(ev);
    const d = ymd(s);
    if (d !== day) {
      out(`${d} ${WEEKDAY[s.getDay()]}`);
      day = d;
    }
    out(eventLine(ev, opts));
  }
}

// add, update 결과: 날짜를 붙인 한 줄
function printDone(verb, ev) {
  out(`${verb}: ${ymd(eventStart(ev))} ${eventLine(ev, { showId: true })}`);
}

function printEvent(ev) {
  out(`${ymd(eventStart(ev))} ${eventLine(ev, { showId: true })}`);
  if (ev.description) out(ev.description);
}

// ---------- 명령 ----------

// --port 값. 주지 않으면 0 (OS가 빈 포트를 고른다).
function parsePort(s) {
  if (s === undefined) return 0;
  const port = Number(s);
  if (!/^\d+$/.test(s) || port < 1 || port > 65535) throw new Error(`--port 는 1에서 65535 사이의 숫자여야 합니다: ${s}`);
  return port;
}

export async function cmdAuth(_pos, opts) {
  if (opts.logout) {
    out(`${await logout()} 계정에서 로그아웃했습니다.`);
    return;
  }
  const noBrowser = Boolean(opts['no-browser']);
  const me = await login({
    credentials: opts.credentials, name: opts.name, port: parsePort(opts.port), noBrowser, replace: opts.replace,
  });
  // --no-browser 의 stdout 은 부르는 프로그램이 읽으므로 사람이 읽을 안내는 stderr 로 보낸다.
  if (noBrowser) out(`SAVED ${me.name} ${me.email ?? '-'}`);
  (noBrowser ? console.error : out)(`${me.name} 계정으로 로그인했습니다${me.email ? ` (${me.email})` : ''}. ` +
    (me.isDefault ? '기본 계정입니다.' : `기본 계정으로 쓰려면 \`gcal accounts --set-default ${me.name}\` 를 실행하세요.`));
}

export async function cmdAccounts(_pos, opts) {
  const def = opts['set-default'];
  if (def) {
    await setDefaultAccount(def);
    return out(`기본 계정을 ${def} 로 바꿨습니다.`);
  }
  const accounts = await listAccounts();
  if (opts.json) return json(accounts, opts);
  if (!accounts.length) return out('로그인한 계정 없음. `gcal auth` 로 로그인하세요.');
  for (const a of accounts) {
    const mark = a.default ? '*' : '';
    const lack = a.missing?.length ? ` 권한 부족: ${scopeNames(a.missing)}` : '';
    out(`${mark}${a.name}${a.email ? ` ${a.email}` : ''}${lack}`);
  }
}

export async function cmdCalendars(_pos, opts) {
  const cals = await api.listCalendars();
  if (opts.json) return json(cals, opts);
  for (const c of cals) {
    const mark = c.primary ? '*' : '';
    out(`${mark}${c.summary} (${c.accessRole}) ${c.id}`);
  }
}

export async function cmdList(pos, opts) {
  const range = parseRange({ what: pos.join(' ') || undefined, from: opts.from, to: opts.to, days: opts.days });
  let cals;
  if (opts.all) cals = (await api.listCalendars()).filter((c) => c.selected !== false);
  else cals = await resolveCalendars(opts.cal);

  const lists = await Promise.all(
    cals.map(async (c) =>
      (await api.listEvents(c.id, { timeMin: rfc3339(range.from), timeMax: rfc3339(range.to), q: opts.query }))
        .filter((ev) => ev.status !== 'cancelled')
        .map((ev) => ({ ...ev, _cal: c.summary, _calId: c.id })),
    ),
  );
  const events = lists.flat().sort((a, b) => eventStart(a) - eventStart(b));
  if (opts.json) return json(events, opts);
  printEvents(events, { showCal: cals.length > 1, showId: opts.ids });
}

export async function cmdShow([id], opts) {
  if (!id) throw new Error('사용법: gcal show <id>');
  const ev = await api.getEvent(await oneCalendar(opts.cal), id);
  if (opts.json) return json(ev, opts);
  printEvent(ev);
}

export async function cmdAdd(pos, opts) {
  const title = pos.join(' ');
  if (!title) throw new Error('사용법: gcal add <제목> --start <언제> [--end <언제> | --duration 1h]');
  if (!opts.start) throw new Error('--start 가 필요합니다. 예: --start "내일 14:00" 또는 --start 2026-12-24');
  const start = parseWhen(opts.start);
  if (opts['all-day']) start.allDay = true;
  const ev = {
    summary: title,
    ...buildTimes({ start, end: opts.end, duration: opts.duration }),
    ...(opts.location && { location: opts.location }),
    ...(opts.desc && { description: opts.desc }),
  };
  const created = await api.insertEvent(await oneCalendar(opts.cal), ev);
  if (opts.json) return json(created, opts);
  printDone('만듦', created);
}

export async function cmdUpdate([id], opts) {
  if (!id) throw new Error('사용법: gcal update <id> [--title ..] [--start ..] [--end ..] [--duration ..] [--location ..] [--desc ..]');
  const calId = await oneCalendar(opts.cal);
  const patch = {};
  if (opts.title !== undefined) patch.summary = opts.title;
  if (opts.location !== undefined) patch.location = opts.location;
  if (opts.desc !== undefined) patch.description = opts.desc;

  if (opts.start || opts.end || opts.duration || opts['all-day']) {
    const cur = await api.getEvent(calId, id);
    const curStart = eventStart(cur);
    const keepMs = eventEnd(cur) - curStart;
    const start = opts.start ? parseWhen(opts.start) : { date: curStart, allDay: Boolean(cur.start.date) };
    if (opts['all-day']) start.allDay = true;
    // 종일과 시각 일정 사이를 오가면 원래 길이는 의미가 없다.
    const sameKind = start.allDay === Boolean(cur.start.date);
    Object.assign(patch, buildTimes({ start, end: opts.end, duration: opts.duration, keepMs: sameKind ? keepMs : undefined }));
    // 종류가 바뀌면 남아 있는 반대쪽 필드를 지워야 API가 받아 준다.
    if (start.allDay) {
      patch.start.dateTime = null;
      patch.end.dateTime = null;
    } else {
      patch.start.date = null;
      patch.end.date = null;
    }
  }
  if (!Object.keys(patch).length) throw new Error('바꿀 내용이 없습니다. --title, --start 같은 옵션을 주세요.');
  const updated = await api.patchEvent(calId, id, patch);
  if (opts.json) return json(updated, opts);
  printDone('고침', updated);
}

export async function cmdDelete([id], opts) {
  if (!id) throw new Error('사용법: gcal delete <id> [--yes]');
  const calId = await oneCalendar(opts.cal);
  const ev = await api.getEvent(calId, id);
  if (!opts.yes) {
    if (!process.stdin.isTTY) throw new Error('터미널이 아니라서 확인을 받을 수 없습니다. 지우려면 --yes 를 붙이세요.');
    printEvent(ev);
    const rl = createInterface({ input: process.stdin, output: process.stdout });
    const answer = (await rl.question('\n이 일정을 지울까요? [y/N] ')).trim().toLowerCase();
    rl.close();
    if (answer !== 'y' && answer !== 'yes') {
      out('취소');
      return;
    }
  }
  await api.deleteEvent(calId, id);
  out(`지움: ${ev.summary || id}`);
}
