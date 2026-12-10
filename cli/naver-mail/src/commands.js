import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import * as imap from './imap.js';
import {
  getCredentials, listAccounts, loginName, removeCredentials, saveCredentials, setDefaultAccount,
} from './auth.js';
import {
  bodyText, formatAddress, messageFromParts, parseHeaders, parseMessage, planParts, splitMessage, summarize,
} from './mime.js';
import { parseSince } from './since.js';
import { safeJson, safeText } from './terminal.js';

const DEFAULT_MAILBOX = () => process.env.NAVER_MAIL_MAILBOX || 'INBOX';
const DEFAULT_LIMIT = 20;
const HEADER_FIELDS = 'FROM TO CC SUBJECT DATE MESSAGE-ID';
const HEADER_ITEMS = `UID FLAGS INTERNALDATE BODY.PEEK[HEADER.FIELDS (${HEADER_FIELDS})]`;
// 원문 전체. 첨부 바이트가 필요한 attachment 만 쓴다.
const FULL_ITEMS = 'UID FLAGS INTERNALDATE BODY.PEEK[]';
// list --body, show: 구조와 머리를 먼저 받고, 본문 파트만 따로 받는다.
const STRUCTURE_ITEMS = 'UID FLAGS INTERNALDATE BODYSTRUCTURE BODY.PEEK[HEADER]';

// -m all 은 gmail 의 -l all 처럼 스팸, 휴지통을 뺀 모든 메일함이다.
export const isAllMailbox = (name) => String(name ?? '').toLowerCase() === 'all';
const SKIP_FLAG = /^\\(noselect|nonexistent|junk|trash)$/i;
// LIST 가 \Junk, \Trash 를 알려 주지 않는 서버를 위해 이름으로도 뺀다.
const SKIP_NAMES = new Set([
  'junk', 'spam', 'bulk mail', 'trash', 'deleted messages', 'deleted items', '스팸메일함', '휴지통',
]);

/** LIST 결과 → -m all 로 읽을 메일함 이름. 열 수 없는 메일함과 스팸, 휴지통을 뺀다. */
export function allMailboxes(boxes) {
  return boxes
    .filter((b) => !b.flags.some((f) => SKIP_FLAG.test(f)) && !SKIP_NAMES.has(b.name.toLowerCase()))
    .map((b) => b.name);
}

// 테스트가 출력을 받아 볼 수 있게 한 곳으로 모은다.
export const io = { write: (s) => process.stdout.write(s) };
// 제목, 보낸 사람, 본문, 첨부 이름, 메일함 이름은 바깥에서 오므로 찍는 곳 하나에서 제어 문자를 거른다 (terminal.js).
const out = (s = '') => io.write(safeText(s) + '\n');
// --json 은 필요한 필드만 한 줄로, --raw 는 해석한 내용을 전부 찍는다. 값은 그대로 두고 표기만 바꾼다.
const json = (v, opts, slim) => io.write(safeJson(
  opts.raw ? JSON.stringify(v, null, 2) : JSON.stringify(slim ? (Array.isArray(v) ? v.map(slim) : slim(v)) : v),
) + '\n');

// ---------- 시간 ----------

const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const hm = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토'];

