const pad = (n) => String(n).padStart(2, '0');

export function startOfDay(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function addDays(d, n) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}

export function ymd(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function hm(d) {
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// 로컬 시간대 오프셋을 붙인 RFC 3339 문자열. Calendar API의 dateTime과 timeMin/timeMax에 쓴다.
export function rfc3339(d) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `${ymd(d)}T${hm(d)}:${pad(d.getSeconds())}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

// all-day 일정의 "YYYY-MM-DD"를 로컬 자정으로 읽는다. new Date("YYYY-MM-DD")는 UTC로 읽어서 하루가 밀릴 수 있다.
export function parseYmd(s) {
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return null;
  return makeDate(+m[1], +m[2], +m[3]);
}

function makeDate(y, mo, d, h = 0, mi = 0) {
  const x = new Date(y, mo - 1, d, h, mi, 0, 0);
  if (x.getFullYear() !== y || x.getMonth() !== mo - 1 || x.getDate() !== d) return null;
  return x;
}

const DAY_WORDS = {
  today: 0, tomorrow: 1, yesterday: -1,
  '오늘': 0, '내일': 1, '모레': 2, '어제': -1,
};

function parseDatePart(s, now) {
  if (s === '') return startOfDay(now);
  if (s in DAY_WORDS) return addDays(startOfDay(now), DAY_WORDS[s]);
  let m = s.match(/^\+(\d+)d?$/);
  if (m) return addDays(startOfDay(now), +m[1]);
  m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return makeDate(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[-/](\d{1,2})$/);
  if (m) return makeDate(now.getFullYear(), +m[1], +m[2]);
  return null;
}

/**
 * 사람이 쓰는 시각 표현을 읽는다.
 *   "2026-12-02 14:00", "2026-12-02T14:00", "12-02 14:00", "tomorrow 9:30", "내일 9:30", "14:00", "+3 10:00"
 * 시각이 없으면 allDay: true.
 */
export function parseWhen(input, now = new Date()) {
  const s = String(input).trim().toLowerCase().replace(/^(\d{4}-\d{1,2}-\d{1,2})t/, '$1 ');
  const parts = s.split(/\s+/).filter(Boolean);
  let time = null;
  if (parts.length && /^\d{1,2}:\d{2}$/.test(parts.at(-1))) time = parts.pop();
  const day = parseDatePart(parts.join(' '), now);
  if (!day) throw new Error(`날짜를 읽지 못했습니다: "${input}"`);
  if (!time) return { date: day, allDay: true };
  const [h, mi] = time.split(':').map(Number);
  if (h > 23 || mi > 59) throw new Error(`시각을 읽지 못했습니다: "${input}"`);
  const date = makeDate(day.getFullYear(), day.getMonth() + 1, day.getDate(), h, mi);
  return { date, allDay: false };
}

// "30m", "1h", "1h30m", "2d" → 밀리초
export function parseDuration(input) {
  const m = String(input).trim().toLowerCase().match(/^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m)?$/);
  if (!m || !(m[1] || m[2] || m[3])) throw new Error(`길이를 읽지 못했습니다: "${input}" (예: 30m, 1h, 1h30m, 2d)`);
  return ((+m[1] || 0) * 1440 + (+m[2] || 0) * 60 + (+m[3] || 0)) * 60_000;
}

/**
 * list 명령의 조회 범위. [from, to) 를 돌려준다.
 *   what: "today" | "tomorrow" | "week" | 날짜 표현
 */
export function parseRange({ what, from, to, days }, now = new Date()) {
  let start;
  let span = 1;
  if (from) {
    start = parseWhen(from, now).date;
  } else if (!what || what === 'today' || what === '오늘') {
    start = startOfDay(now);
  } else if (what === 'week' || what === '이번주') {
    start = startOfDay(now);
    span = 7;
  } else {
    start = parseWhen(what, now).date;
  }
  if (days) {
    const n = Number(days);
    if (!Number.isInteger(n) || n < 1) throw new Error(`--days는 1 이상의 정수여야 합니다: ${days}`);
    span = n;
  }
  let end;
  if (to) {
    const t = parseWhen(to, now);
    // 날짜만 주면 그 날 끝까지 포함한다.
    end = t.allDay ? addDays(t.date, 1) : t.date;
  } else {
    end = addDays(startOfDay(start), span);
  }
  if (end <= start) throw new Error('조회 끝이 시작보다 앞섭니다.');
  return { from: start, to: end };
}
