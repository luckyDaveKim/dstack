// Tasks API의 due는 날짜만 저장한다 (시각을 보내도 버린다). 그래서 여기서는 날짜만 다룬다.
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

function makeDate(y, mo, d) {
  const x = new Date(y, mo - 1, d);
  if (x.getFullYear() !== y || x.getMonth() !== mo - 1 || x.getDate() !== d) return null;
  return x;
}

const DAY_WORDS = {
  today: 0, tomorrow: 1, yesterday: -1,
  '오늘': 0, '내일': 1, '모레': 2, '어제': -1,
};

const WEEKDAYS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, '일': 0, '월': 1, '화': 2, '수': 3, '목': 4, '금': 5, '토': 6 };

/**
 * 날짜 표현을 "YYYY-MM-DD"로 읽는다.
 *   "2026-12-24", "12-24", "12/24", "today", "내일", "모레", "+3", "fri", "금"
 * 요일은 오늘 이후 가장 가까운 그 요일 (오늘이 그 요일이면 다음 주).
 * 뒤에 붙은 시각 ("14:00")은 무시한다. Tasks는 시각을 저장하지 않는다.
 */
export function parseDate(input, now = new Date()) {
  const s = String(input).trim().toLowerCase().replace(/[t\s]+\d{1,2}:\d{2}$/, '');
  const today = startOfDay(now);
  let d = null;
  let m;
  if (s in DAY_WORDS) d = addDays(today, DAY_WORDS[s]);
  else if ((m = s.match(/^\+(\d+)d?$/))) d = addDays(today, +m[1]);
  else if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/))) d = makeDate(+m[1], +m[2], +m[3]);
  else if ((m = s.match(/^(\d{1,2})[-/](\d{1,2})$/))) d = makeDate(now.getFullYear(), +m[1], +m[2]);
  else if (s.replace(/요일$/, '') in WEEKDAYS) {
    const want = WEEKDAYS[s.replace(/요일$/, '')];
    d = addDays(today, ((want - today.getDay() + 6) % 7) + 1);
  }
  if (!d) throw new Error(`날짜를 읽지 못했습니다: "${input}" (예: 2026-12-24, 12-24, 내일, +3, 금)`);
  return ymd(d);
}

// API 형식: 그 날 UTC 자정. 읽을 때도 앞 10자리만 날짜로 쓴다.
export const toDue = (date) => `${date}T00:00:00.000Z`;
export const fromDue = (due) => due?.slice(0, 10);

/**
 * list 명령의 마감 필터. 마감일 문자열을 받아 보여 줄지 정하는 함수를 돌려준다.
 *   없음:            전부 (마감 없는 일 포함)
 *   today, 오늘:     오늘까지 (지난 것 포함)
 *   week, 이번주:    7일 안 (지난 것 포함)
 *   overdue, 지남:   어제까지
 *   그 밖의 날짜:    그 날 하나
 */
export function dueFilter(what, now = new Date()) {
  if (!what) return null;
  const today = ymd(startOfDay(now));
  const w = what.trim().toLowerCase();
  if (w === 'today' || w === '오늘') return (due) => Boolean(due) && due <= today;
  if (w === 'week' || w === '이번주') {
    const last = ymd(addDays(startOfDay(now), 6));
    return (due) => Boolean(due) && due <= last;
  }
  if (w === 'overdue' || w === '지남') return (due) => Boolean(due) && due < today;
  const day = parseDate(what, now);
  return (due) => due === day;
}
