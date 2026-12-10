// 테스트용 가짜 IMAP 서버. 네트워크 없이 Duplex 스트림 하나로 클라이언트와 주고받는다.
import { Duplex } from 'node:stream';
import { parseInternalDate } from '../src/imap.js';
import { parseHeaders, splitMessage } from '../src/mime.js';

const crlf = (s) => s.replace(/\r?\n/g, '\r\n');

export const MESSAGES = {
  INBOX: [
    {
      uid: 3,
      flags: [],
      internal: '01-Dec-2026 14:30:00 +0900',
      raw: crlf(
        'From: =?UTF-8?B?7ZmN6ri464+Z?= <hong@naver.com>\n' +
        'To: me@naver.com\n' +
        'Subject: =?UTF-8?B?7ZqM7J2YIOyekOujjA==?=\n' +
        'Date: Tue, 1 Dec 2026 14:30:00 +0900 (KST)\n' +
        'Content-Type: text/plain; charset=utf-8\n' +
        'Content-Transfer-Encoding: base64\n' +
        '\n' +
        Buffer.from('안녕하세요.\n자료 보냅니다.').toString('base64') + '\n',
      ),
    },
    {
      uid: 2,
      flags: ['\\Seen'],
      internal: '30-Nov-2026 09:05:00 +0900',
      raw: crlf(
        'From: news@example.com\n' +
        'Subject: Weekly news\n' +
        'Date: Mon, 30 Nov 2026 09:05:00 +0900\n' +
        'Content-Type: text/html; charset=utf-8\n' +
        '\n' +
        '<p>Hello<br>world</p>\n',
      ),
    },
    {
      uid: 1,
      flags: ['\\Seen'],
      internal: '29-Nov-2026 08:00:00 +0900',
      raw: crlf(
        'From: old@example.com\n' +
        'Subject: old\n' +
        'Date: Sun, 29 Nov 2026 08:00:00 +0900\n' +
        '\n' +
        'old body\n',
      ),
    },
  ],
};

// 메일함마다 UIDVALIDITY 가 다르다.
export const UIDVALIDITY = { INBOX: '1700000000', '&xcW7NA-': '1700000099' };

function headerFields(raw) {
  return raw.slice(0, raw.indexOf('\r\n\r\n') + 4);
}

// LIST 에 답할 메일함 (플래그, 인코딩한 이름)
export const MAILBOXES = [
  ['\\HasNoChildren', 'INBOX'],
  ['\\HasNoChildren \\Sent', 'Sent Messages'],
  ['\\Noselect', '[Gmail]'],
  ['\\HasNoChildren', '&xcW7NA-'], // 업무
];

// ---------- 원문 → MIME 구조 (BODYSTRUCTURE, BODY[<section>] 에 답하려고) ----------

/**
 * "text/plain; name=\"=?UTF-8?B?...?=\"" → { value, params: [['NAME', '=?UTF-8?B?...?=']] }
 * 진짜 서버처럼 값은 풀지 않는다 (RFC 2047, RFC 2231 그대로). 따옴표만 벗긴다.
 */
function rawParams(s = '') {
  const parts = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted && ch === '\\') {
      cur += ch + (s[++i] ?? '');
      continue;
    }
    if (ch === '"') quoted = !quoted;
    if (ch === ';' && !quoted) {
      parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  parts.push(cur);
  const value = parts.shift().trim();
  const params = [];
  for (const p of parts) {
    const i = p.indexOf('=');
    if (i < 0) continue;
    let v = p.slice(i + 1).trim();
    if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1).replace(/\\(.)/g, '$1');
    params.push([p.slice(0, i).trim().toUpperCase(), v]);
  }
  return { value, params };
}

// 헤더와 본문으로 나눈다. 헤더 없이 빈 줄로 시작하는 파트도 있다.
function splitEntity(buf) {
  if (buf[0] === 0x0d && buf[1] === 0x0a) return { head: '', body: buf.subarray(2) };
  if (buf[0] === 0x0a) return { head: '', body: buf.subarray(1) };
  return splitMessage(buf);
}

// multipart 본문을 파트 바이트로 자른다. 파트 끝은 다음 경계 줄 앞의 CRLF 바로 앞이다.
function splitParts(body, boundary) {
  const text = body.toString('latin1'); // 한 바이트가 한 글자라 위치가 바이트 위치와 같다.
  const marker = `--${boundary}`;
  const parts = [];
  let pos = text.indexOf(marker);
  while (pos >= 0) {
    const start = text.indexOf('\n', pos);
    if (start < 0 || text.startsWith(`${marker}--`, pos)) break;
    const next = text.indexOf(`\n${marker}`, start);
    let end = next < 0 ? text.length : next;
    if (text[end - 1] === '\r') end--;
    parts.push(body.subarray(start + 1, Math.max(end, start + 1)));
    pos = next < 0 ? -1 : next + 1;
  }
  return parts;
}

