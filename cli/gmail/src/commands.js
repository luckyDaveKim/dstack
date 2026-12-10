import * as api from './api.js';
import { listAccounts, login, logout, scopeNames, setDefaultAccount } from './auth.js';
import {
  attachments, bodyText, decodeEntities, findBodyPart, header, isUnread, receivedAt, rfc3339, senderName,
  sizeText, splitAddresses, whenText,
} from './mail.js';
import { addressList, buildMessage, toRaw } from './mime.js';
import { parseSince } from './since.js';
import { safeJson, safeText } from './terminal.js';
import { requireWriteScope } from './write-scope.js';

export const DEFAULT_MAX = 20;

// 본문 같은 긴 값은 인자 대신 표준 입력으로만 받는다 (긴 인자를 받으면 죽는 환경이 있다).
async function readStdin() {
  if (process.stdin.isTTY) {
    throw new Error('본문은 표준 입력으로 주세요. 예: echo "본문" | gmail send --to <주소> --subject <제목>\n' +
      '본문이 없으면 < /dev/null 을 붙이세요.');
  }
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString('utf8');
}

// 테스트가 출력과 표준 입력을 바꿔 넣을 수 있게 한 곳으로 모은다.
export const io = { write: (s) => process.stdout.write(s), readStdin };
// 제목, 보낸 사람, 본문은 보낸 사람이 정하므로 찍는 곳 하나에서 제어 문자를 거른다 (terminal.js).
const out = (s = '') => io.write(safeText(s) + '\n');
// --json 은 필요한 필드만 한 줄로, --raw 는 API 응답을 그대로 찍는다. 값은 그대로 두고 표기만 바꾼다.
const json = (v, opts, slim) => io.write(safeJson(
  opts.raw ? JSON.stringify(v, null, 2) : JSON.stringify(slim ? (Array.isArray(v) ? v.map(slim) : slim(v)) : v),
) + '\n');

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

