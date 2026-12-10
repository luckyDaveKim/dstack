// 읽기 전용 IMAP 클라이언트. 메일함은 EXAMINE 으로 열고 본문은 BODY.PEEK 로 읽어서
// 서버의 메일, 플래그(읽음 표시 등)를 바꾸지 않는다. 그 밖의 명령은 보내기 전에 막는다.
import { connect as tlsConnect } from 'node:tls';

export const HOST = 'imap.naver.com';
export const PORT = 993;
const TIMEOUT = 30_000;

// 보낼 수 있는 명령. STORE, COPY, MOVE, EXPUNGE, APPEND, SELECT, DELETE 등은 여기 없어서 보낼 수 없다.
const ALLOWED = new Set(['CAPABILITY', 'NOOP', 'LOGIN', 'LOGOUT', 'LIST', 'EXAMINE', 'UID SEARCH', 'UID FETCH']);

export function assertReadOnly(verb) {
  if (!ALLOWED.has(verb)) throw new Error(`읽기 전용이라 보낼 수 없는 IMAP 명령입니다: ${verb}`);
}

// FETCH 항목도 확인한다. BODY[...] 는 읽으면서 \Seen 을 붙이므로 BODY.PEEK[...] 만 쓴다.
export function assertPeek(items) {
  if (/\b(BODY|RFC822(\.TEXT)?)(\[|\s|\)|$)/i.test(items.replace(/BODY\.PEEK\[/gi, '').replace(/RFC822\.SIZE/gi, ''))) {
    throw new Error(`읽음 표시가 바뀌는 FETCH 항목은 쓸 수 없습니다: ${items}`);
  }
}

// ---------- 메일함 이름 (modified UTF-7, RFC 3501 5.1.3) ----------

export function encodeMailbox(name) {
  return name.replace(/&|[^\x20-\x7e]+/g, (s) => {
    if (s === '&') return '&-';
    const buf = Buffer.from(s, 'utf16le').swap16();
    return `&${buf.toString('base64').replace(/=+$/, '').replace(/\//g, ',')}-`;
  });
}

export function decodeMailbox(name) {
  return name.replace(/&([^-]*)-/g, (_, b64) => {
    if (!b64) return '&';
    return Buffer.from(b64.replace(/,/g, '/'), 'base64').swap16().toString('utf16le');
  });
}

// ---------- 날짜 ----------

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// SEARCH SINCE 에 쓰는 날짜 (d-Mon-yyyy, 로컬 날짜)
export const searchDate = (d) => `${d.getDate()}-${MONTHS[d.getMonth()]}-${d.getFullYear()}`;

// INTERNALDATE "01-Dec-2026 14:30:00 +0900" → Date. 못 읽으면 undefined.
export function parseInternalDate(s) {
  const m = String(s ?? '').trim().match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4}) (\d{2}):(\d{2}):(\d{2}) ([+-])(\d{2})(\d{2})$/);
  if (!m) return undefined;
  const mon = MONTHS.findIndex((x) => x.toLowerCase() === m[2].toLowerCase());
  if (mon < 0) return undefined;
  const off = (m[7] === '-' ? -1 : 1) * (Number(m[8]) * 60 + Number(m[9]));
  return new Date(Date.UTC(Number(m[3]), mon, Number(m[1]), Number(m[4]), Number(m[5]), Number(m[6])) - off * 60_000);
}

// ---------- 응답 해석 ----------

/**
 * 버퍼 맨 앞에서 응답 하나를 떼어 낸다. 줄 끝의 {n} 은 뒤따르는 n바이트 literal 이다.
 * 돌려주는 값: { chunks: [문자열, Buffer, 문자열, ...], rest }.
 * 아직 다 오지 않았으면 { need }: 버퍼가 need 바이트가 되기 전에는 다시 읽어도 소용없다.
 * 줄 끝(\r\n)을 기다릴 때는 { need: 지금 길이 + 1, line: true } 로, 새로 온 조각에 \n 이 있어야 한다.
 */
export function takeResponse(buf) {
  const chunks = [];
  let pos = 0;
  for (;;) {
    const eol = buf.indexOf('\r\n', pos);
    if (eol < 0) return { need: buf.length + 1, line: true };
    const line = buf.subarray(pos, eol).toString('utf8');
    const m = line.match(/\{(\d+)\+?\}$/);
    if (!m) {
      chunks.push(line);
      return { chunks, rest: buf.subarray(eol + 2) };
    }
    const size = Number(m[1]);
    const start = eol + 2;
    if (buf.length < start + size) return { need: start + size };
    chunks.push(line.slice(0, -m[0].length));
    chunks.push(Buffer.from(buf.subarray(start, start + size)));
    pos = start + size;
  }
}