/**
 * 엔티티(헤더 + 본문) 하나 → 노드.
 * { type, subtype, params, id, desc, enc, disposition, lang, loc, headers, head(빈 줄까지), body(인코딩된 그대로),
 *   full, parts(multipart), message(message/rfc822 안의 메일) }
 */
function walk(buf, parentType) {
  const { head, body } = splitEntity(buf);
  const headers = parseHeaders(head);
  const get = (n) => headers.find(([k]) => k === n)?.[1];
  const rawType = get('content-type');
  const ct = rawParams(rawType || (parentType === 'MULTIPART/DIGEST' ? 'message/rfc822' : 'text/plain'));
  const [t = 'text', s = 'plain'] = ct.value.split('/');
  const node = {
    type: t.trim().toUpperCase() || 'TEXT',
    subtype: s.trim().toUpperCase() || 'PLAIN',
    params: ct.params,
    id: get('content-id') ?? null,
    desc: get('content-description') ?? null,
    enc: (get('content-transfer-encoding') || '7bit').trim().toUpperCase(),
    disposition: get('content-disposition') ? rawParams(get('content-disposition')) : null,
    lang: get('content-language') ?? null,
    loc: get('content-location') ?? null,
    headers,
    head: buf.subarray(0, buf.length - body.length),
    body,
    full: buf,
  };
  // Dovecot 처럼 charset 이 없는 text 파트는 US-ASCII 로 알려 준다.
  if (node.type === 'TEXT' && !node.params.some(([k]) => k === 'CHARSET')) node.params.unshift(['CHARSET', 'US-ASCII']);
  const boundary = node.params.find(([k]) => k === 'BOUNDARY')?.[1];
  if (node.type === 'MULTIPART' && boundary) {
    node.parts = splitParts(body, boundary).map((p) => walk(p, `MULTIPART/${node.subtype}`));
  } else if (node.type === 'MESSAGE' && node.subtype === 'RFC822') {
    node.message = walk(body);
  }
  return node;
}

const quote = (v) => (v == null ? 'NIL' : `"${String(v).replace(/[\\"]/g, '\\$&')}"`);
const paramList = (params) => (params.length ? `(${params.map(([k, v]) => `${quote(k)} ${quote(v)}`).join(' ')})` : 'NIL');
const dispList = (d) => (d ? `(${quote(d.value.toUpperCase())} ${paramList(d.params)})` : 'NIL');

// 본문 줄 수. 마지막 줄에 줄바꿈이 없어도 한 줄로 센다.
function lineCount(buf) {
  let n = 0;
  for (const b of buf) if (b === 0x0a) n++;
  return buf.length && buf[buf.length - 1] !== 0x0a ? n + 1 : n;
}

// ENVELOPE 의 주소 목록. 따옴표 안의 쉼표 같은 건 신경 쓰지 않는 간단한 모양이다.
function addressList(v) {
  if (!v) return 'NIL';
  const list = v.split(',').map((a) => a.trim()).filter(Boolean).map((a) => {
    const m = a.match(/^(.*?)\s*<([^>]*)>$/);
    const name = m ? m[1].replace(/^"|"$/g, '') || null : null;
    const [mailbox, host = null] = (m ? m[2] : a).split('@');
    return `(${quote(name)} NIL ${quote(mailbox)} ${quote(host)})`;
  });
  return `(${list.join('')})`;
}

// RFC 3501 7.4.2 ENVELOPE: (date subject from sender reply-to to cc bcc in-reply-to message-id)
function envelope(node) {
  const get = (n) => node.headers.find(([k]) => k === n)?.[1];
  const from = addressList(get('from'));
  // sender, reply-to 가 없으면 서버는 from 을 채운다.
  const sender = get('sender') ? addressList(get('sender')) : from;
  const replyTo = get('reply-to') ? addressList(get('reply-to')) : from;
  return `(${[
    quote(get('date')), quote(get('subject')), from, sender, replyTo,
    addressList(get('to')), addressList(get('cc')), addressList(get('bcc')), quote(get('in-reply-to')), quote(get('message-id')),
  ].join(' ')})`;
}

