// Apple 미리 알림 읽기 (CloudKit 웹 서비스 ckdatabasews, 컨테이너 com.apple.reminders, zone Reminders).
// 읽기 전용: changes/zone 말고는 보내지 않는다. CalDAV 와 /rd/ 끝점은 업그레이드된 미리 알림을 보지 못해 CloudKit 을 쓴다.
// 요청 모양과 칸 이름은 docs/protocol.md 의 "미리 알림" 절에 있다.
import { SessionExpired } from './auth.js';
import { documentText } from './crdt.js';
import { HttpError } from './http.js';
import { serviceParams } from './signin.js';

const DATABASE = 'database/1/com.apple.reminders/production/private';
const ZONE = 'Reminders';
const PAGE = 200;
// 200개씩 2000쪽(40만 개)을 넘으면 멈춘다. moreComing 이 끝나지 않는 응답에 묶이지 않으려는 것이다.
const MAX_PAGES = 2000;

/**
 * 미리 알림 목록 하나.
 * @typedef {object} ReminderList
 * @property {string} id     List 레코드의 recordName
 * @property {string} name
 * @property {number} open   안 끝난 미리 알림 수
 */

/**
 * 미리 알림 하나.
 * @typedef {object} Reminder
 * @property {string} id               Reminder 레코드의 recordName
 * @property {string|null} title       TitleDocument 를 풀지 못하면 null
 * @property {string|null} notes       메모. 없으면 null
 * @property {string|null} list        목록 이름. 목록을 찾지 못하면 null
 * @property {string|null} listId
 * @property {boolean} completed
 * @property {string|null} completedAt ISO (UTC)
 * @property {string|null} due         하루 종일이면 YYYY-MM-DD, 아니면 ISO (UTC). 없으면 null
 * @property {boolean} allDay
 * @property {string|null} timeZone    기한의 시간대 (IANA). 없으면 null: 하루 종일이거나 floating(로컬 시각으로 읽음)
 * @property {'high'|'medium'|'low'|null} priority
 * @property {boolean} flagged
 * @property {string|null} parentId    하위 항목이면 부모 미리 알림의 id
 * @property {string|null} created     ISO (UTC)
 * @property {string|null} modified    ISO (UTC)
 */

/** CloudKit 오류 본문의 사람이 읽을 이유. 없으면 ''. */
function ckReason(body) {
  if (!body || typeof body !== 'object') return '';
  const parts = [body.serverErrorCode, body.reason ?? body.errorMessage].filter((s) => typeof s === 'string' && s);
  return parts.length ? `: ${parts.join(' ')}` : '';
}

// zone 이나 HTTP 오류 본문의 serverErrorCode 중 따로 알리는 것 (pyicloud common/cloudkit/client.py)
const AUTH_ERRORS = new Set(['AUTHENTICATION_FAILED', 'AUTHENTICATION_REQUIRED']);

export class Reminders {
  /** hint: 세션이 끝났을 때 알릴 로그인 명령 */
  constructor(http, session, hint) {
    const ck = session.webservices?.ckdatabasews;
    if (!ck) {
      throw new Error(`이 세션에 미리 알림 주소(webservices 의 ckdatabasews)가 없습니다. 다시 로그인한 뒤에도 같으면 이 계정은 웹에서 미리 알림을 쓸 수 없습니다: ${hint}`);
    }
    this.http = http;
    this.base = `${ck}/${DATABASE}`;
    this.params = serviceParams(session);
    this.hint = hint;
    // records() 가 건너뛴 레코드 오류: [{ recordName, serverErrorCode }]
    this.skipped = [];
  }

  // CloudKit JS 처럼 본문은 JSON 이지만 Content-Type 은 text/plain 으로 보낸다.
  async call(path, payload) {
    const url = `${this.base}${path}`;
    const r = await this.http.call(url, {
      method: 'POST',
      query: this.params,
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(payload),
    });
    const where = `${new URL(url).host}${new URL(url).pathname}`;
    if (r.status === 401 || r.status === 421) {
      throw new SessionExpired(`iCloud 세션이 끝났습니다 (${new URL(url).pathname} ${r.status}). 다시 로그인하세요: ${this.hint}`);
    }
    if (!r.ok) {
      const code = r.body?.serverErrorCode;
      if (code === 'ZONE_NOT_FOUND' || AUTH_ERRORS.has(code)) throw this.zoneError(r.body);
      throw new HttpError(`${where} 가 ${r.status} 로 답했습니다${ckReason(r.body)}`, r.status, r.body);
    }
    return r.body;
  }

