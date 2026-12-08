import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { clientKeys, passwordKey, proof } from '../src/srp.js';

// 기대값은 pysrp(rfc5054_enable, no_username_in_x, SHA256, NG_2048)와 pyicloud SrpPassword 를
// hashlib 과 pow 만으로 옮긴 docs/srp_vector.py 로 만들었다 (python3 -I docs/srp_vector.py 로 다시 볼 수 있다).
// 그 스크립트는 서버 쪽 S 도 따로 계산해 클라이언트 S 와 같은지 확인한다.
const sha = (s) => createHash('sha256').update(s).digest();
const a = Buffer.concat(Array(8).fill(sha('client-a')));
const salt = sha('salt').subarray(0, 16);
const appleId = 'me@example.com';
const password = 'correct horse 비밀';
const A = 'eCwVLBlaMuJIMpFQ1N9oveEoovdgsKoad/xf3c5z9s8cpyaoLPxOsO2cPuC0JPOB47Vus0u/jFYcaXAQpdGbuYIxG2e92e1DtDQBtzg2HbmdATQKDU81Fd/mLiRNVcdcK1DkeAonL4VvcP/3EBFB3pQiWRvXnpQ7/bcB0uICo4wWVb8pNMbwcB8O4mhbWoFtWus58lkEFhG3ghW9rqxxlUkoUP48HxvmoTVGmHW+57N8VMaQLUy4+tMm0Sn6MXGgaUze1kJxQsDAUAnTmUU4lpTr2AKW6tjPrnr4lSeDBSA+xbJHdfDc6HU7cm2kckCQnFgroS2qdJzInUxxole6kQ==';

const VECTORS = [
  {
    protocol: 's2k',
    key: 'f6f9ec00e9adef009cd93469d5bb45125158bc21a26ca25951a35a775f3b41dd',
    B: 'QjehoXX1q8cLkSxPcrfvUDcuBzWc5wMBU7+17e66rAtNeWC33z5s0Ta0Kt8dXHYiDh6ux++DKkVN4o/w2N153PUSEAZLTJlpmGOL0sR7JXyAyYFrfj4qjVMpRbbTeb5agX2YdkhYgwg4jVZBhZid+KPkWg8Egn+20P9FzrojgQ2tVKp6mj4AM+CcvCsn/pfncDV9XWQUzcxp7XVQ56Gg0gamh9uQR72u1gql5IthNhZRBB/P352bGPckF4BLgSdqKGZbBYTgq4li94LZfeP64ipD4HuI6182o3mVGKIjmqlLPIMF6gO0HkuZET2KWMmBUORA4KgMWpLetQe1O46+DA==',
    M1: 'GM99ptv/QkfSfYA96FGoGja7gX3QDOOTVodcCWxGGqg=',
    M2: '2+fyQGLQKgdJoUo4lASfGz4A8U7qkSViPfITuxamVQc=',
  },
  {
    protocol: 's2k_fo',
    key: '805025562c7c781f445a62712211782605eb573fac172ecd57e4348fa49d1150',
    B: 'DQ5riJs3URzxRXUq9ER/gHQwU1Y3GQp2L0Gasf2M5bf0Q1WwulFp2MSxiQG8dPE3MLr+Ogr3v3orvZXI8lbvT1NuFw1pdhSvL6+i0ih0HIUX3Cv4f7mXhH40STMO524Aqccp4/CKGi/uEspkxbg3jyImgn8yAf8yciTSmYxsiHUlOpu3QRNgtr2smpB0XbIX0/6kZV3+i4QYtXdWSd0/wJ95MZ45maSUFXSRRP4oySbi4And5uvzQUzjJxhn17IWbaASakLg/JEexoyU2JflMqAbwtNtPeOH7nHG4Cy8HKXzOamvYnb5D6IiSPYmiMlQ/tYyDxNCz+iHTqblgMgloQ==',
    M1: '4Wc2jbv5GSMvUpyPF6A7gb4bmPPbeU3cqVe2UMvHjm4=',
    M2: 'UO7FxH/iXovE3sS5NQR0R/aAPlzX++sAApLsQZzFxhE=',
  },
];

test('clientKeys: 같은 a 면 pysrp 와 같은 A', () => {
  assert.equal(clientKeys(a).A.toString('base64'), A);
});

test('clientKeys: a 를 주지 않으면 매번 다른 A', () => {
  assert.notEqual(clientKeys().A.toString('hex'), clientKeys().A.toString('hex'));
});

for (const v of VECTORS) {
  test(`passwordKey ${v.protocol}: PBKDF2-SHA256 결과가 pyicloud SrpPassword 와 같다`, () => {
    assert.equal(passwordKey(password, { protocol: v.protocol, salt, iterations: 1000 }).toString('hex'), v.key);
  });

  test(`proof ${v.protocol}: m1, m2 가 pysrp 와 같다`, () => {
    const keys = clientKeys(a);
    const key = passwordKey(password, { protocol: v.protocol, salt, iterations: 1000 });
    const { M1, M2 } = proof({ appleId, ...keys, salt, B: Buffer.from(v.B, 'base64'), key });
    assert.equal(M1.toString('base64'), v.M1);
    assert.equal(M2.toString('base64'), v.M2);
  });
}

test('passwordKey: s2k 와 s2k_fo 는 다른 키, 모르는 방식은 오류', () => {
  const s2k = passwordKey(password, { protocol: 's2k', salt, iterations: 1000 });
  const fo = passwordKey(password, { protocol: 's2k_fo', salt, iterations: 1000 });
  assert.notEqual(s2k.toString('hex'), fo.toString('hex'));
  assert.throws(() => passwordKey(password, { protocol: 's2k_xx', salt, iterations: 1000 }), /s2k_xx/);
});

test('proof: 비밀번호가 다르면 m1 이 다르다', () => {
  const keys = clientKeys(a);
  const B = Buffer.from(VECTORS[0].B, 'base64');
  const wrong = passwordKey('wrong', { protocol: 's2k', salt, iterations: 1000 });
  assert.notEqual(proof({ appleId, ...keys, salt, B, key: wrong }).M1.toString('base64'), VECTORS[0].M1);
});

test('proof: B 가 N 의 배수(0)면 멈춘다', () => {
  assert.throws(() => proof({ appleId, ...clientKeys(a), salt, B: Buffer.alloc(256), key: Buffer.alloc(32) }), /SRP/);
});
