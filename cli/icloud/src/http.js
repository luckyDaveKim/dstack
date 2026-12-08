// fetch 에 쿠키를 붙인다. iCloud 는 setup.icloud.com 이 Domain=.icloud.com 으로 준 쿠키
// (X-APPLE-WEBAUTH-TOKEN 등)를 drivews, docws 요청에서 본다.
// 쿠키는 { name, value, domain, path, expires(ms, 없으면 null), hostOnly, secure } 배열로 두고 세션 파일에 그대로 저장한다.
// 브라우저를 닫으면 사라지는 쿠키(expires 없음)도 저장한다. pyicloud 도 ignore_discard=True 로 저장한다.

const API_TIMEOUT = 60_000;
const DOWNLOAD_TIMEOUT = 30 * 60_000;

function parseSetCookie(header, url, now) {
  const [pair, ...attrs] = header.split(';');
  const eq = pair.indexOf('=');
  if (eq <= 0) return null;
  const cookie = {
    name: pair.slice(0, eq).trim(),
    value: pair.slice(eq + 1).trim(),
    domain: url.hostname,
    path: url.pathname.replace(/\/[^/]*$/, '') || '/',
    expires: null,
    hostOnly: true,
    secure: false,
  };
  let maxAge;
  for (const attr of attrs) {
    const i = attr.indexOf('=');
    const key = (i < 0 ? attr : attr.slice(0, i)).trim().toLowerCase();
    const val = i < 0 ? '' : attr.slice(i + 1).trim();
    if (key === 'domain' && val) {
      const domain = val.replace(/^\./, '').toLowerCase();
      // 요청한 호스트가 속하지 않는 도메인의 쿠키는 받지 않는다.
      if (!domainMatch(url.hostname, domain)) return null;
      cookie.domain = domain;
      cookie.hostOnly = false;
    } else if (key === 'path' && val.startsWith('/')) cookie.path = val;
    else if (key === 'secure') cookie.secure = true;
    else if (key === 'max-age' && /^-?\d+$/.test(val)) maxAge = Number(val);
    else if (key === 'expires') {
      const t = Date.parse(val);
      if (!Number.isNaN(t)) cookie.expires = t;
    }
  }
  if (maxAge !== undefined) cookie.expires = now + maxAge * 1000;
  return cookie;
}

const domainMatch = (host, domain) => host === domain || host.endsWith(`.${domain}`);
const pathMatch = (reqPath, path) =>
  reqPath === path || (reqPath.startsWith(path) && (path.endsWith('/') || reqPath[path.length] === '/'));
const live = (c, now) => c.expires === null || c.expires > now;

/** 응답의 Set-Cookie 들을 넣은 새 쿠키 배열. 같은 (name, domain, path)는 바꾸고, 지난 쿠키는 지운다. */
export function storeCookies(cookies, setCookies, url, now = Date.now()) {
  const u = new URL(url);
  let next = cookies.filter((c) => live(c, now));
  for (const header of setCookies) {
    const c = parseSetCookie(header, u, now);
    if (!c) continue;
    next = next.filter((o) => !(o.name === c.name && o.domain === c.domain && o.path === c.path));
    if (live(c, now)) next.push(c);
  }
  return next;
}

/** 이 URL 로 보낼 Cookie 머리글. 보낼 쿠키가 없으면 ''. */
export function cookieHeader(cookies, url, now = Date.now()) {
  const u = new URL(url);
  return cookies
    .filter((c) => live(c, now)
      && (c.hostOnly ? u.hostname === c.domain : domainMatch(u.hostname, c.domain))
      && pathMatch(u.pathname, c.path)
      && (!c.secure || u.protocol === 'https:'))
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
}

/** HTTP 응답 상태로 멈출 때. status 와 Apple 이 준 본문(body)을 담는다. */
export class HttpError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

const describe = (u) => `${u.host}${u.pathname}`;

export class Http {
  constructor(cookies = [], headers = {}) {
    this.cookies = cookies;
    this.headers = headers;
  }

  /** fetch 를 그대로 돌려준다. 쿠키를 붙이고 받은 쿠키를 넣는다. 리다이렉트는 따라가지 않는다(download 빼고). */
  async fetch(url, { method = 'GET', headers = {}, json, query, download = false } = {}) {
    const u = new URL(url);
    for (const [k, v] of Object.entries(query ?? {})) if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
    const cookie = cookieHeader(this.cookies, u);
    const all = { ...this.headers, ...headers };
    if (cookie) all.Cookie = cookie;
    if (json !== undefined) all['Content-Type'] ??= 'application/json';
    let res;
    try {
      res = await fetch(u, {
        method,
        headers: all,
        body: json === undefined ? undefined : typeof json === 'string' ? json : JSON.stringify(json),
        redirect: download ? 'follow' : 'manual',
        signal: AbortSignal.timeout(download ? DOWNLOAD_TIMEOUT : API_TIMEOUT),
      });
    } catch (e) {
      throw new Error(`${u.host} 에 연결하지 못했습니다: ${e.cause?.code ?? e.cause?.message ?? e.message}`);
    }
    this.cookies = storeCookies(this.cookies, res.headers.getSetCookie(), u);
    return res;
  }

  /** 본문을 읽어 { status, ok, headers, body(JSON 이면 해석한 값, 아니면 null), text } 로 돌려준다. */
  async call(url, opts) {
    const res = await this.fetch(url, opts);
    const text = await res.text();
    let body = null;
    // Apple 은 JSON 을 text/html 로 줄 때가 있어 머리글을 보지 않고 해석해 본다.
    try {
      body = text ? JSON.parse(text) : null;
    } catch {
      body = null;
    }
    return { status: res.status, ok: res.ok, headers: res.headers, body, text };
  }

  /** call 과 같지만 2xx 가 아니면 HttpError. */
  async json(url, opts) {
    const r = await this.call(url, opts);
    if (!r.ok) throw new HttpError(`${describe(new URL(url))} 가 ${r.status} 로 답했습니다${appleReason(r.body)}`, r.status, r.body);
    return r.body;
  }
}

/** Apple 오류 본문의 사람이 읽을 이유. 없으면 ''. */
export function appleReason(body) {
  if (!body || typeof body !== 'object') return '';
  const err = (body.service_errors ?? body.serviceErrors)?.[0];
  const reason = err?.message ?? body.errorMessage ?? body.reason ?? body.errorReason ?? body.error;
  return typeof reason === 'string' && reason ? `: ${reason}` : '';
}
