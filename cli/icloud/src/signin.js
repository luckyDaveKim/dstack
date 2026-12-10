// Apple ID 로그인 (idmsa.apple.com) 과 iCloud 세션 (setup.icloud.com).
// 순서와 머리글은 pyicloud base.py 와 icloudpd pyicloud_ipd/base.py 를 따른다. docs/protocol.md 에 출처가 있다.
import { randomUUID } from 'node:crypto';
import { SessionExpired } from './auth.js';
import { Http, HttpError, appleReason, cookieHeader } from './http.js';
import { PROTOCOLS, clientKeys, passwordKey, proof } from './srp.js';

// 테스트는 가짜 서버로 바꾼다.
const IDMSA = (process.env.ICLOUD_IDMSA_URL || 'https://idmsa.apple.com').replace(/\/$/, '');
const AUTH = `${IDMSA}/appleauth/auth`;
const SETUP = `${(process.env.ICLOUD_SETUP_URL || 'https://setup.icloud.com').replace(/\/$/, '')}/setup/ws/1`;
const HOME = 'https://www.icloud.com';
const WIDGET_KEY = 'd39ba9916b7251055b22c7f910e2ea796ee65e98b2ddecea8f5dde8d9d1a815d';
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3.1 Safari/605.1.15';
export const CLIENT_PARAMS = { clientBuildNumber: '2534Project66', clientMasteringNumber: '2534B22' };

// 응답 머리글 → 로그인 상태 칸 (pyicloud const.py HEADER_DATA)
const HEADER_DATA = {
  'x-apple-id-account-country': 'accountCountry',
  'x-apple-id-session-id': 'sessionId',
  'x-apple-auth-attributes': 'authAttributes',
  'x-apple-session-token': 'sessionToken',
  'x-apple-twosv-trust-token': 'trustToken',
  scnt: 'scnt',
};

const baseHeaders = { 'User-Agent': USER_AGENT, Origin: HOME, Referer: `${HOME}/` };

/**
 * 세션 파일에 두는 것: 다시 로그인하지 않고 이어 쓰는 데 필요한 것만. 비밀번호는 없다.
 * { appleId, clientId, dsid, accountCountry, sessionToken, trustToken, webservices: { drivews, docws, ckdatabasews }, cookies }
 * webservices 에는 Apple 이 준 것만 있다. 필요한 주소가 없으면 그 명령이 알린다 (Drive, Reminders 생성자).
 */
const PERSISTED = ['appleId', 'clientId', 'dsid', 'accountCountry', 'sessionToken', 'trustToken', 'webservices'];
// 저장하는 서비스 주소. drivews, docws 는 Drive, ckdatabasews 는 CloudKit(미리 알림)
const SERVICES = ['drivews', 'docws', 'ckdatabasews'];

class Apple {
  constructor(saved) {
    this.state = { ...saved, clientId: saved.clientId ?? randomUUID() };
    this.http = new Http(saved.cookies ?? [], baseHeaders);
  }

  capture(headers) {
    for (const [header, key] of Object.entries(HEADER_DATA)) {
      const v = headers.get(header);
      if (v) this.state[key] = v;
    }
  }

  // pyicloud _auth_protocol.build_auth_headers
  authHeaders(extra = {}) {
    const s = this.state;
    return {
      Accept: 'application/json, text/javascript',
      'Content-Type': 'application/json',
      'X-Apple-OAuth-Client-Id': WIDGET_KEY,
      'X-Apple-OAuth-Client-Type': 'firstPartyAuth',
      'X-Apple-OAuth-Redirect-URI': HOME,
      'X-Apple-OAuth-Require-Grant-Code': 'true',
      'X-Apple-OAuth-Response-Mode': 'web_message',
      'X-Apple-OAuth-Response-Type': 'code',
      'X-Apple-OAuth-State': s.clientId,
      'X-Apple-Frame-Id': s.clientId,
      'X-Apple-Widget-Key': WIDGET_KEY,
      'X-Apple-FD-Client-Info': JSON.stringify({ U: USER_AGENT, L: 'en-US', Z: 'GMT+00:00', V: '1.1', F: '' }),
      Referer: IDMSA,
      ...(s.scnt && { scnt: s.scnt }),
      ...(s.sessionId && { 'X-Apple-ID-Session-Id': s.sessionId }),
      ...(s.authAttributes && { 'X-Apple-Auth-Attributes': s.authAttributes }),
      ...extra,
    };
  }

  async idmsa(method, path, { json, query, headers } = {}) {
    const r = await this.http.call(`${AUTH}${path}`, { method, json, query, headers: this.authHeaders(headers) });
    this.capture(r.headers);
    return r;
  }

