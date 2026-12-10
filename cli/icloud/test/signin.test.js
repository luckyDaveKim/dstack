import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeApple } from './fake-apple.js';

// signin.js 는 불러올 때 주소를 정하므로 가짜 서버를 먼저 띄운다. 서버마다 계정 설정이 달라 주소만 같은 서버를 바꿔 끼운다.
const front = await new FakeApple().start();
process.env.ICLOUD_IDMSA_URL = front.url;
process.env.ICLOUD_SETUP_URL = front.url;
const { signIn, resume } = await import('../src/signin.js');
const { SessionExpired } = await import('../src/auth.js');
const { HttpError } = await import('../src/http.js');

let apple = front;
front.handle = function (req, res) {
  return FakeApple.prototype.handle.call(apple, req, res);
};
test.after(() => front.stop());

function use(options) {
  apple = new FakeApple(options);
  apple.url = front.url;
  return apple;
}

// ask 는 차례대로 답하고, 물은 것을 asked 에 남긴다.
function script(...answers) {
  const asked = [];
  const said = [];
  return {
    asked,
    said,
    ask: async (q) => {
      asked.push(q);
      if (!answers.length) throw new Error(`더 물을 답이 없습니다: ${q}`);
      return answers.shift();
    },
    say: (s) => said.push(s),
  };
}

// Node 의 fetch(undici)는 421 Misdirected Request 를 받으면 같은 요청을 한 번 더 보낸다. 바로 이어진 같은 요청은 하나로 센다.
const paths = () => apple.requests.map((r) => `${r.method} ${r.path}`).filter((p, i, all) => p !== all[i - 1]);

test('signIn: SRP 로 로그인하고 기기 코드로 2단계 인증, 신뢰 토큰과 쿠키를 담은 세션을 돌려준다', async () => {
  use();
  const io = script('123456');
  const { session } = await signIn({ appleId: 'me@example.com', password: 'pw', ...io });
  assert.deepEqual(paths(), [
    'GET /appleauth/auth/authorize/signin',
    'POST /appleauth/auth/signin/init',
    'POST /appleauth/auth/signin/complete',
    'GET /appleauth/auth',
    'PUT /appleauth/auth/verify/trusteddevice/securitycode',
    'POST /appleauth/auth/verify/trusteddevice/securitycode',
    'GET /appleauth/auth/2sv/trust',
    'POST /setup/ws/1/accountLogin',
    'POST /setup/ws/1/requestWebAccessState',
  ]);
  const init = apple.requests[1];
  assert.equal(init.headers['x-apple-widget-key'], 'd39ba9916b7251055b22c7f910e2ea796ee65e98b2ddecea8f5dde8d9d1a815d');
  assert.equal(init.headers['x-apple-oauth-state'], session.clientId);
  assert.equal(init.headers.scnt, 'scnt-0', 'authorize/signin 이 준 scnt 를 다음 요청에 붙인다');
  assert.deepEqual(init.body.protocols, ['s2k', 's2k_fo']);
  assert.deepEqual(apple.requests[2].query, { isRememberMeEnabled: 'true' });
  assert.equal(session.appleId, 'me@example.com');
  assert.equal(session.dsid, '12345678901');
  assert.equal(session.accountCountry, 'KOR');
  assert.ok(apple.sessionTokens.has(session.sessionToken));
  assert.ok(apple.trustTokens.has(session.trustToken));
  assert.deepEqual(session.webservices, { drivews: `${apple.url}/drivews`, docws: `${apple.url}/docws`, ckdatabasews: `${apple.url}/ckdatabasews` });
  assert.ok(session.cookies.some((c) => c.name === 'X-APPLE-WEBAUTH-TOKEN'));
  assert.ok(!JSON.stringify(session).includes('"pw"'), '비밀번호는 세션에 없다');
  assert.ok(!('scnt' in session) && !('sessionId' in session), '로그인 중에만 쓰는 값은 저장하지 않는다');
  assert.match(io.said.join('\n'), /a: •••-••••-••12/);
});

test('signIn: s2k_fo 계정, 첫 signin/init 을 -900007 로 거절하면 한 번 더 보낸다', async () => {
  use({ protocol: 's2k_fo', refuseFirstInit: true });
  await signIn({ appleId: 'me@example.com', password: 'pw', ...script('123456') });
  assert.equal(apple.requests.filter((r) => r.path.endsWith('/signin/init')).length, 2);
});

test('signIn: signin/complete 가 200 이어도 accountLogin 이 신뢰하지 않으면 2단계 인증, 그 전 응답에 Drive 주소가 없어도 된다', async () => {
  use({ completeOk: true });
  const { session } = await signIn({ appleId: 'me@example.com', password: 'pw', ...script('123456') });
  assert.deepEqual(paths().slice(2, 8), [
    'POST /appleauth/auth/signin/complete',
    'POST /setup/ws/1/accountLogin',
    'GET /appleauth/auth',
    'PUT /appleauth/auth/verify/trusteddevice/securitycode',
    'POST /appleauth/auth/verify/trusteddevice/securitycode',
    'GET /appleauth/auth/2sv/trust',
  ]);
  assert.deepEqual(session.webservices, { drivews: `${apple.url}/drivews`, docws: `${apple.url}/docws`, ckdatabasews: `${apple.url}/ckdatabasews` });
});

