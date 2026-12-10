// idmsa.apple.com, setup.icloud.com, drivews, docws, ckdatabasews(미리 알림) 를 흉내 내는 가짜 서버.
// SRP 는 서버 쪽 식(pysrp Verifier)으로 클라이언트의 m1, m2 를 실제로 확인한다. src/srp.js 를 쓰지 않는다.
// 받은 요청은 requests 에 남겨 시험이 "Apple 에 무엇을 보냈는지" 볼 수 있게 한다.
import { createHash, pbkdf2Sync, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { listRecord, reminderRecord } from './reminder-records.js';

const N = BigInt('0xAC6BDB41324A9A9BF166DE5E1389582FAF72B6651987EE07FC3192943DB56050A37329CBB4A099ED8193E0757767A13DD52312AB4B03310DCD7F48A9DA04FD50E8083969EDB767B0CF6095179A163AB3661A05FBD5FAAAE82918A9962F0B93B855F97993EC975EEAA80D740ADBF4FF747359D041D5C33EA71D281E446B14773BCA97B43A23FB801676BD207A436C6481F1D2B9078717461A5B9D32E688F87748544523B524B0D57D5EA77A2775D2ECFA032CFBDBF52FB3786160279004E57AE6AF874E7303CE53299CCC041C7BC308D82A5698F3A8D0C38271AE35F8E9DBFBB694B5C803D89F7AE435DE236D525F54759B65E372FCD68EF20FA7111F9E4AFF73');
const H = (...xs) => xs.reduce((h, x) => h.update(x), createHash('sha256')).digest();
const big = (b) => BigInt(`0x${b.toString('hex') || '0'}`);
const bytes = (n) => {
  const h = n.toString(16);
  return Buffer.from(h.length % 2 ? `0${h}` : h, 'hex');
};
const pad = (b) => Buffer.concat([Buffer.alloc(256 - b.length), b]);
const pow = (b, e, m) => {
  let r = 1n;
  b %= m;
  for (; e > 0n; e >>= 1n, b = (b * b) % m) if (e & 1n) r = (r * b) % m;
  return r;
};

function verifier({ password, protocol, iterations, salt }) {
  let p = H(Buffer.from(password));
  if (protocol === 's2k_fo') p = Buffer.from(p.toString('hex'));
  const key = pbkdf2Sync(p, salt, iterations, 32, 'sha256');
  return pow(2n, big(H(salt, H(Buffer.from(':'), key))), N);
}

const ROOT = 'FOLDER::com.apple.CloudDocs::root';
const OBSIDIAN = 'FOLDER::iCloud.md.obsidian::documents';

/** 기본 Drive: 루트에 Documents 와 Keynote, Obsidian 은 앱 보관함 목록에만 있다. */
export function defaultDrive() {
  const file = (zone, id, name, extension, content, extra = {}) => ({
    drivewsid: `FILE::${zone}::${id}`, docwsid: id, zone, name, extension, type: 'FILE',
    size: Buffer.byteLength(content), dateModified: '2026-12-01T09:00:00Z', etag: `${id}::1`, content, ...extra,
  });
  const folder = (zone, id, name, children, type = 'FOLDER') => ({
    drivewsid: id.startsWith('FOLDER::') ? id : `FOLDER::${zone}::${id}`, docwsid: id.split('::').pop(), zone, name, type, etag: '1', children,
  });
  const z = 'iCloud.md.obsidian';
  const vault = folder(z, 'V1', 'MyVault', [
    file(z, 'N1', 'Note', 'md', '# Note\n'),
    file(z, 'E1', 'empty', 'md', ''),
    folder(z, 'D1', 'Daily', [file(z, 'N2', '2026-12-01', 'md', 'today\n')]),
    folder(z, 'O1', '.obsidian', [file(z, 'A1', 'app', 'json', '{}')]),
  ]);
  const obsidian = folder(z, OBSIDIAN, 'Obsidian', [vault], 'APP_LIBRARY');
  const keynote = folder('com.apple.Keynote', 'FOLDER::com.apple.Keynote::documents', 'Keynote', [], 'APP_LIBRARY');
  const docs = folder('com.apple.CloudDocs', 'DOCS', 'Documents', [
    file('com.apple.CloudDocs', 'R1', 'report', 'pdf', 'PDF', { dateModified: '2026-11-30T01:02:03Z' }),
  ]);
  const root = folder('com.apple.CloudDocs', ROOT, '', [docs, keynote]);
  return { root, apps: [keynote, obsidian] };
}

/** 기본 미리 알림: 목록 둘과 그룹 하나, 끝난 것 하나, 최근 삭제된 것 하나, 지운 레코드 하나, 하위 항목 하나. changes/zone 이 이 차례로 준다. */
export function defaultReminders() {
  return [
    listRecord('L-TODO', '할 일'),
    listRecord('L-SHOP', '장보기'),
    listRecord('L-GROUP', '그룹', { group: true }),
    reminderRecord('R-REPORT', '보고서', { list: 'L-TODO', due: Date.parse('2026-12-10T06:00:00Z'), timeZone: 'Asia/Seoul', priority: 1, flagged: true, notes: '3쪽까지' }),
    reminderRecord('R-MILK', '우유', { list: 'L-SHOP', due: Date.parse('2026-12-10T00:00:00Z'), allDay: true }),
    reminderRecord('R-DONE', '끝난 일', { list: 'L-TODO', completed: Date.parse('2026-12-09T01:00:00Z') }),
    reminderRecord('R-TRASH', '휴지통', { list: 'L-TODO', deleted: true }),
    { recordName: 'R-GONE', deleted: true },
    reminderRecord('R-TAX', '세금', { list: 'L-TODO', due: Date.parse('2026-12-01T00:00:00Z'), allDay: true }),
    reminderRecord('R-SKIM', '저지방', { list: 'L-SHOP', parent: 'R-MILK' }),
  ];
}

export class FakeApple {
  constructor({
    appleId = 'me@example.com', password = 'pw', protocol = 's2k', code = '123456',
    phones = [{ id: 1, obfuscatedNumber: '•••-••••-••12' }], refuseFirstInit = false, completeOk = false,
    services = ['drivews', 'docws', 'ckdatabasews'],
  } = {}) {
    // completeOk: 2단계 인증 전에도 signin/complete 가 200 과 세션 토큰을 주고, accountLogin 은 신뢰하지 않으며
    // Drive 주소를 빼고 준다 (icloudpd vcr 2fa_flow_valid_code.yml, pyicloud base.py:861).
    // services: 신뢰한 accountLogin, validate 응답의 webservices 에 넣을 서비스
    Object.assign(this, { appleId, password, protocol, code, phones, refuseFirstInit, completeOk, services });
    this.iterations = 1000;
    this.salt = randomBytes(16);
    this.v = verifier(this);
    this.drive = defaultDrive();
    this.reminders = defaultReminders();
    this.pageSize = 3;
    this.requests = [];
    this.sessionTokens = new Set();
    this.trustTokens = new Set();
    this.webTokens = new Set();
    this.smsSent = 0;
    this.status = {};
  }

  async start() {
    this.server = createServer((req, res) => this.handle(req, res).catch((e) => {
      res.writeHead(500);
      res.end(String(e.stack));
    }));
    await new Promise((r) => this.server.listen(0, '127.0.0.1', r));
    this.url = `http://127.0.0.1:${this.server.address().port}`;
    return this;
  }

  stop() {
    this.server.closeAllConnections();
    return new Promise((r) => this.server.close(r));
  }

  /** 웹 쿠키(X-APPLE-WEBAUTH-TOKEN)만 끝낸다. 세션 토큰으로는 다시 열린다. */
  expireWeb() {
    this.webTokens.clear();
  }

  /** 웹 쿠키와 세션 토큰을 모두 끝낸다. 다시 로그인해야 한다. */
  expireAll() {
    this.webTokens.clear();
    this.sessionTokens.clear();
  }

  find(drivewsid, node = this.drive.root) {
    if (node.drivewsid === drivewsid) return node;
    for (const c of node.children ?? []) {
      const hit = this.find(drivewsid, c);
      if (hit) return hit;
    }
    for (const app of node === this.drive.root ? this.drive.apps : []) {
      const hit = this.find(drivewsid, app);
      if (hit) return hit;
    }
    return null;
  }

  wire(node, parentId) {
    const { children, content, ...rest } = node;
    return { ...rest, parentId };
  }

  async handle(req, res) {
    const url = new URL(req.url, this.url);
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString();
    let body = null;
    try {
      body = raw ? JSON.parse(raw) : null;
    } catch {
      body = raw;
    }
    this.requests.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), headers: req.headers, body });
    const send = (status, data, headers = {}) => {
      res.writeHead(status, { 'Content-Type': 'application/json', ...headers });
      res.end(data === undefined ? '' : typeof data === 'string' || Buffer.isBuffer(data) ? data : JSON.stringify(data));
    };
    const cookies = Object.fromEntries((req.headers.cookie ?? '').split('; ').filter(Boolean).map((c) => c.split(/=(.*)/s).slice(0, 2)));
    const webOk = this.webTokens.has(cookies['X-APPLE-WEBAUTH-TOKEN']);
    const forced = this.status[`${req.method} ${url.pathname}`];
    if (forced) return send(forced, { error: 'forced' });
    const key = `${req.method} ${url.pathname}`;
    const A = '/appleauth/auth';

    if (key === `GET ${A}/authorize/signin`) return send(200, '<html></html>', { 'Content-Type': 'text/html', scnt: 'scnt-0' });
    if (key === `POST ${A}/signin/init`) {
      if (this.refuseFirstInit) {
        this.refuseFirstInit = false;
        return send(400, { serviceErrors: [{ code: '-900007' }] }, { scnt: 'scnt-1' });
      }
      if (body.accountName !== this.appleId || !body.protocols?.includes(this.protocol)) return send(400, { serviceErrors: [{ code: '-1' }] });
      this.A = big(Buffer.from(body.a, 'base64'));
      this.b = big(randomBytes(32));
      const k = big(H(bytes(N), pad(bytes(2n))));
      this.B = (k * this.v + pow(2n, this.b, N)) % N;
      // Apple 은 JSON 을 text/html 로 준다 (icloudpd vcr 2fa_flow_valid_code.yml)
      return send(200, { iteration: this.iterations, salt: this.salt.toString('base64'), protocol: this.protocol, b: bytes(this.B).toString('base64'), c: 'c-1' },
        { 'Content-Type': 'text/html;charset=UTF-8', scnt: 'scnt-2' });
    }
    if (key === `POST ${A}/signin/complete`) {
      const u = big(H(pad(bytes(this.A)), pad(bytes(this.B))));
      const S = pow(this.A * pow(this.v, u, N), this.b, N);
      const K = H(bytes(S));
      const hN = H(bytes(N));
      const hg = H(pad(bytes(2n)));
      const M1 = H(Buffer.from(hN.map((x, i) => x ^ hg[i])), H(Buffer.from(this.appleId)), this.salt, bytes(this.A), bytes(this.B), K);
      const M2 = H(bytes(this.A), M1, K);
      if (body.c !== 'c-1' || body.m1 !== M1.toString('base64') || body.m2 !== M2.toString('base64')) {
        return send(401, { serviceErrors: [{ code: '-20101', message: 'Your Apple ID or password was incorrect.' }] });
      }
      const sid = `sess-${randomBytes(4).toString('hex')}`;
      const headers = { 'X-Apple-ID-Session-Id': sid, scnt: 'scnt-3', 'X-Apple-ID-Account-Country': 'KOR' };
      if (body.trustTokens?.some((t) => this.trustTokens.has(t))) {
        const token = `st-${randomBytes(4).toString('hex')}`;
        this.sessionTokens.add(token);
        return send(200, { authType: 'hsa2' }, { ...headers, 'X-Apple-Session-Token': token });
      }
      this.pendingSession = sid;
      if (this.completeOk) {
        const token = `st-${randomBytes(4).toString('hex')}`;
        this.sessionTokens.add(token);
        return send(200, { authType: 'hsa2' }, { ...headers, 'X-Apple-Session-Token': token });
      }
      return send(409, { authType: 'hsa2' }, headers);
    }
    const authed = req.headers['x-apple-id-session-id'] === this.pendingSession && req.headers.scnt === 'scnt-3';
    if (key === `GET ${A}`) {
      const boot = { direct: { twoSV: { bridgeInitiateData: { phoneNumberVerification: { trustedPhoneNumbers: this.phones } } } } };
      return send(authed ? 200 : 401, `<html><script type="application/json" class="boot_args">${JSON.stringify(boot)}</script></html>`, { 'Content-Type': 'text/html' });
    }
    if (key === `PUT ${A}/verify/trusteddevice/securitycode`) return send(authed ? 204 : 401);
    if (key === `POST ${A}/verify/trusteddevice/securitycode`) {
      if (authed && body.securityCode?.code === this.code) {
        this.verified = true;
        return send(204);
      }
      return send(400, { service_errors: [{ code: '-21669', message: 'Incorrect verification code.' }], hasError: true });
    }
    if (key === `PUT ${A}/verify/phone`) {
      if (!authed || !this.phones.some((p) => p.id === body.phoneNumber?.id) || body.mode !== 'sms') return send(400, {});
      this.smsSent++;
      return send(200, {});
    }
    if (key === `POST ${A}/verify/phone/securitycode`) {
      // Apple 은 맞는 SMS 코드에도 409 와 valid:true 로 답할 때가 있다 (icloudpd _sms_code_is_valid)
      if (authed && this.smsSent && body.securityCode?.code === this.code) {
        this.verified = true;
        return send(409, { securityCode: { valid: true } });
      }
      return send(400, { securityCode: { valid: false } });
    }
    if (key === `GET ${A}/2sv/trust`) {
      if (!authed || !this.verified) return send(401, {});
      const token = `st-${randomBytes(4).toString('hex')}`;
      const trust = `HSARMTKN-${randomBytes(4).toString('hex')}`;
      this.sessionTokens.add(token);
      this.trustTokens.add(trust);
      return send(204, undefined, { 'X-Apple-Session-Token': token, 'X-Apple-TwoSV-Trust-Token': trust });
    }

    const S = '/setup/ws/1';
    const loginBody = (trusted) => ({
      dsInfo: { dsid: '12345678901', hsaVersion: 2 },
      hsaTrustedBrowser: trusted,
      hsaChallengeRequired: !trusted,
      webservices: trusted || !this.completeOk
        ? Object.fromEntries(this.services.map((s) => [s, { url: `${this.url}/${s}`, status: 'active' }]))
        : { findme: { url: 'x' } },
    });
    const webCookie = () => {
      const t = `v=2:t=${randomBytes(4).toString('hex')}`;
      this.webTokens.add(`"${t}"`);
      return `X-APPLE-WEBAUTH-TOKEN="${t}";Path=/;HttpOnly`;
    };
    if (key === `POST ${S}/accountLogin`) {
      if (!this.sessionTokens.has(body.dsWebAuthToken)) return send(421, { success: false, error: 'Invalid token' });
      return send(200, loginBody(this.trustTokens.has(body.trustToken)), { 'Set-Cookie': webCookie() });
    }
    if (key === `POST ${S}/validate`) {
      if (!webOk) return send(421, { success: false, error: 'Missing X-APPLE-WEBAUTH-TOKEN cookie' });
      return send(200, loginBody(true));
    }
    if (key === `POST ${S}/requestWebAccessState`) return send(200, { isICDRSDisabled: false, isDeviceConsentedForPCS: true });

    if (url.pathname.startsWith('/drivews/') || url.pathname.startsWith('/docws/') || url.pathname.startsWith('/ckdatabasews/')) {
      if (!webOk) return send(401, { error: 'unauthorized' });
      if (url.searchParams.get('dsid') !== '12345678901') return send(400, { error: 'dsid' });
    }
    // CloudKit changes/zone: syncToken 은 몇 번째 레코드부터인지를 담는다. pageSize 개씩 준다.
    if (key === 'POST /ckdatabasews/database/1/com.apple.reminders/production/private/changes/zone') {
      return send(200, {
        zones: body.zones.map((z) => {
          const zoneID = { zoneName: z.zoneID.zoneName, ownerRecordName: '_owner', zoneType: 'REGULAR_CUSTOM_ZONE' };
          if (z.zoneID.zoneName !== 'Reminders') return { zoneID, serverErrorCode: 'ZONE_NOT_FOUND', reason: 'Zone does not exist' };
          const from = z.syncToken ? Number(z.syncToken.split('-')[1]) : 0;
          const to = Math.min(from + Math.min(this.pageSize, body.resultsLimit ?? 200), this.reminders.length);
          return { zoneID, syncToken: `tok-${to}`, moreComing: to < this.reminders.length, records: this.reminders.slice(from, to) };
        }),
      });
    }
    if (key === 'POST /drivews/retrieveItemDetailsInFolders') {
      return send(200, body.map(({ drivewsid }) => {
        const node = this.find(drivewsid);
        if (!node || !node.children) return { drivewsid, status: 'ID_INVALID' };
        const items = node.children.map((c) => this.wire(c, node.drivewsid));
        return { ...this.wire(node), items, numberOfItems: items.length };
      }));
    }
    if (key === 'GET /drivews/retrieveAppLibraries') return send(200, { items: this.drive.apps.map((a) => this.wire(a, ROOT)) });
    const dl = url.pathname.match(/^\/docws\/ws\/([^/]+)\/download\/by_id$/);
    if (req.method === 'GET' && dl) {
      const id = url.searchParams.get('document_id');
      const node = this.findFile(dl[1], id);
      if (!node) return send(404, { error: 'not found' });
      if (node.size === 0) return send(400, { error: 'empty' });
      return send(200, { document_id: id, data_token: { url: `${this.url}/content/${dl[1]}/${id}?o=sig`, token: 't' }, double_etag: node.etag });
    }
    const content = url.pathname.match(/^\/content\/([^/]+)\/([^/]+)$/);
    if (req.method === 'GET' && content) {
      const node = this.findFile(content[1], content[2]);
      return node ? send(200, node.content, { 'Content-Type': 'application/octet-stream' }) : send(404, {});
    }
    return send(404, { error: `no route ${key}` });
  }

  findFile(zone, docwsid) {
    const walk = (n) => {
      if (n.type === 'FILE' && n.zone === zone && n.docwsid === docwsid) return n;
      for (const c of n.children ?? []) {
        const hit = walk(c);
        if (hit) return hit;
      }
      return null;
    };
    return [this.drive.root, ...this.drive.apps].map(walk).find(Boolean) ?? null;
  }
}
