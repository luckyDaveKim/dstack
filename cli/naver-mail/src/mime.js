// 메일 원문(RFC 5322, MIME) 해석: 헤더, 인코딩된 제목, 본문 글자, 첨부 목록.

// 바이트를 charset 으로 읽는다. 모르는 charset 이면 UTF-8, 그것도 깨지면 EUC-KR 로 읽는다.
export function decodeBytes(buf, charset) {
  const label = (charset || '').trim().toLowerCase().replace(/^"|"$/g, '');
  if (label) {
    try {
      return new TextDecoder(label === 'ks_c_5601' ? 'euc-kr' : label).decode(buf);
    } catch {
      // 모르는 charset: 아래로
    }
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('euc-kr').decode(buf);
  }
}

export function decodeQP(text, { header = false } = {}) {
  const s = header ? text.replace(/_/g, ' ') : text.replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '=' && /^[0-9a-f]{2}$/i.test(s.slice(i + 1, i + 3))) {
      bytes.push(parseInt(s.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(...Buffer.from(c, 'latin1'));
    }
  }
  return Buffer.from(bytes);
}

/**
 * "=?UTF-8?B?...?=" 같은 인코딩된 단어를 푼다 (RFC 2047).
 * 이어진 단어는 바이트를 합친 뒤 읽는다: 한 글자가 두 단어에 걸쳐 잘리는 메일이 있다.
 */
export function decodeWords(s) {
  if (!s || !s.includes('=?')) return s ?? '';
  const re = /=\?([^?]+)\?([bq])\?([^?]*)\?=/gi;
  let outText = '';
  let last = 0;
  let pending = null; // { charset, bytes: [] }
  const flush = () => {
    if (pending) outText += decodeBytes(Buffer.concat(pending.bytes), pending.charset);
    pending = null;
  };
  for (let m; (m = re.exec(s)); ) {
    const between = s.slice(last, m.index);
    const charset = m[1].split('*')[0];
    const bytes = m[2].toLowerCase() === 'b' ? Buffer.from(m[3], 'base64') : decodeQP(m[3], { header: true });
    if (pending && /^\s*$/.test(between) && pending.charset.toLowerCase() === charset.toLowerCase()) {
      pending.bytes.push(bytes);
    } else {
      flush();
      // 인코딩된 단어 사이의 공백은 버린다.
      if (!(last > 0 && /^\s*$/.test(between))) outText += between;
      pending = { charset, bytes: [bytes] };
    }
    last = re.lastIndex;
  }
  flush();
  return outText + s.slice(last);
}

// 헤더 글자 → [[소문자 이름, 값], ...]. 접힌 줄은 펴고, 값은 아직 decodeWords 전이다.
export function parseHeaders(text) {
  const headers = [];
  for (const line of text.split(/\r?\n/)) {
    if (/^[ \t]/.test(line) && headers.length) headers.at(-1)[1] += ' ' + line.trim();
    else {
      const i = line.indexOf(':');
      if (i > 0) headers.push([line.slice(0, i).trim().toLowerCase(), line.slice(i + 1).trim()]);
    }
  }
  return headers;
}

const header = (headers, name) => headers.find(([n]) => n === name)?.[1];

// 원문을 헤더와 본문 바이트로 나눈다.
export function splitMessage(buf) {
  let i = buf.indexOf('\r\n\r\n');
  let skip = 4;
  const j = buf.indexOf('\n\n');
  if (i < 0 || (j >= 0 && j < i)) {
    i = j;
    skip = 2;
  }
  if (i < 0) return { head: decodeBytes(buf), body: Buffer.alloc(0) };
  return { head: decodeBytes(buf.subarray(0, i)), body: buf.subarray(i + skip) };
}

/**
 * "text/plain; charset=utf-8; name*=UTF-8''%ED%95%9C.txt" → { value: 'text/plain', params: { charset, name } }
 * RFC 2231 의 name*0*=, name*= 도 푼다.
 */
export function parseParams(s = '') {
  const parts = [];
  let cur = '';
  let quoted = false;
  for (const c of s) {
    if (c === '"') quoted = !quoted;
    if (c === ';' && !quoted) {
      parts.push(cur);
      cur = '';
    } else cur += c;
  }
  parts.push(cur);
  const value = parts.shift().trim().toLowerCase();
  const raw = {};
  for (const p of parts) {
    const i = p.indexOf('=');
    if (i < 0) continue;
    const k = p.slice(0, i).trim().toLowerCase();
    let v = p.slice(i + 1).trim();
    if (v.startsWith('"') && v.endsWith('"')) v = v.slice(1, -1).replace(/\\(.)/g, '$1');
    raw[k] = v;
  }
  return { value, params: decodeParams(raw) };
}