test('signIn: Drive 주소가 없는 계정도 로그인하고 있는 주소만 저장한다 (Drive 검사는 Drive 명령이 한다)', async () => {
  use({ services: ['ckdatabasews'] });
  const { session } = await signIn({ appleId: 'me@example.com', password: 'pw', ...script('123456') });
  assert.deepEqual(session.webservices, { ckdatabasews: `${apple.url}/ckdatabasews` });
});

test('resume: 0.1.0 세션(drivews, docws 만)은 validate 응답으로 ckdatabasews 를 채운다', async () => {
  use();
  const { session } = await signIn({ appleId: 'me@example.com', password: 'pw', ...script('123456') });
  const old = { ...session, webservices: { drivews: session.webservices.drivews, docws: session.webservices.docws } };
  const live = await resume(old, 'icloud auth');
  assert.equal(live.session.webservices.ckdatabasews, `${apple.url}/ckdatabasews`);
});

test('signIn: 비밀번호가 틀리면 Apple 이 m1 을 거절하고 2단계 인증을 묻지 않는다', async () => {
  use();
  const io = script();
  await assert.rejects(signIn({ appleId: 'me@example.com', password: 'nope', ...io }), /비밀번호가 맞지 않습니다/);
  assert.deepEqual(io.asked, []);
});

test('signIn: 틀린 코드는 다시 묻고, 세 번 틀리면 멈춘다', async () => {
  use();
  const io = script('111111', 'x', '123456');
  await signIn({ appleId: 'me@example.com', password: 'pw', ...io });
  assert.equal(io.asked.length, 3);
  assert.match(io.said.join('\n'), /코드가 맞지 않습니다: Incorrect verification code\./);

  use();
  await assert.rejects(signIn({ appleId: 'me@example.com', password: 'pw', ...script('111111', '222222', '333333') }), /세 번 틀렸습니다/);
});

test('signIn: 글자를 넣으면 그 번호로 SMS 를 보내고, 409 와 valid:true 도 맞는 코드로 본다', async () => {
  use();
  const io = script('a', '123456');
  const { session } = await signIn({ appleId: 'me@example.com', password: 'pw', ...io });
  assert.equal(apple.smsSent, 1);
  assert.deepEqual(apple.requests.find((r) => r.path.endsWith('/verify/phone/securitycode')).body,
    { phoneNumber: { id: 1 }, securityCode: { code: '123456' }, mode: 'sms' });
  assert.match(io.asked[1], /•••-••••-••12 로 받은 코드/);
  assert.ok(apple.trustTokens.has(session.trustToken));
});

test('signIn: 저장한 신뢰 토큰이 살아 있으면 2단계 인증 없이 로그인한다', async () => {
  use();
  const first = await signIn({ appleId: 'me@example.com', password: 'pw', ...script('123456') });
  apple.requests.length = 0;
  const io = script();
  const again = await signIn({ appleId: 'me@example.com', password: 'pw', previous: first.session, ...io });
  assert.deepEqual(io.asked, []);
  assert.deepEqual(apple.requests[2].body.trustTokens, [first.session.trustToken]);
  assert.equal(again.session.clientId, first.session.clientId);
  assert.ok(!paths().some((p) => p.includes('/verify/')));
});

test('resume: 쿠키가 살아 있으면 validate 만, 쿠키가 끝났으면 세션 토큰으로 accountLogin, 둘 다 끝났으면 SessionExpired', async () => {
  use();
  const { session } = await signIn({ appleId: 'me@example.com', password: 'pw', ...script('123456') });

  apple.requests.length = 0;
  await resume(session, 'icloud auth');
  assert.deepEqual(paths(), ['POST /setup/ws/1/validate']);

  apple.expireWeb();
  apple.requests.length = 0;
  const renewed = await resume(session, 'icloud auth');
  assert.deepEqual(paths(), ['POST /setup/ws/1/validate', 'POST /setup/ws/1/accountLogin']);
  assert.equal(apple.requests.find((r) => r.path.endsWith('/accountLogin')).body.trustToken, session.trustToken);
  apple.requests.length = 0;
  await resume(renewed.session, 'icloud auth');
  assert.deepEqual(paths(), ['POST /setup/ws/1/validate'], '새 쿠키를 돌려준 세션은 다음에 validate 만 한다');

  apple.expireAll();
  await assert.rejects(resume(session, 'icloud auth -a me'), (e) => e instanceof SessionExpired && /icloud auth -a me/.test(e.message));
});

test('resume: Apple 이 5xx 면 세션이 끝났다고 하지 않는다', async () => {
  use();
  const { session } = await signIn({ appleId: 'me@example.com', password: 'pw', ...script('123456') });
  apple.status['POST /setup/ws/1/validate'] = 503;
  await assert.rejects(resume(session, 'icloud auth'), (e) => e instanceof HttpError && !(e instanceof SessionExpired) && e.status === 503);
});