// RFC 3501 7.4.2 BODYSTRUCTURE (확장 칸 포함)
export function bodyStructure(node) {
  if (node.parts) {
    const ext = [quote(node.subtype), paramList(node.params), dispList(node.disposition), quote(node.lang), quote(node.loc)];
    return `(${node.parts.map(bodyStructure).join('')} ${ext.join(' ')})`;
  }
  const f = [
    quote(node.type), quote(node.subtype), paramList(node.params), quote(node.id), quote(node.desc), quote(node.enc),
    node.body.length,
  ];
  if (node.type === 'TEXT') f.push(lineCount(node.body));
  else if (node.message) f.push(envelope(node.message), bodyStructure(node.message), lineCount(node.body));
  f.push('NIL', dispList(node.disposition), quote(node.lang), quote(node.loc));
  return `(${f.join(' ')})`;
}

/**
 * BODY[<section>] 의 바이트 (RFC 3501 6.4.5). 없는 section 이면 undefined.
 * "" 는 원문 전체, TEXT, HEADER(.FIELDS ...) 는 메일의 본문, 헤더, 숫자는 파트 본문(파트 헤더 없이).
 * multipart 가 아닌 메일은 1 도 본문이다. message/rfc822 파트 아래 숫자는 안의 메일로 들어간다.
 */
export function sectionBytes(root, section) {
  if (section === '') return root.full;
  const segs = section.split('.');
  const nums = [];
  while (segs.length && /^\d+$/.test(segs[0])) nums.push(Number(segs.shift()));
  const suffix = segs.join('.').toUpperCase();
  let cur = root;
  let isMessage = true; // cur 가 메일(최상위 또는 message/rfc822 안)인가
  for (const n of nums) {
    if (!isMessage && cur.message) {
      cur = cur.message;
      isMessage = true;
    }
    if (cur.parts) cur = cur.parts[n - 1];
    else if (!(isMessage && n === 1)) return undefined;
    if (!cur) return undefined;
    isMessage = false;
  }
  if (!suffix) return cur.body;
  if (suffix === 'MIME') return nums.length ? cur.head : undefined;
  const msg = nums.length ? cur.message : root;
  if (!msg) return undefined;
  if (suffix === 'TEXT') return msg.body;
  if (suffix.startsWith('HEADER')) return msg.head; // HEADER.FIELDS 도 헤더 전체를 준다.
  return undefined;
}

const structures = new WeakMap();
function structureOf(msg) {
  if (!structures.has(msg)) structures.set(msg, walk(Buffer.isBuffer(msg.raw) ? msg.raw : Buffer.from(msg.raw, 'utf8')));
  return structures.get(msg);
}

// "UID FLAGS BODY.PEEK[HEADER.FIELDS (FROM TO)]" → ['UID', 'FLAGS', 'BODY.PEEK[HEADER.FIELDS (FROM TO)]']
function splitItems(items) {
  const list = [];
  let cur = '';
  let depth = 0;
  for (const ch of items) {
    if (ch === '[' || ch === '(') depth++;
    else if (ch === ']' || ch === ')') depth--;
    if (ch === ' ' && depth === 0) {
      if (cur) list.push(cur);
      cur = '';
    } else cur += ch;
  }
  if (cur) list.push(cur);
  return list;
}

export class FakeServer extends Duplex {
  constructor({
    user = 'me', password = 'pw', messages = MESSAGES, uidValidity = UIDVALIDITY, mailboxes = MAILBOXES,
    structure = true, // false 면 BODYSTRUCTURE 를 NIL 로 답한다 (구조를 주지 않는 서버)
  } = {}) {
    super();
    this.structure = structure;
    this.mailboxes = mailboxes;
    this.uidValidity = uidValidity;
    this.user = user;
    this.password = password;
    this.messages = messages;
    this.commands = []; // 받은 명령 (literal 포함해 이어 붙인 글자)
    this.inbuf = Buffer.alloc(0);
    this.pending = ''; // literal 을 기다리는 명령 앞부분
    this.selected = null;
    this.push('* OK IMAP4rev1 fake ready\r\n');
  }

  _read() {}

  _write(chunk, _enc, cb) {
    this.inbuf = Buffer.concat([this.inbuf, chunk]);
    for (;;) {
      if (this.need) {
        if (this.inbuf.length < this.need) break;
        this.pending += '"' + this.inbuf.subarray(0, this.need).toString('utf8') + '"';
        this.inbuf = this.inbuf.subarray(this.need);
        this.need = 0;
        continue;
      }
      const eol = this.inbuf.indexOf('\r\n');
      if (eol < 0) break;
      const line = this.inbuf.subarray(0, eol).toString('utf8');
      this.inbuf = this.inbuf.subarray(eol + 2);
      const m = line.match(/\{(\d+)\}$/);
      if (m) {
        this.pending += line.slice(0, -m[0].length);
        this.need = Number(m[1]);
        this.push('+ go ahead\r\n');
        continue;
      }
      const full = this.pending + line;
      this.pending = '';
      this.handle(full);
    }
    cb();
  }