/**
 * 응답 조각을 토큰으로 바꾼다: 문자열(atom, quoted), Buffer(literal), null(NIL), 배열(괄호).
 * "BODY[HEADER.FIELDS (FROM)]" 처럼 대괄호 안의 공백과 괄호는 atom 의 일부로 본다.
 */
export function tokenize(chunks) {
  const root = [];
  const stack = [root];
  const top = () => stack[stack.length - 1];
  for (const chunk of chunks) {
    if (Buffer.isBuffer(chunk)) {
      top().push(chunk);
      continue;
    }
    let i = 0;
    while (i < chunk.length) {
      const ch = chunk[i];
      if (ch === ' ') {
        i++;
      } else if (ch === '(') {
        const list = [];
        top().push(list);
        stack.push(list);
        i++;
      } else if (ch === ')') {
        if (stack.length > 1) stack.pop();
        i++;
      } else if (ch === '"') {
        let s = '';
        i++;
        while (i < chunk.length && chunk[i] !== '"') {
          if (chunk[i] === '\\') i++;
          s += chunk[i++] ?? '';
        }
        i++;
        top().push(s);
      } else {
        let s = '';
        let depth = 0;
        while (i < chunk.length) {
          const c = chunk[i];
          if (c === '[') depth++;
          else if (c === ']') depth--;
          else if (depth <= 0 && (c === ' ' || c === '(' || c === ')')) break;
          s += c;
          i++;
        }
        top().push(s.toUpperCase() === 'NIL' ? null : s);
      }
    }
  }
  return root;
}

// 보낼 문자열. 짧은 ASCII 는 quoted, 나머지(한글, 줄바꿈 등)는 literal 로 보낸다.
export function str(value) {
  const s = String(value);
  if (/^[\x20-\x7e]*$/.test(s) && s.length < 1000) return `"${s.replace(/[\\"]/g, '\\$&')}"`;
  return { literal: Buffer.from(s, 'utf8') };
}

const asText = (v) => (Buffer.isBuffer(v) ? v.toString('utf8') : v ?? '');

// "* 3 FETCH (UID 5 FLAGS (\Seen) ...)" 의 괄호 안을 { UID: '5', FLAGS: [...] } 로.
export function fetchItems(tokens) {
  const list = tokens[3] ?? [];
  const items = {};
  for (let i = 0; i + 1 < list.length; i += 2) items[String(list[i]).toUpperCase()] = list[i + 1];
  return items;
}

// ("CHARSET" "utf-8" "NAME" "a.txt") → { charset: 'utf-8', name: 'a.txt' }. 키는 소문자, 값은 아직 decodeWords 전이다.
const paramPairs = (list) => {
  const params = {};
  if (!Array.isArray(list)) return params;
  for (let i = 0; i + 1 < list.length; i += 2) params[asText(list[i]).toLowerCase()] = asText(list[i + 1]);
  return params;
};

// ("ATTACHMENT" ("FILENAME" "a.pdf")) → { value: 'attachment', params: { filename: 'a.pdf' } }
const dispositionOf = (v) =>
  (Array.isArray(v) && typeof v[0] === 'string'
    ? { value: v[0].toLowerCase(), params: paramPairs(v[1]) }
    : { value: '', params: {} });

/**
 * BODYSTRUCTURE 토큰(RFC 3501 7.4.2) → 파트 트리.
 * { type: 'text/plain', params, disposition, encoding, size, section, children }
 * section 은 BODY.PEEK[...] 에 넣을 파트 번호("1", "2.1")다. multipart 가 아닌 메일 자체는 'TEXT'.
 * multipart 는 children 만 있고, message/rfc822 는 안을 열지 않고 한 덩어리로 본다.
 */
export function parseBodyStructure(node, section = '') {
  if (!Array.isArray(node)) return null;
  if (Array.isArray(node[0])) {
    const children = [];
    let i = 0;
    for (; Array.isArray(node[i]); i++) children.push(parseBodyStructure(node[i], section ? `${section}.${i + 1}` : String(i + 1)));
    return {
      type: `multipart/${asText(node[i]).toLowerCase()}`,
      params: paramPairs(node[i + 1]),
      disposition: dispositionOf(node[i + 2]),
      section: section || 'TEXT',
      children,
    };
  }
  const type = `${asText(node[0])}/${asText(node[1])}`.toLowerCase();
  // 기본 칸 7개 뒤에 text 는 줄 수, message/rfc822 는 envelope, 안 메일 구조, 줄 수가 오고, 그다음이 MD5, disposition 이다.
  const ext = type === 'message/rfc822' ? 10 : type.startsWith('text/') ? 8 : 7;
  return {
    type,
    params: paramPairs(node[2]),
    disposition: dispositionOf(node[ext + 1]),
    encoding: asText(node[5]).toLowerCase(),
    size: Number(asText(node[6])) || 0,
    section: section || 'TEXT',
  };
}