// 로컬 시간대 오프셋을 붙인 RFC3339: 2026-12-01T14:30:00+09:00
export function rfc3339(d) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return `${ymd(d)}T${hm(d)}:${pad(d.getSeconds())}${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}

// ---------- 메일 ----------

const literalOf = (items, prefix) => {
  const v = Object.entries(items).find(([k]) => k.startsWith(prefix))?.[1];
  return Buffer.isBuffer(v) ? v : Buffer.from(String(v ?? ''), 'utf8');
};

// 메일함 안에서 바뀌지 않는 id. UID 는 메일함마다 따로 매기고, 서버가 UIDVALIDITY 를 바꾸면 다시 매기므로 둘을 묶는다.
export const makeId = (uidValidity, uid) => (uidValidity ? `${uidValidity}-${uid}` : undefined);

// show 에 넘긴 값: "123" (0.1.0 부터 쓰던 uid) 또는 "<UIDVALIDITY>-<UID>". 앞의 # 은 떼고 본다.
export function parseMailId(input) {
  const s = String(input ?? '').replace(/^#/, '');
  if (/^\d+$/.test(s)) return { uid: Number(s) };
  const m = s.match(/^(\d+)-(\d+)$/);
  if (m) return { uidValidity: m[1], uid: Number(m[2]) };
  return null;
}

/**
 * FETCH 결과 하나 → 메일 요약. full 이면 원문(BODY[])에서 본문과 첨부도 꺼낸다.
 * keepData 면 첨부마다 바이트(data)도 남긴다.
 * parts 를 주면 원문 대신 그 본문과 첨부(messageFromParts 결과)를 쓰고, 머리는 BODY[HEADER] 에서 읽는다.
 */
export function toMail(items, mailbox, { full = false, uidValidity, keepData = false, parts } = {}) {
  const flags = (items.FLAGS ?? []).map(String);
  let parsed;
  if (full && !parts) parsed = parseMessage(literalOf(items, 'BODY[]'), { keepData });
  else parsed = { headers: parseHeaders(splitMessage(literalOf(items, 'BODY[HEADER')).head), ...parts };
  const s = summarize(parsed.headers);
  const internal = imap.parseInternalDate(items.INTERNALDATE);
  const mail = {
    id: makeId(uidValidity, Number(items.UID)),
    uid: Number(items.UID),
    mailbox,
    box: mailbox,
    ...s,
    date: s.date ?? internal,
    unread: !flags.includes('\\Seen'),
    flags,
    received: internal,
  };
  if (full || parts) {
    mail.text = bodyText(parsed);
    mail.html = parsed.html || undefined;
    mail.attachments = parsed.attachments;
    mail.headers = Object.fromEntries(parsed.headers);
  }
  return mail;
}

const addrs = (list) => (list?.length ? list.map(formatAddress).join(', ') : undefined);

// date 는 RFC3339, from 은 "이름 <주소>", unread 는 안 읽은 메일에만 true.
// id 와 box 는 0.2.0 에서 더한 칸. uid, mailbox 는 0.1.0 그대로 둔다.
export const slimMail = (m) => ({
  id: m.id,
  uid: m.uid,
  date: m.date && rfc3339(m.date),
  from: addrs(m.from),
  subject: m.subject,
  unread: m.unread || undefined,
  mailbox: m.mailbox,
  box: m.box,
});

export const slimMessage = (m) => ({
  ...slimMail(m),
  to: addrs(m.to),
  cc: addrs(m.cc),
  text: m.text,
  attachments: m.attachments?.length ? m.attachments.map(({ name, size }) => ({ name, size })) : undefined,
});

const rawMessage = (m) => ({ ...m, date: m.date && rfc3339(m.date), received: m.received && rfc3339(m.received) });

export function sizeText(n) {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}

// 한 줄 요약: "14:30 홍길동: 회의 자료 안읽음 #123". 토큰을 아끼려고 군더더기를 뺐다.
export function mailLine(m, { showId = false, showBox = false } = {}) {
  const who = m.from?.[0] ? m.from[0].name || m.from[0].address : '(보낸 사람 없음)';
  let s = `${m.date ? hm(m.date) : '--:--'} ${who}: ${m.subject || '(제목 없음)'}`;
  if (m.unread) s += ' 안읽음';
  if (showBox) s += ` [${m.mailbox}]`;
  if (showId) s += ` #${m.uid}`;
  return s;
}

// 날짜가 바뀔 때마다 "2026-12-01 화" 줄을 먼저 찍는다 (gcal list 와 같은 모양).
export function listLines(mails, opts = {}) {
  if (!mails.length) return ['메일 없음'];
  const lines = [];
  let day = null;
  for (const m of mails) {
    const d = m.date ? `${ymd(m.date)} ${WEEKDAY[m.date.getDay()]}` : '날짜 없음';
    if (d !== day) {
      lines.push(d);
      day = d;
    }
    lines.push(mailLine(m, opts));
    if (opts.body) lines.push(m.text || '(본문 없음)', '');
  }
  return lines;
}