  _final(cb) {
    cb();
  }

  // FETCH 응답 한 줄. 항목은 받은 순서대로, BODY.PEEK[x] 는 BODY[x] {n} literal 로 답한다.
  fetchResponse(msg, items) {
    const out = [`* ${msg.uid} FETCH (`];
    splitItems(items).forEach((item, i) => {
      const sep = i ? ' ' : '';
      const name = item.toUpperCase();
      if (name === 'UID') out.push(`${sep}UID ${msg.uid}`);
      else if (name === 'FLAGS') out.push(`${sep}FLAGS (${msg.flags.join(' ')})`);
      else if (name === 'INTERNALDATE') out.push(`${sep}INTERNALDATE "${msg.internal}"`);
      else if (name === 'BODYSTRUCTURE') out.push(`${sep}BODYSTRUCTURE ${this.structure ? bodyStructure(structureOf(msg)) : 'NIL'}`);
      else {
        const section = item.match(/^BODY(?:\.PEEK)?\[(.*)\]$/i)?.[1];
        if (section === undefined) return;
        const bytes = sectionBytes(structureOf(msg), section) ?? Buffer.alloc(0);
        out.push(`${sep}BODY[${section}] {${bytes.length}}\r\n`, bytes);
      }
    });
    out.push(')\r\n');
    for (const piece of out) this.push(piece);
  }

  handle(line) {
    this.commands.push(line);
    const [, tag, rest] = line.match(/^(\S+) (.*)$/);
    const say = (s) => this.push(crlf(s));
    const verb = rest.toUpperCase();
    if (verb.startsWith('LOGIN')) {
      const [, u, p] = rest.match(/^LOGIN "(.*)" "(.*)"$/) ?? [];
      if (u === this.user && p === this.password) say(`${tag} OK LOGIN completed\n`);
      else say(`${tag} NO [AUTHENTICATIONFAILED] Invalid credentials\n`);
    } else if (verb.startsWith('LIST')) {
      for (const [flags, name] of this.mailboxes) say(`* LIST (${flags}) "/" "${name}"\n`);
      say(`${tag} OK LIST completed\n`);
    } else if (verb.startsWith('EXAMINE')) {
      const name = rest.match(/^EXAMINE "(.*)"$/)?.[1];
      const box = this.messages[name] ?? (name === '&xcW7NA-' ? [] : undefined);
      if (!box) return say(`${tag} NO Mailbox doesn't exist\n`);
      this.selected = box;
      say(`* ${box.length} EXISTS\n* OK [UIDVALIDITY ${this.uidValidity[name]}] ok\n${tag} OK [READ-ONLY] EXAMINE completed\n`);
    } else if (verb.startsWith('UID SEARCH')) {
      let list = this.selected;
      // SINCE d-Mon-yyyy: 그 날(서버 시간대 +0900) 0시 이후에 받은 메일
      const since = rest.match(/SINCE (\S+)/i)?.[1];
      if (since) {
        const day = parseInternalDate(`${since} 00:00:00 +0900`);
        list = list.filter((msg) => parseInternalDate(msg.internal) >= day);
      }
      const q = rest.match(/SUBJECT "(.*?)" FROM/)?.[1];
      if (q) {
        list = list.filter((msg) => {
          const head = headerFields(msg.raw);
          return head.includes(q) || (q === '회의' && msg.uid === 3);
        });
      }
      say(`* SEARCH ${list.map((msg) => msg.uid).sort((a, b) => a - b).join(' ')}\n${tag} OK SEARCH completed\n`);
    } else if (verb.startsWith('UID FETCH')) {
      const [, set, items] = rest.match(/^UID FETCH (\S+) \((.*)\)$/i);
      const uids = set.split(',').map(Number);
      // 진짜 서버처럼 메일함 순서(uid 오름차순)로 답한다.
      const hits = this.selected.filter((x) => uids.includes(x.uid)).sort((a, b) => a.uid - b.uid);
      for (const msg of hits) this.fetchResponse(msg, items);
      say(`${tag} OK FETCH completed\n`);
    } else if (verb.startsWith('LOGOUT')) {
      say(`* BYE bye\n${tag} OK LOGOUT completed\n`);
    } else {
      say(`${tag} BAD unknown\n`);
    }
  }
}
