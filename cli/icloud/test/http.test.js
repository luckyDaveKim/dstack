import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cookieHeader, storeCookies } from '../src/http.js';

const now = Date.parse('2026-12-01T00:00:00Z');
const setup = 'https://setup.icloud.com/setup/ws/1/accountLogin';

test('쿠키: setup.icloud.com 이 Domain=.icloud.com 으로 준 쿠키는 drivews 로 가고 다른 도메인으로는 안 간다', () => {
  const jar = storeCookies([], [
    'X-APPLE-WEBAUTH-USER="v=1:s=1:d=123";Expires=Fri, 12-Jan-2027 05:06:31 GMT;Path=/;Domain=.icloud.com;Secure;HttpOnly',
    'X-APPLE-WEBAUTH-TOKEN="v=2:t=AAA";Path=/;Domain=.icloud.com;Secure;HttpOnly',
    'host-only=1; Path=/',
  ], setup, now);
  assert.equal(
    cookieHeader(jar, 'https://p61-drivews.icloud.com/retrieveItemDetailsInFolders', now),
    'X-APPLE-WEBAUTH-USER="v=1:s=1:d=123"; X-APPLE-WEBAUTH-TOKEN="v=2:t=AAA"',
  );
  assert.equal(cookieHeader(jar, 'https://setup.icloud.com/setup/ws/1/validate', now).split('; ').length, 3);
  assert.equal(cookieHeader(jar, 'https://example.com/', now), '');
  assert.equal(cookieHeader(jar, 'http://p61-drivews.icloud.com/', now), '', 'Secure 쿠키는 http 로 보내지 않는다');
});

test('쿠키: 지난 쿠키와 Max-Age=0 은 지우고, 같은 이름은 바꾸고, 요청 호스트 밖 도메인은 받지 않는다', () => {
  let jar = storeCookies([], ['a=1; Path=/; Domain=icloud.com', 'b=1; Path=/; Max-Age=60'], setup, now);
  jar = storeCookies(jar, ['a=2; Path=/; Domain=icloud.com', 'b=; Path=/; Max-Age=0', 'c=1; Domain=apple.com'], setup, now);
  assert.equal(cookieHeader(jar, setup, now), 'a=2');
  const later = storeCookies([], ['d=1; Path=/; Max-Age=60'], setup, now);
  assert.equal(cookieHeader(later, setup, now + 61_000), '');
});

test('쿠키: Path 가 맞는 요청에만', () => {
  const jar = storeCookies([], ['p=1; Path=/appleauth'], 'https://idmsa.apple.com/appleauth/auth/signin/init', now);
  assert.equal(cookieHeader(jar, 'https://idmsa.apple.com/appleauth/auth/2sv/trust', now), 'p=1');
  assert.equal(cookieHeader(jar, 'https://idmsa.apple.com/appleauthx', now), '');
});