export function messageLines(m) {
  const lines = [`${m.date ? `${ymd(m.date)} ` : ''}${mailLine(m, { showId: true })}`];
  if (m.from?.length) lines.push(`보낸 사람: ${addrs(m.from)}`);
  if (m.to?.length) lines.push(`받는 사람: ${addrs(m.to)}`);
  if (m.cc?.length) lines.push(`참조: ${addrs(m.cc)}`);
  if (m.attachments?.length) lines.push(`첨부: ${m.attachments.map((a) => `${a.name} (${sizeText(a.size)})`).join(', ')}`);
  if (m.text) lines.push('', m.text);
  return lines;
}

/**
 * 메일 여러 통을 본문까지 받는다. BODYSTRUCTURE 로 text/plain, text/html 파트만 골라 받으므로 첨부는 받지 않는다.
 * 받을 파트 번호가 같은 메일끼리 묶어 한 번에 받는다. 구조를 읽지 못한 메일은 원문 전체를 받는다.
 */
async function fetchBodies(c, uids, mailbox, uidValidity) {
  const heads = [];
  const noStructure = [];
  for (const items of await c.fetch(uids, STRUCTURE_ITEMS)) {
    const tree = imap.parseBodyStructure(items.BODYSTRUCTURE);
    if (tree) heads.push({ items, plan: planParts(tree) });
    else noStructure.push(Number(items.UID));
  }
  const whole = (await c.fetch(noStructure, FULL_ITEMS)).map((it) => toMail(it, mailbox, { full: true, uidValidity }));
  const groups = new Map();
  for (const h of heads) {
    if (!h.plan.texts.length) continue;
    const key = h.plan.texts.map((t) => `BODY.PEEK[${t.section}]`).join(' ');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(h);
  }
  const bodies = new Map(); // uid → Map(section → Buffer)
  for (const [key, list] of groups) {
    for (const it of await c.fetch(list.map((h) => Number(h.items.UID)), `UID ${key}`)) {
      const parts = new Map();
      for (const [k, v] of Object.entries(it)) {
        const m = k.match(/^BODY\[([^\]]+)\]$/);
        if (m && Buffer.isBuffer(v)) parts.set(m[1], v);
        else if (m && typeof v === 'string') parts.set(m[1], Buffer.from(v, 'utf8'));
      }
      bodies.set(Number(it.UID), parts);
    }
  }
  const mails = heads.map(({ items, plan }) => toMail(items, mailbox, {
    uidValidity,
    parts: messageFromParts(plan, bodies.get(Number(items.UID)) ?? new Map()),
  }));
  return [...mails, ...whole];
}

// ---------- 접속 ----------

async function session(fn) {
  const { user, password } = await getCredentials();
  const client = await imap.open();
  try {
    await client.login(user, password);
    return await fn(client);
  } finally {
    await client.logout();
  }
}