/**
 * 따옴표를 벗긴 파라미터 { 소문자 키: 값 } 을 푼다: =?..?= (RFC 2047) 와 name*0*=, name*= (RFC 2231).
 * IMAP BODYSTRUCTURE 의 파라미터도 이 모양이라 같이 쓴다.
 */
export function decodeParams(raw) {
  const params = {};
  const extended = {};
  for (const [k, v] of Object.entries(raw)) {
    const m = k.match(/^([^*]+)\*(?:(\d+)\*?)?$/);
    if (!m) params[k] = decodeWords(v);
    else (extended[m[1]] ??= []).push({ n: Number(m[2] ?? 0), v, encoded: k.endsWith('*') });
  }
  for (const [k, pieces] of Object.entries(extended)) {
    pieces.sort((a, b) => a.n - b.n);
    let charset = 'utf-8';
    const bytes = [];
    for (const [idx, p] of pieces.entries()) {
      let v = p.v;
      if (p.encoded) {
        if (idx === 0) {
          const m = v.match(/^([^']*)'[^']*'(.*)$/);
          if (m) [, charset, v] = m;
        }
        bytes.push(Buffer.from(v.replace(/%([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1'));
      } else bytes.push(Buffer.from(v, 'utf8'));
    }
    params[k] = decodeBytes(Buffer.concat(bytes), charset || 'utf-8');
  }
  return params;
}

function decodeTransfer(body, encoding = '') {
  const enc = encoding.trim().toLowerCase();
  if (enc === 'base64') return Buffer.from(body.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, ''), 'base64');
  if (enc === 'quoted-printable') return decodeQP(body.toString('latin1'));
  return body;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', middot: '\u00b7', copy: '©', reg: '®', hellip: '…' };

// HTML 메일을 읽을 수 있는 글자로 바꾼다. 화면 모양은 버리고 줄바꿈만 살린다.
export function htmlToText(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(head|style|script|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/(p|div|tr|h[1-6]|li|table|blockquote|section|article)\s*>/gi, '\n')
    .replace(/<(td|th)\b[^>]*>/gi, ' ')
    .replace(/<a\b[^>]*href\s*=\s*["']?(https?:[^"'\s>]+)["']?[^>]*>([\s\S]*?)<\/a\s*>/gi, (_, href, text) => {
      const t = text.replace(/<[^>]+>/g, '').trim();
      return t && t !== href ? `${t} (${href})` : href;
    })
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
      if (e[0] === '#') {
        const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : m;
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function splitMultipart(body, boundary) {
  const text = body.toString('latin1');
  const marker = `--${boundary}`;
  const parts = [];
  let pos = text.indexOf(marker);
  while (pos >= 0) {
    const start = text.indexOf('\n', pos);
    if (start < 0 || text.startsWith(`${marker}--`, pos)) break;
    const next = text.indexOf(`\n${marker}`, start);
    const end = next < 0 ? text.length : next;
    const chunk = text.slice(start + 1, end).replace(/\r$/, '');
    parts.push(Buffer.from(chunk, 'latin1'));
    pos = next < 0 ? -1 : next + 1;
  }
  return parts;
}

/**
 * 메일 원문 → { headers, text, html, attachments: [{ name, type, size }] }
 * text 는 text/plain 본문, 없으면 비어 있다. html 은 text/html 본문.
 * keepData 면 첨부마다 푼 바이트(data)도 남긴다.
 */
export function parseMessage(buf, { keepData = false } = {}) {
  const result = { headers: [], text: '', html: '', attachments: [] };
  const walk = (raw, isTop, parentType) => {
    const { head, body } = splitMessage(raw);
    const headers = parseHeaders(head);
    if (isTop) result.headers = headers;
    const type = parseParams(header(headers, 'content-type') || (parentType === 'multipart/digest' ? 'message/rfc822' : 'text/plain'));
    const disp = parseParams(header(headers, 'content-disposition') || '');
    const name = disp.params.filename || type.params.name;

    if (type.value.startsWith('multipart/') && type.params.boundary) {
      // multipart/alternative 는 text/plain 과 text/html 을 둘 다 모아 두고, 고르는 건 bodyText 가 한다.
      for (const p of splitMultipart(body, type.params.boundary)) walk(p, false, type.value);
      return;
    }
    const data = decodeTransfer(body, header(headers, 'content-transfer-encoding'));
    const inline = disp.value !== 'attachment' && !name;
    if (inline && type.value === 'text/plain') {
      result.text += (result.text ? '\n\n' : '') + decodeBytes(data, type.params.charset);
    } else if (inline && type.value === 'text/html') {
      result.html += decodeBytes(data, type.params.charset);
    } else if (!isTop || name || disp.value === 'attachment') {
      result.attachments.push({
        name: name || (type.value === 'message/rfc822' ? '(첨부 메일).eml' : '(이름 없음)'),
        type: type.value,
        size: data.length,
        ...(keepData ? { data } : {}),
      });
    }
  };
  walk(buf, true);
  result.text = result.text.replace(/\r\n/g, '\n').trimEnd();
  return result;
}

// base64 는 4글자가 3바이트라 크기를 3/4 로 어림한다 (줄바꿈만큼 조금 크게 나온다). 다른 인코딩은 받은 그대로.
const estimateSize = (size, encoding) => (encoding === 'base64' ? Math.floor((size * 3) / 4) : size);

/**
 * 파트 트리(imap.parseBodyStructure) → 원문 없이 정할 수 있는 것.
 * { texts: [{ section, kind: 'text' | 'html', encoding, charset }], attachments: [{ name, type, size }] }
 * 무엇을 본문, 첨부로 볼지는 parseMessage 와 같다. 첨부 size 는 받기 전 크기라 base64 면 어림값이다.
 */
export function planParts(tree) {
  const plan = { texts: [], attachments: [] };
  const walk = (node, isTop) => {
    if (!node) return;
    if (node.children) {
      for (const child of node.children) walk(child, false);
      return;
    }
    const params = decodeParams(node.params);
    const disp = { value: node.disposition.value, params: decodeParams(node.disposition.params) };
    const name = disp.params.filename || params.name;
    const inline = disp.value !== 'attachment' && !name;
    if (inline && (node.type === 'text/plain' || node.type === 'text/html')) {
      // 서버는 charset 이 없는 파트를 US-ASCII 라고 알려 준다. 그러면 parseMessage 처럼 UTF-8, EUC-KR 로 짐작한다.
      const charset = /^us-ascii$/i.test(params.charset ?? '') ? undefined : params.charset;
      plan.texts.push({ section: node.section, kind: node.type === 'text/plain' ? 'text' : 'html', encoding: node.encoding, charset });
    } else if (!isTop || name || disp.value === 'attachment') {
      plan.attachments.push({
        name: name || (node.type === 'message/rfc822' ? '(첨부 메일).eml' : '(이름 없음)'),
        type: node.type,
        size: estimateSize(node.size, node.encoding),
      });
    }
  };
  walk(tree, true);
  return plan;
}

/**
 * planParts 결과와 받은 파트 바이트(section → Buffer) → parseMessage 와 같은 모양의 { text, html, attachments }.
 */
export function messageFromParts(plan, bodies) {
  const result = { text: '', html: '', attachments: plan.attachments };
  for (const t of plan.texts) {
    const body = bodies.get(t.section) ?? Buffer.alloc(0);
    const s = decodeBytes(decodeTransfer(body, t.encoding), t.charset);
    if (t.kind === 'text') result.text += (result.text ? '\n\n' : '') + s;
    else result.html += s;
  }
  result.text = result.text.replace(/\r\n/g, '\n').trimEnd();
  return result;
}

// 읽을 본문: text/plain 이 있으면 그것, 없으면 HTML 을 글자로 바꾼 것.
export function bodyText(msg) {
  return msg.text || (msg.html ? htmlToText(msg.html) : '');
}

/** "홍길동 <hong@naver.com>, b@x.com" → [{ name, address }] */
export function parseAddresses(s) {
  if (!s) return [];
  const list = [];
  let cur = '';
  let quoted = false;
  let angle = false;
  for (const c of s) {
    if (c === '"') quoted = !quoted;
    else if (c === '<' && !quoted) angle = true;
    else if (c === '>' && !quoted) angle = false;
    if (c === ',' && !quoted && !angle) {
      list.push(cur);
      cur = '';
    } else cur += c;
  }
  list.push(cur);
  return list
    .map((part) => {
      const m = part.match(/^\s*(.*?)\s*<([^>]*)>\s*$/);
      const name = m ? decodeWords(m[1].replace(/^"|"$/g, '').replace(/\\(.)/g, '$1')).trim() : '';
      const address = (m ? m[2] : part).trim();
      return { name: name && name !== address ? name : undefined, address };
    })
    .filter((a) => a.address);
}

export const formatAddress = (a) => (a.name ? `${a.name} <${a.address}>` : a.address);

// Date 헤더 → Date. "(KST)" 같은 꼬리 주석은 떼고 읽는다. 못 읽으면 undefined.
export function parseDate(s) {
  if (!s) return undefined;
  const d = new Date(s.replace(/\([^)]*\)\s*$/, '').trim());
  return Number.isNaN(d.getTime()) ? undefined : d;
}

// 헤더 목록에서 메일 요약을 만든다.
export function summarize(headers) {
  return {
    subject: decodeWords(header(headers, 'subject') ?? '').trim(),
    from: parseAddresses(header(headers, 'from')),
    to: parseAddresses(header(headers, 'to')),
    cc: parseAddresses(header(headers, 'cc')),
    date: parseDate(header(headers, 'date')),
    messageId: header(headers, 'message-id'),
  };
}