// ---------- 클라이언트 ----------

export class Imap {
  constructor(socket) {
    this.socket = socket;
    // 받았지만 아직 응답 하나가 되지 않은 조각. 큰 literal 을 조각마다 이어 붙이면 복사가 제곱으로 늘어서,
    // takeResponse 가 알려 준 길이(need)가 찰 때까지 모아만 둔다.
    this.pending = [];
    this.pendingLength = 0;
    this.need = 0;
    this.needLine = false;
    this.seq = 0;
    this.current = null; // 지금 응답을 기다리는 명령
    this.closed = false;
    this.greeting = new Promise((resolve, reject) => {
      this.onGreeting = { resolve, reject };
    });
    socket.on('data', (d) => this.onData(d));
    socket.on('error', (e) => this.fail(e));
    socket.on('close', () => this.fail(new Error('IMAP 연결이 끊겼습니다.')));
    socket.setTimeout?.(TIMEOUT, () => {
      this.fail(new Error(`IMAP 서버가 ${TIMEOUT / 1000}초 동안 응답하지 않습니다.`));
      socket.destroy();
    });
  }

  fail(err) {
    if (this.closed) return;
    this.closed = true;
    this.onGreeting?.reject(err);
    this.onGreeting = null;
    this.current?.reject(err);
    this.current = null;
  }

  onData(data) {
    this.pending.push(data);
    this.pendingLength += data.length;
    if (this.pendingLength < this.need) return;
    if (this.needLine && !data.includes(10)) return; // \n 이 없으면 \r\n 도 생기지 않는다.
    let buf = this.pending.length === 1 ? this.pending[0] : Buffer.concat(this.pending, this.pendingLength);
    for (;;) {
      const r = takeResponse(buf);
      if (r.need) {
        this.pending = buf.length ? [buf] : [];
        this.pendingLength = buf.length;
        this.need = r.need;
        this.needLine = Boolean(r.line);
        return;
      }
      buf = r.rest;
      this.onResponse(r.chunks);
    }
  }

  onResponse(chunks) {
    const first = typeof chunks[0] === 'string' ? chunks[0] : '';
    if (this.onGreeting) {
      const g = this.onGreeting;
      this.onGreeting = null;
      if (/^\* (OK|PREAUTH)/i.test(first)) g.resolve(first);
      else g.reject(new Error(`IMAP 서버가 접속을 받지 않았습니다: ${first}`));
      return;
    }
    const cur = this.current;
    if (!cur) return;
    if (first.startsWith('+')) {
      cur.onContinue?.();
      return;
    }
    if (first.startsWith('* ')) {
      cur.untagged.push(chunks);
      return;
    }
    if (first.startsWith(`${cur.tag} `)) {
      this.current = null;
      const [, status, text = ''] = first.match(/^\S+ (\S+) ?(.*)$/) ?? [];
      if (status?.toUpperCase() === 'OK') cur.resolve({ untagged: cur.untagged, text });
      else {
        const err = new Error(text || status);
        err.imapStatus = status?.toUpperCase();
        cur.reject(err);
      }
    }
  }

  /**
   * 명령을 보내고 tagged 응답까지 기다린다. parts 는 문자열 또는 { literal: Buffer }.
   * 돌려주는 값: { untagged: [응답 조각 배열], text }
   */
  async command(verb, ...parts) {
    assertReadOnly(verb);
    if (this.closed) throw new Error('IMAP 연결이 닫혀 있습니다.');
    if (this.current) throw new Error('IMAP 명령은 한 번에 하나만 보낼 수 있습니다.');
    const tag = `A${++this.seq}`;
    // literal 앞에서 끊어 보내고, 서버의 "+" 를 받은 뒤 literal 을 보낸다.
    const segments = [[`${tag} ${verb}`]];
    for (const p of parts) {
      if (typeof p === 'string') segments.at(-1).push(p);
      else {
        segments.at(-1).push(`{${p.literal.length}}`);
        segments.push(p.literal, []);
      }
    }
    return new Promise((resolve, reject) => {
      const cur = { tag, untagged: [], resolve, reject };
      this.current = cur;
      let i = 0;
      const sendNext = () => {
        while (i < segments.length) {
          const seg = segments[i++];
          if (Buffer.isBuffer(seg)) {
            this.socket.write(seg);
            continue;
          }
          // literal 바로 뒤 조각은 공백으로 이어 붙인다.
          const text = (i > 1 && seg.length ? ' ' : '') + seg.join(' ');
          const waits = i < segments.length;
          // 뒤에 literal 이 오면 서버의 "+" 를 기다린다. 응답이 바로 올 수 있으니 쓰기 전에 걸어 둔다.
          if (waits) {
            cur.onContinue = () => {
              cur.onContinue = null;
              sendNext();
            };
          }
          this.socket.write(`${text}\r\n`);
          if (waits) return;
        }
      };
      sendNext();
    });
  }