function parseLimit(v) {
  if (v === undefined) return DEFAULT_LIMIT;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--limit 은 1 이상의 정수여야 합니다: ${v}`);
  return n;
}

// ---------- 입력 ----------

async function ask(question) {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  const answer = (await rl.question(question)).trim();
  rl.close();
  return answer;
}

// 화면에 찍지 않고 비밀번호를 받는다.
async function askHidden(question) {
  const stdin = process.stdin;
  process.stderr.write(question);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');
  return new Promise((resolve, reject) => {
    let s = '';
    const finish = () => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stderr.write('\n');
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') {
          finish();
          resolve(s);
          return;
        }
        if (ch === '\u0003') {
          finish();
          reject(new Error('취소했습니다.'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') s = s.slice(0, -1);
        else s += ch;
      }
    };
    stdin.on('data', onData);
  });
}

// ---------- 명령 ----------

export async function cmdAuth(_pos, opts) {
  if (opts.logout) {
    out(`${await removeCredentials()} 계정에서 로그아웃했습니다.`);
    return;
  }
  if (!process.stdin.isTTY) {
    throw new Error('터미널에서 실행해야 아이디와 비밀번호를 물을 수 있습니다. 스크립트에서는 환경변수 NAVER_MAIL_USER, NAVER_MAIL_PASSWORD 를 쓰세요.');
  }
  const user = opts.user || (await ask('네이버 아이디: '));
  if (!user) throw new Error('아이디를 넣어 주세요.');
  const name = await loginName(user, opts.name);
  const password = await askHidden('비밀번호 (2단계 인증이면 애플리케이션 비밀번호): ');
  if (!password) throw new Error('비밀번호를 넣어 주세요.');
  const client = await imap.open();
  try {
    await client.login(user, password);
  } finally {
    await client.logout();
  }
  const me = await saveCredentials(name, { user, password });
  out(`${name} 계정으로 로그인했습니다 (${user}). ` +
    (me.isDefault ? '기본 계정입니다.' : `기본 계정으로 쓰려면 \`naver-mail accounts --set-default ${name}\` 를 실행하세요.`));
  if (process.env.NAVER_MAIL_USER) {
    console.error('naver-mail: 환경변수 NAVER_MAIL_USER, NAVER_MAIL_PASSWORD 가 있으면 -a 없이 쓸 때 그 계정을 먼저 씁니다.');
  }
}

export async function cmdAccounts(_pos, opts) {
  const def = opts['set-default'];
  if (def) {
    await setDefaultAccount(def);
    return out(`기본 계정을 ${def} 로 바꿨습니다.`);
  }
  const accounts = await listAccounts();
  if (opts.json) return json(accounts, opts);
  if (!accounts.length) return out('저장한 계정 없음. `naver-mail auth` 로 아이디와 비밀번호를 저장하세요.');
  for (const a of accounts) {
    const mark = a.default ? '*' : '';
    out(`${mark}${a.name}${a.user ? ` ${a.user}` : ''}${a.env ? ' (환경변수)' : ''}`);
  }
}

export async function cmdMailboxes(_pos, opts) {
  const boxes = await session((c) => c.listMailboxes());
  const usable = boxes.filter((b) => !b.flags.some((f) => /^\\noselect$/i.test(f)));
  if (opts.json) return json(usable, opts, (b) => ({ name: b.name }));
  for (const b of usable) out(b.name);
}

export async function cmdList(pos, opts) {
  if (pos.length) throw new Error(`검색어는 -q 로 주세요: naver-mail list -q "${pos.join(' ')}"`);
  const limit = parseLimit(opts.limit);
  const since = opts.since ? parseSince(opts.since) : undefined;
  const mailbox = opts.mailbox || DEFAULT_MAILBOX();
  const all = isAllMailbox(mailbox);
  const mails = await session(async (c) => {
    if (all) return listAllMailboxes(c, { query: opts.query, since, limit, body: opts.body });
    const { uidValidity } = await c.examine(mailbox);
    const uids = (await recentUids(c, { query: opts.query, since, limit })).map((x) => x.uid);
    const fetched = await fetchList(c, uids, mailbox, uidValidity, opts.body);
    return fetched.sort((a, b) => b.uid - a.uid);
  });
  if (opts.raw) return json(mails.map(rawMessage), opts);
  if (opts.json) return json(mails, opts, opts.body ? slimMessage : slimMail);
  for (const line of listLines(mails, { showId: opts.ids, showBox: all, body: opts.body })) out(line);
}

/**
 * 열어 둔 메일함에서 최근 메일 uid 를 오름차순으로 limit 개까지 고른다.
 * dated 면 받은 시각(received)도 함께 준다.
 */
async function recentUids(c, { query, since, limit, dated = false }) {
  let uids = await c.search(query, { since });
  const received = new Map();
  const readDates = async (list) => {
    for (const it of await c.fetch(list, 'UID INTERNALDATE')) {
      received.set(Number(it.UID), imap.parseInternalDate(it.INTERNALDATE));
    }
  };
  if (since) {
    // SINCE 는 날짜 단위라 서버가 받은 시각(INTERNALDATE)으로 다시 거른다.
    await readDates(uids);
    uids = uids.filter((u) => received.get(u) >= since);
  }
  uids = uids.slice(-limit);
  if (dated && !since) await readDates(uids);
  return uids.map((uid) => ({ uid, received: received.get(uid) }));
}