  zoneError(err) {
    if (err.serverErrorCode === 'ZONE_NOT_FOUND') {
      return new Error('미리 알림 zone(Reminders)이 없습니다. 기기의 설정 > 내 이름 > iCloud 에서 미리 알림을 켰는지, 미리 알림을 업그레이드했는지 보세요.');
    }
    if (AUTH_ERRORS.has(err.serverErrorCode)) {
      return new SessionExpired(`iCloud 세션이 끝났습니다 (${err.serverErrorCode}). 다시 로그인하세요: ${this.hint}`);
    }
    return new Error(`미리 알림을 읽지 못했습니다${ckReason(err)}`);
  }

  /**
   * zone 의 레코드 전부. 처음부터 받아 moreComing 이 false 가 될 때까지 응답의 syncToken 으로 이어 받는다.
   * 같은 recordName 은 나중 것을 쓰고, deleted 로 온 레코드는 뺀다.
   * resultsLimit 는 zones 밖에 둔다 (pyicloud common/cloudkit/models.py 의 changes/zone 요청).
   */
  async records() {
    const byName = new Map();
    let token;
    for (let page = 1; ; page++) {
      if (page > MAX_PAGES) throw new Error(`미리 알림이 너무 많습니다 (${MAX_PAGES * PAGE}개를 넘게 받아도 끝나지 않음).`);
      const body = await this.call('/changes/zone', {
        zones: [{ zoneID: { zoneName: ZONE }, ...(token && { syncToken: token }) }],
        resultsLimit: PAGE,
      });
      const zone = Array.isArray(body?.zones) ? body.zones[0] : null;
      if (!zone) throw new Error(`미리 알림을 읽지 못했습니다 (응답에 zones 가 없음)${ckReason(body)}`);
      if (zone.serverErrorCode) throw this.zoneError(zone);
      for (const rec of zone.records ?? []) {
        if (typeof rec?.recordName !== 'string') continue;
        // 레코드 하나의 오류({ recordName, serverErrorCode, reason })는 건너뛰고 skipped 에 남긴다.
        if (rec.serverErrorCode) {
          this.skipped.push({ recordName: rec.recordName, serverErrorCode: rec.serverErrorCode });
          continue;
        }
        if (rec.deleted) byName.delete(rec.recordName);
        else byName.set(rec.recordName, rec);
      }
      if (!zone.moreComing) break;
      if (typeof zone.syncToken !== 'string' || !zone.syncToken || zone.syncToken === token) {
        throw new Error('미리 알림을 이어 받지 못했습니다 (moreComing 인데 새 syncToken 이 없음).');
      }
      token = zone.syncToken;
    }
    return [...byName.values()];
  }
}

// ---------- 레코드 해석 ----------

const value = (rec, name) => rec.fields?.[name]?.value;
const flag = (rec, name) => Number(value(rec, name) ?? 0) !== 0;
// TIMESTAMP 는 epoch 밀리초. Apple 은 비운 날짜를 0001년 같은 아주 이른 값으로 줄 때가 있어 1900년 전은 없는 것으로 본다
// (pyicloud common/cloudkit/models.py).
const MIN_TIME = Date.UTC(1900, 0, 1);
const millis = (rec, name) => {
  const v = value(rec, name);
  return typeof v === 'number' && v >= MIN_TIME && v <= 8.64e15 ? v : null;
};
const isoOf = (ms) => (ms === null ? null : new Date(ms).toISOString());
const refOf = (rec, name) => {
  const v = value(rec, name);
  return typeof v?.recordName === 'string' ? v.recordName : null;
};

