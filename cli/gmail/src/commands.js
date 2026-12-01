import * as api from './api.js';
import { currentAccount, listAccounts, login, logout } from './auth.js';
import {
  attachments, bodyText, decodeEntities, findBodyPart, header, isUnread, receivedAt, rfc3339, senderName,
  sizeText, whenText,
} from './mail.js';

export const DEFAULT_MAX = 20;

const out = (s = '') => process.stdout.write(s + '\n');
// --json 은 필요한 필드만 한 줄로, --raw 는 API 응답을 그대로 찍는다.
const json = (v, opts, slim) =>
  out(opts.raw ? JSON.stringify(v, null, 2) : JSON.stringify(slim ? (Array.isArray(v) ? v.map(slim) : slim(v)) : v));

// date 는 받은 시각 (로컬 RFC3339), unread 는 안 읽은 메일에만 true.
export const slimMessage = (m) => ({
  id: m.id,
  threadId: m.threadId,
  date: rfc3339(receivedAt(m)),
  from: header(m, 'From'),
  subject: header(m, 'Subject'),
  snippet: m.snippet ? decodeEntities(m.snippet) : undefined,
  unread: isUnread(m) || undefined,
});

// show 용: 목록 필드에 받는 사람, 라벨, 첨부, 본문을 더한다. snippet 은 본문과 겹쳐서 뺀다.
export const slimFullMessage = (m) => {
  const files = attachments(m.payload);
  return {
    ...slimMessage(m),
    snippet: undefined,
    to: header(m, 'To'),
    cc: header(m, 'Cc'),
    labels: m.labelIds,
    attachments: files.length ? files : undefined,
    body: m._body,
  };
};

// 한 줄 요약: "12-01 14:30 홍길동: 회의 안건 안읽음 #id". 토큰을 아끼려고 군더더기를 뺐다.
export function messageLine(m, { showId = false, now = new Date() } = {}) {
  let s = `${whenText(receivedAt(m), now)} ${senderName(header(m, 'From'))}: ${header(m, 'Subject') || '(제목 없음)'}`;
  if (isUnread(m)) s += ' 안읽음';
  if (showId) s += ` #${m.id}`;
  return s;
}

export function parseMax(v) {
  if (v === undefined) return DEFAULT_MAX;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--max 는 1 이상의 정수여야 합니다: ${v}`);
  return n;
}

// 본문 파트를 찾아 글자로 바꾼다. 큰 본문은 attachmentId 로 따로 받아야 한다.
async function loadBody(m) {
  const part = findBodyPart(m.payload);
  if (!part) return '';
  let data = part.body?.data;
  if (!data && part.body?.attachmentId) data = (await api.getAttachment(m.id, part.body.attachmentId)).data;
  return bodyText(part, data);
}

export function printMessage(m, { now = new Date() } = {}) {
  out(header(m, 'Subject') || '(제목 없음)');
  out(`보낸 사람: ${header(m, 'From') ?? ''}`);
  const to = header(m, 'To');
  if (to) out(`받는 사람: ${to}`);
  const cc = header(m, 'Cc');
  if (cc) out(`참조: ${cc}`);
  out(`날짜: ${whenText(receivedAt(m), now)}${isUnread(m) ? ' 안읽음' : ''}`);
  const files = attachments(m.payload);
  if (files.length) out(`첨부: ${files.map((f) => `${f.filename} (${sizeText(f.size)})`).join(', ')}`);
  out(`#${m.id}`);
  out();
  out(m._body || '(본문 없음)');
}

// ---------- 명령 ----------

export async function cmdAuth(_pos, opts) {
  const name = currentAccount();
  if (opts.logout) {
    await logout();
    out(`${name} 계정에서 로그아웃했습니다.`);
    return;
  }
  await login({ credentials: opts.credentials });
  const me = (await listAccounts()).find((a) => a.name === name);
  out(`${name} 계정으로 로그인했습니다${me?.email ? ` (${me.email})` : ''}.`);
}

export async function cmdAccounts(_pos, opts) {
  const accounts = await listAccounts();
  if (opts.json) return json(accounts, opts);
  if (!accounts.length) return out('로그인한 계정 없음. `gmail auth` 로 로그인하세요.');
  for (const a of accounts) {
    const mark = a.name === currentAccount() ? '*' : '';
    out(`${mark}${a.name}${a.email ? ` ${a.email}` : ''}`);
  }
}

export async function cmdList(pos, opts) {
  const q = [...pos, opts.query].filter(Boolean).join(' ');
  const ids = await api.listMessageIds({ q, max: parseMax(opts.max) });
  const messages = await api.mapLimit(ids, 10, ({ id }) => api.getMessageMeta(id));
  if (opts.json) return json(messages, opts, slimMessage);
  if (!messages.length) return out('메일 없음');
  for (const m of messages) out(messageLine(m, { showId: opts.ids }));
}

export async function cmdShow([id], opts) {
  if (!id) throw new Error('사용법: gmail show <id>');
  const m = await api.getMessage(id.replace(/^#/, ''));
  if (opts.raw) return json(m, opts);
  m._body = await loadBody(m);
  if (opts.json) return json(m, opts, slimFullMessage);
  printMessage(m);
}