  async login(user, password) {
    try {
      await this.command('LOGIN', str(user), str(password));
    } catch (e) {
      if (e.imapStatus !== 'NO' && e.imapStatus !== 'BAD') throw e;
      throw new Error(
        `네이버 메일 로그인 실패: ${e.message}\n` +
        '- 아이디와 비밀번호를 확인하세요. 2단계 인증을 쓰면 애플리케이션 비밀번호를 넣어야 합니다.\n' +
        '- 네이버 메일 > 환경설정 > POP3/IMAP 설정에서 IMAP/SMTP 사용을 "사용함"으로 켜 두어야 합니다.',
      );
    }
  }

  // [{ name, flags, delimiter }]
  async listMailboxes() {
    const { untagged } = await this.command('LIST', '""', '"*"');
    return untagged
      .map(tokenize)
      .filter((t) => String(t[1]).toUpperCase() === 'LIST')
      .map((t) => ({ flags: (t[2] ?? []).map(String), delimiter: t[3], name: decodeMailbox(asText(t[4])) }));
  }

  // 읽기 전용으로 연다. 돌려주는 값: { exists, uidValidity }
  // uidValidity 는 문자열. 서버가 알려 주지 않으면 undefined.
  async examine(name) {
    try {
      const { untagged } = await this.command('EXAMINE', str(encodeMailbox(name)));
      const lines = untagged.map((c) => String(c[0]));
      const exists = lines.map((l) => l.match(/^\* (\d+) EXISTS/i)?.[1]).find(Boolean);
      const uidValidity = lines.map((l) => l.match(/\[UIDVALIDITY (\d+)\]/i)?.[1]).find(Boolean);
      return { exists: Number(exists ?? 0), uidValidity };
    } catch (e) {
      if (e.imapStatus !== 'NO') throw e;
      throw new Error(`메일함을 열지 못했습니다: "${name}" (${e.message}). naver-mail mailboxes 로 이름을 확인하세요.`);
    }
  }

  // UID 목록 (오름차순). query 가 있으면 제목이나 보낸 사람에서 찾는다.
  // since(Date) 가 있으면 그 무렵 이후 메일만. SINCE 는 날짜 단위이고 서버 시간대를 따르므로
  // 하루 넉넉히 잡는다. 정확한 시각은 부르는 쪽이 INTERNALDATE 로 다시 거른다.
  async search(query, { since } = {}) {
    const criteria = [
      ...(since ? ['SINCE', searchDate(new Date(since.getTime() - 86_400_000))] : []),
      ...(query ? ['OR', 'SUBJECT', str(query), 'FROM', str(query)] : []),
    ];
    if (!criteria.length) criteria.push('ALL');
    const charset = query && !/^[\x20-\x7e]*$/.test(query) ? ['CHARSET', 'UTF-8'] : [];
    const { untagged } = await this.command('UID SEARCH', ...charset, ...criteria);
    const uids = [];
    for (const c of untagged) {
      const m = String(c[0]).match(/^\* SEARCH\b(.*)$/i);
      if (m) uids.push(...m[1].trim().split(/\s+/).filter(Boolean).map(Number));
    }
    return uids.sort((a, b) => a - b);
  }

  // UID 마다 { UID, FLAGS, ... } 를 돌려준다.
  async fetch(uids, items) {
    if (!uids.length) return [];
    assertPeek(items);
    const { untagged } = await this.command('UID FETCH', uids.join(','), `(${items})`);
    return untagged
      .map(tokenize)
      .filter((t) => String(t[2]).toUpperCase() === 'FETCH')
      .map(fetchItems)
      .filter((it) => it.UID !== undefined);
  }

  async logout() {
    if (this.closed) return;
    try {
      await this.command('LOGOUT');
    } catch {
      // 끝낼 때 생긴 오류는 무시한다.
    } finally {
      this.closed = true;
      this.socket.end?.();
    }
  }
}

let connector = ({ host = HOST, port = PORT } = {}) =>
  new Promise((resolve, reject) => {
    const socket = tlsConnect({ host, port, servername: host }, () => resolve(socket));
    socket.once('error', reject);
  });

// 테스트에서 가짜 서버를 끼우려고 둔다.
export function setConnector(fn) {
  connector = fn;
}

export async function open() {
  const socket = await connector().catch((e) => {
    throw new Error(`${HOST}:${PORT} 에 접속하지 못했습니다: ${e.message}`);
  });
  const client = new Imap(socket);
  await client.greeting;
  return client;
}