// list 의 메일 받기: --body 면 본문 파트까지, 아니면 머리만.
async function fetchList(c, uids, mailbox, uidValidity, body) {
  if (body) return fetchBodies(c, uids, mailbox, uidValidity);
  return (await c.fetch(uids, HEADER_ITEMS)).map((it) => toMail(it, mailbox, { uidValidity }));
}

const newestFirst = (a, b) => (b.received?.getTime() ?? 0) - (a.received?.getTime() ?? 0);

// -m all: 메일함마다 최근 메일을 limit 통까지 고르고, 모두 합쳐 받은 시각 최신순으로 limit 통.
async function listAllMailboxes(c, { query, since, limit, body }) {
  const boxes = allMailboxes(await c.listMailboxes());
  const found = [];
  for (const box of boxes) {
    await c.examine(box);
    for (const x of await recentUids(c, { query, since, limit, dated: true })) found.push({ ...x, box });
  }
  const picked = found.sort(newestFirst).slice(0, limit);
  const mails = [];
  for (const box of boxes) {
    const uids = picked.filter((x) => x.box === box).map((x) => x.uid);
    if (!uids.length) continue;
    const { uidValidity } = await c.examine(box);
    mails.push(...(await fetchList(c, uids, box, uidValidity, body)));
  }
  return mails.sort(newestFirst);
}

export async function cmdShow([input], opts) {
  const mail = await fetchMail('show', input, opts);
  if (opts.raw) return json(rawMessage(mail), opts);
  if (opts.json) return json(mail, opts, slimMessage);
  for (const line of messageLines(mail)) out(line);
}

/**
 * show, attachment 가 쓰는 메일 한 통 찾기. uid 나 id 를 받고, -m all 이면 id 로 메일함을 찾는다.
 * raw 면 원문 전체를 받아 첨부를 정확히 풀고(attachment), 아니면 본문 파트만 받는다(show).
 */
async function fetchMail(command, input, opts, { raw = false, keepData = false } = {}) {
  const want = parseMailId(input);
  if (!want) throw new Error(`사용법: naver-mail ${command} <uid> [-m <메일함>] (uid는 list --ids 로, <UIDVALIDITY>-<UID> 모양 id는 list --json 으로 확인)`);
  const mailbox = opts.mailbox || DEFAULT_MAILBOX();
  if (isAllMailbox(mailbox) && !want.uidValidity) {
    throw new Error(
      `-m all 에서는 uid 만으로 메일함을 알 수 없습니다: ${input}. ` +
      'list --json 의 id(<UIDVALIDITY>-<UID>)를 주거나, list 줄의 [메일함]을 -m 으로 주세요.',
    );
  }
  const [mail] = await session(async (c) => {
    const fetchOne = (box, uidValidity) => fetchFull(c, want.uid, box, uidValidity, { raw, keepData });
    if (isAllMailbox(mailbox)) return findInAllMailboxes(c, want, fetchOne);
    const { uidValidity } = await c.examine(mailbox);
    if (want.uidValidity && uidValidity && want.uidValidity !== uidValidity) {
      throw new Error(
        `${mailbox} 메일함의 id가 아닙니다: ${input} (이 메일함의 UIDVALIDITY는 ${uidValidity}). ` +
        '다른 메일함의 메일이면 -m 을 주세요. 같은 메일함이면 서버가 uid를 다시 매긴 것이니 list 로 id를 다시 확인하세요.',
      );
    }
    return fetchOne(mailbox, uidValidity);
  });
  if (!mail) throw new Error(`메일을 찾지 못했습니다: ${input} (메일함 ${mailbox}). uid는 메일함마다 다르니 -m 을 확인하세요.`);
  return mail;
}