  // accountLogin, validate 응답 → dsid, webservices. 신뢰한 세션이면 true.
  // 2단계 인증 전 응답은 webservices 가 줄어 있을 수 있어 (pyicloud base.py:861 주석) 여기서는 있으면 받기만 한다.
  // SERVICES 중 하나라도 있으면 그 응답의 주소로 바꾼다. 0.1.0 세션(drivews, docws 만)도 이어 쓸 때 ckdatabasews 가 채워진다.
  applyLogin(body) {
    if (body?.domainToUse) throw new Error(`Apple 이 ${body.domainToUse} 를 쓰라고 합니다. 중국 본토 계정은 지원하지 않습니다.`);
    if (body?.termsUpdateNeeded) throw new Error('iCloud 이용 약관이 바뀌었습니다. 브라우저로 icloud.com 에 로그인해 동의한 뒤 다시 실행하세요.');
    const ws = Object.fromEntries(SERVICES.map((k) => [k, body?.webservices?.[k]?.url]).filter(([, url]) => typeof url === 'string'));
    if (Object.keys(ws).length) this.state.webservices = ws;
    const dsid = body?.dsInfo?.dsid;
    if (dsid !== undefined) this.state.dsid = String(dsid);
    return body?.hsaTrustedBrowser === true;
  }

  // 신뢰한 세션을 돌려주기 전에 부른다.
  session() {
    const out = Object.fromEntries(PERSISTED.map((k) => [k, this.state[k]]).filter(([, v]) => v !== undefined));
    return { ...out, cookies: this.http.cookies };
  }

  // pyicloud base._authenticate_with_token. 신뢰한 세션이면 true.
  async accountLogin() {
    const r = await this.http.call(`${SETUP}/accountLogin`, {
      method: 'POST',
      json: {
        accountCountryCode: this.state.accountCountry,
        dsWebAuthToken: this.state.sessionToken,
        extended_login: true,
        trustToken: this.state.trustToken ?? '',
      },
    });
    return { r, trusted: r.ok ? this.applyLogin(r.body) : false };
  }
}

function initRefusedOnce(r) {
  // icloudpd _init_refused_once: 첫 signin/init 을 400, -900007 로 거절하고 바로 다음 것은 받는다 (#1499)
  return r.status === 400 && (r.body?.serviceErrors ?? []).some((e) => e?.code === '-900007');
}

/** signin/init 응답 → SRP 서버 값. 모양이 다르면 멈춘다. */
function parseInit(body) {
  const ok = body && typeof body.salt === 'string' && typeof body.b === 'string' && typeof body.c === 'string'
    && Number.isInteger(body.iteration) && body.iteration > 0 && PROTOCOLS.includes(body.protocol);
  if (!ok) throw new Error(`Apple 이 알 수 없는 로그인 응답을 주었습니다 (signin/init): ${JSON.stringify(Object.keys(body ?? {}))}`);
  return { salt: Buffer.from(body.salt, 'base64'), B: Buffer.from(body.b, 'base64'), c: body.c, iterations: body.iteration, protocol: body.protocol };
}

/** GET /appleauth/auth 의 HTML(boot_args) 이나 JSON → SMS 로 받을 수 있는 번호 [{ id, number }]. */
export function trustedPhones(text, body) {
  let data = body;
  if (!data) {
    const m = String(text ?? '').match(/<script[^>]*class="boot_args"[^>]*>([\s\S]*?)<\/script>/);
    try {
      data = m ? JSON.parse(m[1]) : null;
    } catch {
      data = null;
    }
  }
  const twoSV = data?.direct?.twoSV ?? {};
  const list = data?.trustedPhoneNumbers
    ?? data?.phoneNumberVerification?.trustedPhoneNumbers
    ?? twoSV.phoneNumberVerification?.trustedPhoneNumbers
    // icloudpd sms.py: Apple 이 2026년부터 bridgeInitiateData 아래로 옮겼다
    ?? twoSV.bridgeInitiateData?.phoneNumberVerification?.trustedPhoneNumbers
    ?? [];
  return list
    .filter((p) => Number.isInteger(p?.id) && typeof p.obfuscatedNumber === 'string')
    .map((p) => ({ id: p.id, number: p.obfuscatedNumber }));
}

/**
 * 2단계 인증 코드 확인 응답이 받아들여졌는지 (icloudpd _sms_code_is_valid, pyicloud accepted_security_code_*).
 * 2xx 는 본문이 valid:false 가 아니면 성공, 409 는 본문이 valid:true 일 때만 성공, 412 와 repair 머리글은 성공.
 */
export function codeAccepted(r) {
  const sc = r.body?.securityCode;
  if (sc?.tooManyCodesValidated || sc?.securityCodeLocked) {
    throw new Error('코드를 너무 많이 틀려 잠겼습니다. 잠시 뒤 `icloud auth` 를 다시 실행하세요.');
  }
  if (r.ok) return sc?.valid !== false;
  if (r.status === 412 && r.headers.get('x-apple-repair-session-token')) return true;
  return sc?.valid === true;
}

