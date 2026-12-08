// Apple 로그인(idmsa signin/init, signin/complete)이 쓰는 SRP-6a.
// pyicloud 가 쓰는 pysrp 를 rfc5054_enable(), no_username_in_x(), SHA256, NG_2048 로 둔 것과 같다.
// 식과 출처는 docs/protocol.md 의 "SRP" 절에 있다.
import { createHash, pbkdf2Sync, randomBytes } from 'node:crypto';

// RFC 5054 2048-bit 군 (pysrp _ng_const NG_2048), g = 2
const N = BigInt(`0x${[
  'AC6BDB41324A9A9BF166DE5E1389582FAF72B6651987EE07FC3192943DB56050A37329CBB4',
  'A099ED8193E0757767A13DD52312AB4B03310DCD7F48A9DA04FD50E8083969EDB767B0CF60',
  '95179A163AB3661A05FBD5FAAAE82918A9962F0B93B855F97993EC975EEAA80D740ADBF4FF',
  '747359D041D5C33EA71D281E446B14773BCA97B43A23FB801676BD207A436C6481F1D2B907',
  '8717461A5B9D32E688F87748544523B524B0D57D5EA77A2775D2ECFA032CFBDBF52FB37861',
  '60279004E57AE6AF874E7303CE53299CCC041C7BC308D82A5698F3A8D0C38271AE35F8E9DB',
  'FBB694B5C803D89F7AE435DE236D525F54759B65E372FCD68EF20FA7111F9E4AFF73',
].join('')}`);
const g = 2n;
const WIDTH = 256;

export const PROTOCOLS = ['s2k', 's2k_fo'];

const sha256 = (...parts) => {
  const h = createHash('sha256');
  for (const p of parts) h.update(p);
  return h.digest();
};

// pysrp long_to_bytes: 앞의 0 없는 big-endian
const toBytes = (n) => {
  const hex = n.toString(16);
  return Buffer.from(hex.length % 2 ? `0${hex}` : hex, 'hex');
};
const toBig = (buf) => BigInt(`0x${buf.toString('hex') || '0'}`);
const pad = (buf) => Buffer.concat([Buffer.alloc(WIDTH - buf.length), buf]);

function modPow(base, exp, mod) {
  let result = 1n;
  let b = ((base % mod) + mod) % mod;
  let e = exp;
  while (e > 0n) {
    if (e & 1n) result = (result * b) % mod;
    b = (b * b) % mod;
    e >>= 1n;
  }
  return result;
}

const k = toBig(sha256(toBytes(N), pad(toBytes(g))));
// H(N) xor H(PAD(g))
const hNxorG = (() => {
  const hN = sha256(toBytes(N));
  const hg = sha256(pad(toBytes(g)));
  return Buffer.from(hN.map((x, i) => x ^ hg[i]));
})();

/**
 * 비밀번호 → SRP 의 P. signin/init 이 준 protocol, salt, iteration 으로 만든다.
 * s2k 는 SHA256(비밀번호) 바이트를, s2k_fo 는 그 16진 글자를 PBKDF2-SHA256 에 넣는다.
 */
export function passwordKey(password, { protocol, salt, iterations }) {
  const digest = sha256(Buffer.from(password, 'utf8'));
  if (!PROTOCOLS.includes(protocol)) throw new Error(`Apple 이 모르는 비밀번호 방식을 요구합니다: ${protocol}`);
  const input = protocol === 's2k_fo' ? Buffer.from(digest.toString('hex'), 'ascii') : digest;
  return pbkdf2Sync(input, salt, iterations, 32, 'sha256');
}

/** 클라이언트 임시 키. a 는 맨 윗비트를 켠 256바이트 난수 (pysrp get_random_of_length). */
export function clientKeys(aBytes = randomBytes(WIDTH)) {
  const raw = Buffer.from(aBytes);
  raw[0] |= 0x80;
  const a = toBig(raw);
  return { a, A: toBytes(modPow(g, a, N)) };
}

/**
 * signin/complete 에 보낼 m1, m2.
 * x = H(salt | H(":" | P)), u = H(PAD(A) | PAD(B)), S = (B - k*g^x)^(a + u*x), K = H(S),
 * M1 = H(H(N) xor H(PAD(g)) | H(appleId) | salt | A | B | K), M2 = H(A | M1 | K)
 */
export function proof({ appleId, a, A, salt, B, key }) {
  const An = toBig(A);
  const Bn = toBig(B);
  if (Bn % N === 0n) throw new Error('Apple 이 준 SRP 값(B)이 잘못되었습니다.');
  const Ab = toBytes(An);
  const Bb = toBytes(Bn);
  const u = toBig(sha256(pad(Ab), pad(Bb)));
  if (u === 0n) throw new Error('Apple 이 준 SRP 값(u)이 잘못되었습니다.');
  const x = toBig(sha256(salt, sha256(Buffer.from(':'), key)));
  const S = modPow(Bn - k * modPow(g, x, N), a + u * x, N);
  const K = sha256(toBytes(S));
  const M1 = sha256(hNxorG, sha256(Buffer.from(appleId, 'utf8')), salt, Ab, Bb, K);
  const M2 = sha256(Ab, M1, K);
  return { M1, M2 };
}