// list --body 용: 목록 필드에 받는 사람, 참조, 본문(text)을 더한다.
export const slimBodyMessage = (m) => ({
  ...slimMessage(m),
  to: header(m, 'To'),
  cc: header(m, 'Cc'),
  text: m._body,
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
    text: m._body,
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

// -l 값을 labelIds로. 안 주거나 all이면 라벨로 거르지 않는다 (0.1.0과 같이 스팸, 휴지통만 빠진다).
export async function resolveLabel(input, listLabels = api.listLabels) {
  if (!input || input.toLowerCase() === 'all') return undefined;
  if (input.toUpperCase() === 'INBOX') return ['INBOX'];
  const labels = await listLabels();
  const lower = input.toLowerCase();
  const hit =
    labels.find((l) => l.id === input) ??
    labels.find((l) => l.id.toLowerCase() === lower) ??
    labels.find((l) => l.name.toLowerCase() === lower);
  if (!hit) {
    const names = labels.map((l) => l.name).sort().join(', ');
    throw new Error(`라벨을 찾지 못했습니다: "${input}"\n있는 라벨: ${names}`);
  }
  return [hit.id];
}

// 검색어에 since를 after:<초>로 붙인다. 받아 온 뒤 internalDate로 한 번 더 거른다.
export function buildQuery(words, since) {
  const parts = words ? [words] : [];
  if (since) parts.push(`after:${Math.floor(since.getTime() / 1000)}`);
  return parts.join(' ');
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
    (me.isDefault ? '기본 계정입니다.' : `기본 계정으로 쓰려면 \`gmail accounts --set-default ${me.name}\` 를 실행하세요.`));
}

export async function cmdAccounts(_pos, opts) {
  const def = opts['set-default'];
  if (def) {
    await setDefaultAccount(def);
    return out(`기본 계정을 ${def} 로 바꿨습니다.`);
  }
  const accounts = await listAccounts();
  if (opts.json) return json(accounts, opts);
  if (!accounts.length) return out('로그인한 계정 없음. `gmail auth` 로 로그인하세요.');
  for (const a of accounts) {
    const mark = a.default ? '*' : '';
    const lack = a.missing?.length ? ` 권한 부족: ${scopeNames(a.missing)}` : '';
    out(`${mark}${a.name}${a.email ? ` ${a.email}` : ''}${lack}`);
  }
}

// 라벨 목록. 시스템 라벨(INBOX, SENT 등)을 먼저, 내가 만든 라벨을 뒤에 둔다. 각각 이름순.
export const slimLabel = (l) => ({ id: l.id, name: l.name, type: l.type === 'user' ? 'user' : 'system' });

export function sortLabels(labels) {
  const rank = (l) => (slimLabel(l).type === 'system' ? 0 : 1);
  return [...labels].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

export async function cmdLabels(pos, opts) {
  if (pos.length) throw new Error('사용법: gmail labels [--json]');
  const labels = sortLabels(await api.listLabels());
  if (opts.json) return json(labels, opts, slimLabel);
  const names = (type) => labels.filter((l) => slimLabel(l).type === type).map((l) => l.name).join(', ');
  out(`시스템: ${names('system') || '없음'}`);
  out(`내 라벨: ${names('user') || '없음'}`);
}

export async function cmdList(pos, opts) {
  const max = parseMax(opts.max);
  const since = opts.since ? parseSince(opts.since) : undefined;
  const labelIds = await resolveLabel(opts.label);
  const q = buildQuery([...pos, opts.query].filter(Boolean).join(' '), since);
  const ids = await api.listMessageIds({ q, labelIds, max });
  const get = opts.body
    ? async ({ id }) => {
      const m = await api.getMessage(id);
      if (!opts.raw) m._body = await loadBody(m);
      return m;
    }
    : ({ id }) => api.getMessageMeta(id);
  const messages = (await api.mapLimit(ids, 10, get))
    .filter((m) => !since || Number(m.internalDate) >= since.getTime());
  if (opts.json) return json(messages, opts, opts.body ? slimBodyMessage : slimMessage);
  if (!messages.length) return out('메일 없음');
  for (const m of messages) {
    out(messageLine(m, { showId: opts.ids }));
    if (opts.body) out((m._body || '(본문 없음)') + '\n');
  }
}

export async function cmdShow([id], opts) {
  if (!id) throw new Error('사용법: gmail show <id>');
  const m = await api.getMessage(id.replace(/^#/, ''));
  if (opts.raw) return json(m, opts);
  m._body = await loadBody(m);
  if (opts.json) return json(m, opts, slimFullMessage);
  printMessage(m);
}

// ---------- 쓰기 명령 ----------

const cleanId = (id) => id.replace(/^#/, '');

function oneId(pos, usage) {
  if (pos.length !== 1) throw new Error(`사용법: ${usage}`);
  return cleanId(pos[0]);
}

const SEND_USAGE = 'gmail send --to <주소> [--cc <주소>] --subject <제목> --yes < 본문';
const DRAFT_CREATE_USAGE = 'gmail draft create --to <주소> [--cc <주소>] --subject <제목> < 본문';
const DRAFT_SEND_USAGE = 'gmail draft send <id> --yes';
const LABEL_USAGE = 'gmail label add|remove <id> <라벨>';

// --to, --cc, --subject 와 표준 입력의 본문으로 보낼 메일을 만든다. 주소가 틀리면 여기서 멈춘다.
async function composeMail(opts, usage) {
  const to = addressList(opts.to);
  if (!to.length) throw new Error(`받는 사람(--to)을 주세요.\n사용법: ${usage}`);
  if (opts.subject === undefined) throw new Error(`제목(--subject)을 주세요.\n사용법: ${usage}`);
  const cc = addressList(opts.cc);
  const body = await io.readStdin();
  const raw = toRaw(buildMessage({ to, cc, subject: opts.subject, body }));
  return { to, cc, subject: opts.subject, text: body, raw };
}

function printPreview({ to, cc, subject, text }) {
  out(`받는 사람: ${to.join(', ')}`);
  if (cc.length) out(`참조: ${cc.join(', ')}`);
  out(`제목: ${subject || '(제목 없음)'}`);
  out();
  out(text.trimEnd() || '(본문 없음)');
  out();
}

// 보내지 않고 미리 보기만 할 때. --json 이면 sent: false 와 보낼 내용을 준다.
function preview(mail, opts, why) {
  const { to, cc, subject, text } = mail;
  if (opts.json) return json({ sent: false, dryRun: Boolean(opts['dry-run']) || undefined, to, cc, subject, text }, opts);
  printPreview(mail);
  out(why);
}

const notSentReason = (opts) =>
  opts['dry-run'] ? '--dry-run 이라 보내지 않았습니다.' : '미리 보기만 했습니다. 보내려면 --yes 를 붙이세요.';

export async function cmdSend(pos, opts) {
  if (pos.length) throw new Error(`본문은 인자 대신 표준 입력으로 주세요.\n사용법: ${SEND_USAGE}`);
  await requireWriteScope();
  const mail = await composeMail(opts, SEND_USAGE);
  if (opts['dry-run'] || !opts.yes) return preview(mail, opts, notSentReason(opts));
  const r = await api.sendMessage(mail.raw);
  if (opts.json) return json({ sent: true, id: r.id, threadId: r.threadId }, opts);
  out(`보냈습니다 #${r.id}`);
}

async function draftCreate(pos, opts) {
  if (pos.length) throw new Error(`본문은 인자 대신 표준 입력으로 주세요.\n사용법: ${DRAFT_CREATE_USAGE}`);
  await requireWriteScope();
  const mail = await composeMail(opts, DRAFT_CREATE_USAGE);
  if (opts['dry-run']) {
    if (opts.json) return json({ created: false, dryRun: true, to: mail.to, cc: mail.cc, subject: mail.subject, text: mail.text }, opts);
    printPreview(mail);
    return out('--dry-run 이라 임시 보관함에 넣지 않았습니다.');
  }
  const r = await api.createDraft(mail.raw);
  if (opts.json) return json({ created: true, draftId: r.id, id: r.message?.id, threadId: r.message?.threadId }, opts);
  out(`임시 보관함에 넣었습니다 #${r.id}`);
  out(`보내기: gmail draft send ${r.id} --yes`);
}

async function draftSend(pos, opts) {
  const id = oneId(pos, DRAFT_SEND_USAGE);
  await requireWriteScope();
  if (opts['dry-run'] || !opts.yes) {
    const d = await api.getDraft(id);
    const m = d.message ?? {};
    const mail = {
      to: splitHeader(m, 'To'), cc: splitHeader(m, 'Cc'), subject: header(m, 'Subject') ?? '', text: await loadBody(m),
    };
    return preview(mail, opts, notSentReason(opts));
  }
  const r = await api.sendDraft(id);
  if (opts.json) return json({ sent: true, id: r.id, threadId: r.threadId }, opts);
  out(`보냈습니다 #${r.id}`);
}

const splitHeader = (m, name) => splitAddresses(header(m, name));

export async function cmdDraft([sub, ...pos], opts) {
  if (sub === 'create') return draftCreate(pos, opts);
  if (sub === 'send') return draftSend(pos, opts);
  throw new Error(`사용법:\n  ${DRAFT_CREATE_USAGE}\n  ${DRAFT_SEND_USAGE}`);
}

// 라벨을 바꾸는 명령 공통. plan 은 --dry-run 때, done 은 바꾼 뒤 찍는다.
async function changeLabels(id, change, { plan, done }, opts) {
  if (opts['dry-run']) {
    if (opts.json) return json({ changed: false, dryRun: true, id, add: change.add ?? [], remove: change.remove ?? [] }, opts);
    return out(`--dry-run 이라 바꾸지 않았습니다: #${id} ${plan}`);
  }
  const r = await api.modifyLabels(id, change);
  if (opts.json) return json({ changed: true, id: r.id, labels: r.labelIds }, opts);
  out(`#${r.id ?? id} ${done}`);
}

export async function cmdLabel([action, ...pos], opts) {
  if (!['add', 'remove'].includes(action) || pos.length !== 2) throw new Error(`사용법: ${LABEL_USAGE}`);
  const [rawId, name] = pos;
  const id = cleanId(rawId);
  await requireWriteScope();
  if (name.toLowerCase() === 'all') throw new Error(`라벨 이름을 주세요.\n사용법: ${LABEL_USAGE}`);
  const [labelId] = await resolveLabel(name);
  return action === 'add'
    ? changeLabels(id, { add: [labelId] }, { plan: `라벨 ${name} 붙이기`, done: `라벨 ${name} 붙였습니다.` }, opts)
    : changeLabels(id, { remove: [labelId] }, { plan: `라벨 ${name} 떼기`, done: `라벨 ${name} 뗐습니다.` }, opts);
}

export async function cmdRead(pos, opts) {
  const id = oneId(pos, 'gmail read <id>');
  await requireWriteScope();
  return changeLabels(id, { remove: ['UNREAD'] }, { plan: '읽음으로 표시', done: '읽음으로 표시했습니다.' }, opts);
}

export async function cmdUnread(pos, opts) {
  const id = oneId(pos, 'gmail unread <id>');
  await requireWriteScope();
  return changeLabels(id, { add: ['UNREAD'] }, { plan: '안 읽음으로 표시', done: '안 읽음으로 표시했습니다.' }, opts);
}

export async function cmdArchive(pos, opts) {
  const id = oneId(pos, 'gmail archive <id>');
  await requireWriteScope();
  return changeLabels(id, { remove: ['INBOX'] },
    { plan: '보관 (받은편지함에서 빼기)', done: '보관했습니다 (받은편지함에서 뺌).' }, opts);
}

export async function cmdTrash(pos, opts) {
  const id = oneId(pos, 'gmail trash <id>');
  await requireWriteScope();
  if (opts['dry-run']) {
    if (opts.json) return json({ trashed: false, dryRun: true, id }, opts);
    return out(`--dry-run 이라 옮기지 않았습니다: #${id} 휴지통으로 옮기기`);
  }
  const r = await api.trashMessage(id);
  if (opts.json) return json({ trashed: true, id: r.id, labels: r.labelIds }, opts);
  out(`#${r.id ?? id} 휴지통으로 옮겼습니다.`);
}