// 열어 둔 메일함에서 uid 메일 한 통. 없으면 빈 배열.
async function fetchFull(c, uid, mailbox, uidValidity, { raw, keepData }) {
  const mails = raw
    ? (await c.fetch([uid], FULL_ITEMS)).map((it) => toMail(it, mailbox, { full: true, uidValidity, keepData }))
    : await fetchBodies(c, [uid], mailbox, uidValidity);
  return mails.filter((m) => m.uid === uid);
}

// show <id> -m all: UIDVALIDITY 가 id 와 같은 메일함에서 찾는다.
async function findInAllMailboxes(c, want, fetchOne) {
  for (const box of allMailboxes(await c.listMailboxes())) {
    const { uidValidity } = await c.examine(box);
    if (uidValidity !== want.uidValidity) continue;
    const hit = await fetchOne(box, uidValidity);
    if (hit.length) return hit;
  }
  return [];
}

// ---------- 첨부 ----------

const MAX_NAME_BYTES = 255;

/**
 * 보낸 사람이 정한 첨부 이름 → 폴더 안에만 놓이는 파일 이름.
 * 경로(/, \) 앞부분, 제어 문자, 앞의 점(숨김 파일, ..)을 버린다. 남는 게 없으면 "attachment".
 */
export function safeFileName(name) {
  let s = String(name ?? '').split(/[/\\]/).pop();
  s = s.replace(/[\x00-\x1f\x7f]/g, '').replace(/^[.\s]+/, '').trim();
  if (!s) return 'attachment';
  // 파일 시스템 이름 길이(바이트)를 넘으면 확장자는 두고 앞을 줄인다.
  if (Buffer.byteLength(s) > MAX_NAME_BYTES) {
    const dot = s.lastIndexOf('.');
    const ext = dot > 0 && s.length - dot <= 16 ? s.slice(dot) : '';
    let stem = s.slice(0, s.length - ext.length);
    while (Buffer.byteLength(stem + ext) > MAX_NAME_BYTES) stem = [...stem].slice(0, -1).join('');
    s = stem + ext;
  }
  return s;
}

const attachmentInfo = ({ name, size, type }) => ({ name, size, type });

/**
 * 첨부 목록을 찍거나, --name 의 첨부 하나를 -o 폴더에 저장한다.
 * 저장만 한다: 이미 있는 파일은 덮어쓰지 않고, 파일을 열거나 실행하지 않는다.
 */
export async function cmdAttachment([input], opts) {
  const mail = await fetchMail('attachment', input, opts, { raw: true, keepData: opts.name !== undefined });
  const list = mail.attachments ?? [];
  if (opts.name === undefined) {
    if (opts.json) return json(list.map(attachmentInfo), opts);
    if (!list.length) return out('첨부 없음');
    for (const a of list) out(`${a.name} (${sizeText(a.size)}) ${a.type}`);
    return;
  }
  const hit = list.find((a) => a.name === opts.name);
  if (!hit) {
    throw new Error(
      `첨부를 찾지 못했습니다: ${opts.name}. ` +
      (list.length ? `이 메일의 첨부: ${list.map((a) => a.name).join(', ')}` : '이 메일에는 첨부가 없습니다.'),
    );
  }
  const dir = resolve(opts.out ?? '.');
  await mkdir(dir, { recursive: true });
  const path = join(dir, safeFileName(hit.name));
  // 이름을 고친 뒤에도 폴더 밖이면 쓰지 않는다.
  if (dirname(path) !== dir) throw new Error(`-o 폴더 밖에는 저장하지 않습니다: ${path}`);
  try {
    // wx: 이미 있으면(링크 포함) 실패한다. 실행 권한은 주지 않는다.
    await writeFile(path, hit.data, { flag: 'wx', mode: 0o644 });
  } catch (e) {
    if (e.code === 'EEXIST') throw new Error(`같은 이름의 파일이 이미 있어 저장하지 않았습니다: ${path}`);
    throw e;
  }
  if (opts.json) return json({ ...attachmentInfo(hit), path }, opts);
  out(path);
}
