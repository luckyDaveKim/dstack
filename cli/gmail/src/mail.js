// Gmail API 메시지(payload)에서 헤더, 본문, 첨부를 꺼낸다.
const pad = (n) => String(n).padStart(2, '0');

export const header = (msg, name) =>
  msg.payload?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value;

export const isUnread = (msg) => Boolean(msg.labelIds?.includes('UNREAD'));

// 메일을 받은 시각. Date 헤더는 보낸 쪽이 쓴 값이라 Gmail이 기록한 internalDate를 쓴다.
export const receivedAt = (msg) => new Date(Number(msg.internalDate));

// 로컬 시간대 RFC3339: "2026-12-01T14:30:00+09:00"
export function rfc3339(d) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` +
    `T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}` +
    `${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`
  );
}

// "12-01 14:30", 올해가 아니면 "2025-12-01 14:30"
export function whenText(d, now = new Date()) {
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return `${d.getFullYear() === now.getFullYear() ? date.slice(5) : date} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// 주소 목록을 쉼표로 나눈다. 따옴표나 <> 안의 쉼표는 나누지 않는다.
export function splitAddresses(s) {
  if (!s) return [];
  const list = [];
  let cur = '';
  let quoted = false;
  let angle = false;
  for (const ch of s) {
    if (ch === '"') quoted = !quoted;
    else if (ch === '<' && !quoted) angle = true;
    else if (ch === '>' && !quoted) angle = false;
    if (ch === ',' && !quoted && !angle) {
      if (cur.trim()) list.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) list.push(cur.trim());
  return list;
}

// "\"홍길동\" <hong@example.com>" → { name: '홍길동', email: 'hong@example.com' }
export function parseAddress(s) {
  const m = s.match(/^(.*?)\s*<([^>]*)>\s*$/);
  if (!m) return { name: '', email: s.trim() };
  return { name: m[1].trim().replace(/^"(.*)"$/, '$1').replace(/\\(.)/g, '$1'), email: m[2].trim() };
}

// 목록에 찍을 보낸 사람: 이름이 있으면 이름, 없으면 이메일
export function senderName(from) {
  const [first] = splitAddresses(from);
  if (!first) return '(보낸 사람 없음)';
  const { name, email } = parseAddress(first);
  return name || email;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

export function decodeEntities(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      return Number.isFinite(code) && code <= 0x10ffff ? String.fromCodePoint(code) : all;
    }
    return ENTITIES[e.toLowerCase()] ?? all;
  });
}

// HTML 본문을 읽을 수 있는 글자로 바꾼다. 줄바꿈 정도만 살린다.
export function htmlToText(html) {
  const text = html
    .replace(/<(script|style|head)[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6]|table|blockquote)\s*>/gi, '\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '');
  return tidy(decodeEntities(text).replace(/[ \t ]+/g, ' '));
}

// 줄 끝 공백을 지우고, 빈 줄이 여럿이면 하나로 줄인다.
export const tidy = (s) =>
  s.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n').trim();

// body.data(base64url)를 그 파트의 charset으로 읽는다. 모르는 charset이면 UTF-8로 읽는다.
export function decodeData(data, charset = 'utf-8') {
  const bytes = Buffer.from(data, 'base64url');
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

export function charsetOf(part) {
  const ct = part.headers?.find((h) => h.name.toLowerCase() === 'content-type')?.value ?? '';
  return ct.match(/charset\s*=\s*"?([^";\s]+)/i)?.[1] ?? 'utf-8';
}

function* walk(part) {
  if (!part) return;
  yield part;
  for (const p of part.parts ?? []) yield* walk(p);
}

const isAttachment = (p) => Boolean(p.filename);

// 본문으로 쓸 파트: text/plain이 있으면 그것, 없으면 text/html. 첨부로 붙은 파일은 뺀다.
export function findBodyPart(payload) {
  const parts = [...walk(payload)].filter((p) => !isAttachment(p));
  return parts.find((p) => p.mimeType === 'text/plain') ?? parts.find((p) => p.mimeType === 'text/html') ?? null;
}

// 본문 파트의 내용을 글자로. data는 base64url 문자열 (body.data 또는 첨부로 따로 받은 값).
export function bodyText(part, data) {
  if (!part || !data) return '';
  const text = decodeData(data, charsetOf(part));
  return part.mimeType === 'text/html' ? htmlToText(text) : tidy(text);
}

export const attachments = (payload) =>
  [...walk(payload)]
    .filter(isAttachment)
    .map((p) => ({ filename: p.filename, mimeType: p.mimeType, size: p.body?.size ?? 0 }));

export function sizeText(n) {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}