const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

async function twoFactor(apple, { ask, say }) {
  const page = await apple.idmsa('GET', '', { headers: { Accept: 'text/html' } });
  const phones = trustedPhones(page.text, page.body).slice(0, LETTERS.length);
  // icloudpd authentication.request_2fa: 기기로 코드를 보내 달라고 한다. 실패해도 코드는 다른 길로 받을 수 있다.
  await apple.idmsa('PUT', '/verify/trusteddevice/securitycode', { headers: { Accept: 'application/json' } }).catch(() => {});

  say('2단계 인증 코드가 필요합니다. 신뢰하는 기기(iPhone, iPad, Mac)에 뜬 6자리 코드를 넣으세요.');
  say('기기에 뜨지 않으면 그 기기에서 코드를 만들 수 있습니다: 설정 > 내 이름 > 로그인 및 보안 > 확인 코드 받기 (Sign-In & Security > Get Verification Code).');
  if (phones.length) {
    say('SMS 로 받으려면 번호 앞 글자를 넣으세요:');
    phones.forEach((p, i) => say(`  ${LETTERS[i]}: ${p.number}`));
  }

  for (let attempt = 1; attempt <= 3; attempt++) {
    const input = (await ask(phones.length ? '코드 6자리 또는 글자: ' : '코드 6자리: ')).replace(/\s/g, '').toLowerCase();
    const phone = /^[a-z]$/.test(input) ? phones[LETTERS.indexOf(input)] : undefined;
    let r;
    if (phone) {
      const sent = await apple.idmsa('PUT', '/verify/phone', { json: { phoneNumber: { id: phone.id }, mode: 'sms' } });
      if (!sent.ok) throw new HttpError(`SMS 를 보내지 못했습니다 (${sent.status})${appleReason(sent.body)}`, sent.status, sent.body);
      const code = (await ask(`${phone.number} 로 받은 코드 6자리: `)).replace(/\s/g, '');
      r = await apple.idmsa('POST', '/verify/phone/securitycode', {
        json: { phoneNumber: { id: phone.id }, securityCode: { code }, mode: 'sms' },
        headers: { Accept: 'application/json' },
      });
    } else if (/^\d{6}$/.test(input)) {
      r = await apple.idmsa('POST', '/verify/trusteddevice/securitycode', {
        json: { securityCode: { code: input } },
        headers: { Accept: 'application/json' },
      });
    } else {
      say(phones.length ? `6자리 숫자나 ${LETTERS[0]}..${LETTERS[phones.length - 1]} 중 한 글자를 넣으세요.` : '6자리 숫자를 넣으세요.');
      continue;
    }
    if (codeAccepted(r)) return;
    if (r.status >= 500) throw new HttpError(`Apple 이 코드 확인에 ${r.status} 로 답했습니다${appleReason(r.body)}`, r.status, r.body);
    say(`코드가 맞지 않습니다${appleReason(r.body)}`);
  }
  throw new Error('코드를 세 번 틀렸습니다. `icloud auth` 를 다시 실행하세요.');
}

/**
 * Apple ID 와 비밀번호로 로그인하고 세션을 돌려준다. 저장한 세션(previous)의 신뢰 토큰이 살아 있으면 2단계 인증을 건너뛴다.
 * ask(질문) 은 한 줄을 받아 오고, say(글) 은 stderr 에 찍는다.
 */