/** TitleDocument, NotesDocument 같은 문서 칸 → 글자. 칸이 없으면 '', 풀지 못하면 null. U+FFFC(첨부 자리)는 뺀다. */
export function docText(rec, name) {
  const v = value(rec, name);
  if (v === undefined || v === null || v === '') return '';
  if (typeof v !== 'string') return null;
  try {
    return documentText(v).replace(/\uFFFC/g, '').trim();
  } catch {
    return null;
  }
}

// Apple 우선순위: 0 없음, 1~4 높음, 5 중간, 6~9 낮음 (EventKit, iCalendar PRIORITY 와 같다)
export function priorityName(n) {
  if (!Number.isInteger(n) || n <= 0 || n > 9) return null;
  if (n < 5) return 'high';
  return n === 5 ? 'medium' : 'low';
}

const utcDate = (ms) => new Date(ms).toISOString().slice(0, 10);

// 목록 REFERENCE 와 List 레코드의 recordName 을 맞춰 본다. 한쪽에만 List/ 접두어가 붙어 와도 같은 목록으로 본다.
const listKey = (id) => (typeof id === 'string' ? id.replace(/^List\//, '') : null);

/**
 * 기한 칸 → { due, allDay, timeZone }.
 * TimeZone 이 있으면 DueDate 는 그 순간이다. 없으면 floating 이라 Apple 기기는 UTC 로 푼 날짜와 시:분을 로컬 시각으로 보여 준다.
 * 그래서 이 컴퓨터의 로컬 시간대로 그 시각을 만든다. 하루 종일(AllDay)은 그 날 UTC 0시로 오므로 UTC 날짜로 읽는다.
 * (pyicloud services/reminders/_writes.py, docs/services/reminders.md)
 */
export function parseDue(rec) {
  const ms = millis(rec, 'DueDate');
  const tz = value(rec, 'TimeZone');
  const timeZone = typeof tz === 'string' && tz ? tz : null;
  if (ms === null) return { due: null, allDay: false, timeZone: null };
  if (flag(rec, 'AllDay')) return { due: utcDate(ms), allDay: true, timeZone: null };
  if (timeZone) return { due: isoOf(ms), allDay: false, timeZone };
  const u = new Date(ms);
  const local = new Date(u.getUTCFullYear(), u.getUTCMonth(), u.getUTCDate(), u.getUTCHours(), u.getUTCMinutes(), u.getUTCSeconds());
  return { due: local.toISOString(), allDay: false, timeZone: null };
}

function parseList(rec) {
  const name = value(rec, 'Name');
  return { id: rec.recordName, name: typeof name === 'string' ? name : '' };
}

function parseReminder(rec, lists) {
  const ref = refOf(rec, 'List');
  const list = lists.get(listKey(ref));
  const notes = docText(rec, 'NotesDocument');
  return {
    id: rec.recordName,
    title: docText(rec, 'TitleDocument'),
    notes: notes || null,
    list: list?.name ?? null,
    listId: list?.id ?? ref,
    completed: flag(rec, 'Completed'),
    completedAt: isoOf(millis(rec, 'CompletionDate')),
    ...parseDue(rec),
    priority: priorityName(value(rec, 'Priority')),
    flagged: flag(rec, 'Flagged'),
    parentId: refOf(rec, 'ParentReminder'),
    created: isoOf(millis(rec, 'CreationDate') ?? rec.created?.timestamp ?? null),
    modified: isoOf(millis(rec, 'LastModifiedDate') ?? rec.modified?.timestamp ?? null),
  };
}

/**
 * changes/zone 레코드 → { lists, reminders }. Deleted 칸이 켜진 것(최근 삭제된 항목)과 지운 목록의 미리 알림은 뺀다.
 * 목록 그룹(IsGroup)은 목록이 아니라서 뺀다. lists 는 이름순이고 open 은 안 끝난 미리 알림 수다.
 */
export function parseRecords(records) {
  const deletedLists = new Set();
  const lists = new Map();
  for (const rec of records) {
    if (rec.recordType !== 'List') continue;
    if (flag(rec, 'Deleted')) deletedLists.add(listKey(rec.recordName));
    else if (!flag(rec, 'IsGroup')) lists.set(listKey(rec.recordName), parseList(rec));
  }
  const reminders = records
    .filter((rec) => rec.recordType === 'Reminder' && !flag(rec, 'Deleted') && !deletedLists.has(listKey(refOf(rec, 'List'))))
    .map((rec) => parseReminder(rec, lists));
  const open = new Map();
  for (const r of reminders) if (!r.completed) open.set(r.listId, (open.get(r.listId) ?? 0) + 1);
  return {
    lists: [...lists.values()].map((l) => ({ ...l, open: open.get(l.id) ?? 0 })).sort((a, b) => a.name.localeCompare(b.name)),
    reminders,
  };
}

// ---------- 거르기 ----------

const pad = (n) => String(n).padStart(2, '0');
/** 로컬 시각의 YYYY-MM-DD. */
export const localDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** 기한이 들어간 날 (로컬). 하루 종일이면 그 날짜 그대로. */
export const dueDay = (r) => (r.due === null ? null : r.allDay ? r.due : localDate(new Date(r.due)));

// 정렬 키: 하루 종일은 그 날 로컬 0시, 기한이 없으면 맨 뒤
const dueKey = (r) => {
  if (r.due === null) return Infinity;
  if (!r.allDay) return Date.parse(r.due);
  const [y, m, d] = r.due.split('-').map(Number);
  return new Date(y, m - 1, d).getTime();
};

/** --due 값 검사. today, overdue, 있는 날짜(YYYY-MM-DD)가 아니면 Error. */
export function checkDue(due) {
  if (due === undefined || due === 'today' || due === 'overdue') return;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(due);
  const d = m && new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  if (!d || utcDate(d.getTime()) !== due) throw new Error(`--due 에는 today, overdue, YYYY-MM-DD 를 줍니다: ${due}`);
}

/**
 * 미리 알림 거르기와 정렬.
 * list: 목록 이름(같은 이름이 여럿이면 모두), due: today | overdue | YYYY-MM-DD, all: 끝난 것도.
 * 기한이 빠른 순, 기한이 없는 것은 맨 뒤, 그다음 목록 이름, 제목 순이다.
 */
export function selectReminders({ lists, reminders }, { list, due, all = false, now = new Date() } = {}) {
  checkDue(due);
  let ids = null;
  if (list !== undefined) {
    ids = new Set(lists.filter((l) => l.name === list).map((l) => l.id));
    if (!ids.size) throw new Error(`없는 목록입니다: ${list}. 있는 목록: ${lists.map((l) => l.name).join(', ') || '없음'}`);
  }
  const today = localDate(now);
  const dueOk = (r) => {
    if (due === undefined) return true;
    if (r.due === null) return false;
    if (due === 'today') return dueDay(r) === today;
    if (due === 'overdue') return r.allDay ? r.due < today : Date.parse(r.due) < now.getTime();
    return dueDay(r) === due;
  };
  return reminders
    .filter((r) => (all || !r.completed) && (!ids || ids.has(r.listId)) && dueOk(r))
    .sort((a, b) => (dueKey(a) - dueKey(b)) || (a.list ?? '').localeCompare(b.list ?? '') || (a.title ?? '').localeCompare(b.title ?? ''));
}

/**
 * 하위 항목을 부모 바로 아래로 옮긴 차례와 깊이: [{ reminder, depth }].
 * 부모가 items 에 없으면(끝났거나 걸러짐) 그 자리에 depth 0 으로 둔다. 형제끼리는 items 의 차례를 지킨다.
 */
export function nestReminders(items) {
  const ids = new Set(items.map((r) => r.id));
  const hasParent = (r) => r.parentId !== null && r.parentId !== r.id && ids.has(r.parentId);
  const kids = new Map();
  for (const r of items) if (hasParent(r)) kids.set(r.parentId, [...(kids.get(r.parentId) ?? []), r]);
  const out = [];
  const seen = new Set();
  const visit = (r, depth) => {
    if (seen.has(r.id)) return;
    seen.add(r.id);
    out.push({ reminder: r, depth });
    for (const k of kids.get(r.id) ?? []) visit(k, depth + 1);
  };
  for (const r of items) if (!hasParent(r)) visit(r, 0);
  // 부모끼리 서로를 가리키는 고리처럼 맨 위에서 닿지 못한 것
  for (const r of items) visit(r, 0);
  return out;
}
