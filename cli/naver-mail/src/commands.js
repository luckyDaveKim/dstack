import { createInterface } from 'node:readline/promises';
import * as imap from './imap.js';
import {
  currentAccount, DEFAULT_ACCOUNT, getCredentials, listAccounts, removeCredentials, saveCredentials,
} from './auth.js';
import { bodyText, formatAddress, parseHeaders, parseMessage, splitMessage, summarize } from './mime.js';

const DEFAULT_MAILBOX = () => process.env.NAVER_MAIL_MAILBOX || 'INBOX';
const DEFAULT_LIMIT = 20;
const HEADER_FIELDS = 'FROM TO CC SUBJECT DATE MESSAGE-ID';

const out = (s = '') => process.stdout.write(s + '\n');
// --json 은 필요한 필드만 한 줄로, --raw 는 해석한 내용을 전부 찍는다.
const json = (v, opts, slim) =>
  out(opts.raw ? JSON.stringify(v, null, 2) : JSON.stringify(slim ? (Array.isArray(v) ? v.map(slim) : slim(v)) : v));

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

/** FETCH 결과 하나 → 메일 요약. full 이면 원문(BODY[])에서 본문과 첨부도 꺼낸다. */
export function toMail(items, mailbox, { full = false } = {}) {
  const flags = (items.FLAGS ?? []).map(String);
  const raw = literalOf(items, full ? 'BODY[]' : 'BODY[HEADER');
  const parsed = full ? parseMessage(raw) : { headers: parseHeaders(splitMessage(raw).head) };
  const s = summarize(parsed.headers);
  const internal = items.INTERNALDATE ? new Date(items.INTERNALDATE) : undefined;
  const mail = {
    uid: Number(items.UID),
    mailbox,
    ...s,
    date: s.date ?? (internal && !Number.isNaN(internal.getTime()) ? internal : undefined),
    unread: !flags.includes('\\Seen'),
    flags,
  };
  if (full) {
    mail.text = bodyText(parsed);
    mail.html = parsed.html || undefined;
    mail.attachments = parsed.attachments;
    mail.headers = Object.fromEntries(parsed.headers);
  }
  return mail;
}

const addrs = (list) => (list?.length ? list.map(formatAddress).join(', ') : undefined);

// date 는 RFC3339, from 은 "이름 <주소>", unread 는 안 읽은 메일에만 true.
export const slimMail = (m) => ({
  uid: m.uid,
  date: m.date && rfc3339(m.date),
  from: addrs(m.from),
  subject: m.subject,
  unread: m.unread || undefined,
  mailbox: m.mailbox,
});

export const slimMessage = (m) => ({
  ...slimMail(m),
  to: addrs(m.to),
  cc: addrs(m.cc),
  text: m.text,
  attachments: m.attachments?.length ? m.attachments.map(({ name, size }) => ({ name, size })) : undefined,
});

const rawMessage = (m) => ({ ...m, date: m.date && rfc3339(m.date) });

export function sizeText(n) {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}

// 한 줄 요약: "14:30 홍길동: 회의 자료 안읽음 #123". 토큰을 아끼려고 군더더기를 뺐다.
export function mailLine(m, { showId = false } = {}) {
  const who = m.from?.[0] ? m.from[0].name || m.from[0].address : '(보낸 사람 없음)';
  let s = `${m.date ? hm(m.date) : '--:--'} ${who}: ${m.subject || '(제목 없음)'}`;
  if (m.unread) s += ' 안읽음';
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
  const name = currentAccount();
  if (opts.logout) {
    await removeCredentials();
    out(`${name} 계정에서 로그아웃했습니다.`);
    return;
  }
  if (!process.stdin.isTTY) {
    throw new Error('터미널에서 실행해야 아이디와 비밀번호를 물을 수 있습니다. 스크립트에서는 환경변수 NAVER_MAIL_USER, NAVER_MAIL_PASSWORD 를 쓰세요.');
  }
  const user = opts.user || (await ask('네이버 아이디: '));
  if (!user) throw new Error('아이디를 넣어 주세요.');
  const password = await askHidden('비밀번호 (2단계 인증이면 애플리케이션 비밀번호): ');
  if (!password) throw new Error('비밀번호를 넣어 주세요.');
  const client = await imap.open();
  try {
    await client.login(user, password);
  } finally {
    await client.logout();
  }
  await saveCredentials({ user, password });
  out(`${name} 계정으로 로그인했습니다 (${user}).`);
  if (name === DEFAULT_ACCOUNT && process.env.NAVER_MAIL_USER) {
    console.error('naver-mail: 환경변수 NAVER_MAIL_USER, NAVER_MAIL_PASSWORD 가 있으면 저장한 정보보다 먼저 씁니다.');
  }
}

export async function cmdAccounts(_pos, opts) {
  const accounts = await listAccounts();
  const envUser = process.env.NAVER_MAIL_USER;
  if (envUser && process.env.NAVER_MAIL_PASSWORD) {
    const def = accounts.find((a) => a.name === DEFAULT_ACCOUNT);
    if (def) Object.assign(def, { user: envUser, env: true });
    else accounts.unshift({ name: DEFAULT_ACCOUNT, user: envUser, env: true });
  }
  if (opts.json) return json(accounts, opts);
  if (!accounts.length) return out('저장한 계정 없음. `naver-mail auth` 로 아이디와 비밀번호를 저장하세요.');
  for (const a of accounts) {
    const mark = a.name === currentAccount() ? '*' : '';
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
  const mailbox = opts.mailbox || DEFAULT_MAILBOX();
  const mails = await session(async (c) => {
    await c.examine(mailbox);
    const uids = (await c.search(opts.query)).slice(-limit);
    const items = await c.fetch(uids, `UID FLAGS INTERNALDATE BODY.PEEK[HEADER.FIELDS (${HEADER_FIELDS})]`);
    return items.map((it) => toMail(it, mailbox)).sort((a, b) => b.uid - a.uid);
  });
  if (opts.raw) return json(mails.map(rawMessage), opts);
  if (opts.json) return json(mails, opts, slimMail);
  for (const line of listLines(mails, { showId: opts.ids })) out(line);
}

export async function cmdShow([uid], opts) {
  if (!uid || !/^\d+$/.test(uid)) throw new Error('사용법: naver-mail show <uid> [-m <메일함>] (uid는 list --ids 로 확인)');
  const mailbox = opts.mailbox || DEFAULT_MAILBOX();
  const [mail] = await session(async (c) => {
    await c.examine(mailbox);
    const items = await c.fetch([Number(uid)], 'UID FLAGS INTERNALDATE BODY.PEEK[]');
    return items.filter((it) => Number(it.UID) === Number(uid)).map((it) => toMail(it, mailbox, { full: true }));
  });
  if (!mail) throw new Error(`메일을 찾지 못했습니다: ${uid} (메일함 ${mailbox}). uid는 메일함마다 다르니 -m 을 확인하세요.`);
  if (opts.raw) return json(rawMessage(mail), opts);
  if (opts.json) return json(mail, opts, slimMessage);
  for (const line of messageLines(mail)) out(line);
}