export async function signIn({ appleId, password, previous, ask, say }) {
  const keep = previous && previous.appleId?.toLowerCase() === appleId.toLowerCase() ? previous : {};
  const apple = new Apple({ clientId: keep.clientId, trustToken: keep.trustToken, cookies: keep.cookies, appleId });
  const id = apple.state.clientId;

  const start = await apple.idmsa('GET', '/authorize/signin', {
    query: {
      frame_id: id, skVersion: '7', iframeid: id, client_id: WIDGET_KEY, response_type: 'code',
      redirect_uri: HOME, response_mode: 'web_message', state: id, authVersion: 'latest',
    },
  });
  if (!start.ok) throw new HttpError(`Apple 로그인 페이지가 ${start.status} 로 답했습니다`, start.status, start.body);

  let keys;
  let init;
  for (let attempt = 0; attempt < 2; attempt++) {
    keys = clientKeys();
    init = await apple.idmsa('POST', '/signin/init', {
      json: { a: keys.A.toString('base64'), accountName: appleId, protocols: PROTOCOLS },
    });
    if (attempt > 0 || !initRefusedOnce(init)) break;
  }
  if (!init.ok) throw new HttpError(`Apple 이 로그인을 시작하지 않았습니다 (${init.status})${appleReason(init.body)}`, init.status, init.body);
  const server = parseInit(init.body);
  const key = passwordKey(password, server);
  const { M1, M2 } = proof({ appleId, ...keys, salt: server.salt, B: server.B, key });

  let done = await apple.idmsa('POST', '/signin/complete', {
    query: { isRememberMeEnabled: 'true' },
    json: {
      accountName: appleId,
      c: server.c,
      m1: M1.toString('base64'),
      m2: M2.toString('base64'),
      rememberMe: true,
      trustTokens: apple.state.trustToken ? [apple.state.trustToken] : [],
    },
  });
  if (done.status === 412) {
    // icloudpd: 2단계 인증이 없는 계정은 412 를 주고 repair/complete 로 넘어간다
    done = await apple.idmsa('POST', '/repair/complete', { json: {} });
  }
  if (done.status === 401 || done.status === 403) {
    throw new Error(`Apple ID 나 비밀번호가 맞지 않습니다${appleReason(done.body)}.`);
  }
  if (!done.ok && done.status !== 409) {
    throw new HttpError(`Apple 이 로그인을 끝내지 않았습니다 (${done.status})${appleReason(done.body)}`, done.status, done.body);
  }

  let trusted = false;
  if (done.ok) {
    const { r, trusted: t } = await apple.accountLogin();
    if (!r.ok) throw new HttpError(`iCloud 세션을 열지 못했습니다 (${r.status})${appleReason(r.body)}`, r.status, r.body);
    trusted = t;
  }
  if (!trusted) {
    await twoFactor(apple, { ask, say });
    const trust = await apple.idmsa('GET', '/2sv/trust');
    if (!trust.ok) throw new HttpError(`이 기기를 신뢰하도록 하지 못했습니다 (${trust.status})${appleReason(trust.body)}`, trust.status, trust.body);
    const { r, trusted: t } = await apple.accountLogin();
    if (!r.ok) throw new HttpError(`iCloud 세션을 열지 못했습니다 (${r.status})${appleReason(r.body)}`, r.status, r.body);
    if (!t) throw new Error('2단계 인증 뒤에도 Apple 이 이 세션을 신뢰하지 않습니다. `icloud auth` 를 다시 실행하세요.');
  }
  return { session: apple.session(), http: apple.http, warning: await adpWarning(apple) };
}

// pyicloud base._request_pcs_for_service: isICDRSDisabled 면 고급 데이터 보호가 켜진 계정이다.
async function adpWarning(apple) {
  try {
    const r = await apple.http.call(`${SETUP}/requestWebAccessState`, { method: 'POST', query: serviceParams(apple.state) });
    if (r.body?.isICDRSDisabled === true) {
      return '이 계정은 고급 데이터 보호(Advanced Data Protection)가 켜져 있습니다. 이 CLI 는 그 계정의 Drive 와 미리 알림을 읽지 못할 수 있습니다.';
    }
  } catch {
    // 알림일 뿐이다.
  }
  return undefined;
}

/** drivews, docws, ckdatabasews 요청에 붙이는 query (pyicloud base.params). */
export const serviceParams = (s) => ({ ...CLIENT_PARAMS, clientId: s.clientId, dsid: s.dsid });

/**
 * 저장한 세션을 이어 쓴다 (pyicloud base.authenticate 의 _try_reuse_cached_session, _authenticate_with_token).
 * 쿠키로 /validate, 안 되면 세션 토큰과 신뢰 토큰으로 /accountLogin. 둘 다 4xx 면 SessionExpired.
 * 5xx 나 연결 실패는 세션이 끝났다는 뜻이 아니라서 그대로 오류로 둔다.
 */
export async function resume(saved, hint) {
  const apple = new Apple(saved);
  const expired = (why) => new SessionExpired(`iCloud 세션이 끝났습니다 (${why}). 다시 로그인하세요: ${hint}`);
  if (cookieHeader(apple.http.cookies, `${SETUP}/validate`).includes('X-APPLE-WEBAUTH-TOKEN=')) {
    const r = await apple.http.call(`${SETUP}/validate`, { method: 'POST', body: 'null' });
    if (r.status >= 500) throw new HttpError(`setup.icloud.com/validate 가 ${r.status} 로 답했습니다`, r.status, r.body);
    if (r.ok && apple.applyLogin(r.body)) return { session: apple.session(), http: apple.http };
  }
  if (!apple.state.sessionToken) throw expired('세션 토큰 없음');
  const { r, trusted } = await apple.accountLogin();
  if (r.status >= 500) throw new HttpError(`setup.icloud.com/accountLogin 이 ${r.status} 로 답했습니다`, r.status, r.body);
  if (!r.ok) throw expired(`accountLogin ${r.status}${appleReason(r.body)}`);
  if (!trusted) throw expired('신뢰하지 않는 세션');
  return { session: apple.session(), http: apple.http };
}
