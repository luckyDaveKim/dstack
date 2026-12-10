// 시험용 protobuf 인코더와 미리 알림 TitleDocument 만들기. src/crdt.js 가 푸는 꼴을 거꾸로 만든다.
import { deflateSync, gzipSync } from 'node:zlib';

function varint(n) {
  let v = BigInt.asUintN(64, BigInt(n));
  const out = [];
  for (; v >= 0x80n; v >>= 7n) out.push(Number(v & 0x7fn) | 0x80);
  out.push(Number(v));
  return Buffer.from(out);
}

function fixed(value, size) {
  if (value instanceof Uint8Array) {
    if (value.length !== size) throw new Error(`wire ${size === 8 ? 1 : 5} 값은 ${size}바이트여야 합니다`);
    return Buffer.from(value);
  }
  const b = Buffer.alloc(size);
  if (size === 8) b.writeBigUInt64LE(BigInt.asUintN(64, BigInt(value)));
  else b.writeUInt32LE(Number(value) >>> 0);
  return b;
}

/**
 * 필드 목록 → protobuf 바이트. 필드 하나는 [field, value] 나 { field, wire, value }.
 * wire 를 주지 않으면 value 로 고른다: Number, BigInt 는 0(varint), 글자(utf8)와 Buffer 는 2,
 * 배열은 그 안의 필드 목록을 encode 한 메시지로 2. wire 1, 5 는 8, 4바이트 Buffer 나 수(little-endian)를 받는다.
 */
export function encode(fields) {
  const parts = [];
  for (const f of fields) {
    const { field, wire: w, value } = Array.isArray(f) ? { field: f[0], value: f[1] } : f;
    const wire = w ?? (typeof value === 'number' || typeof value === 'bigint' ? 0 : 2);
    parts.push(varint((BigInt(field) << 3n) | BigInt(wire)));
    if (wire === 0) parts.push(varint(value));
    else if (wire === 2) {
      const b = Array.isArray(value) ? encode(value) : typeof value === 'string' ? Buffer.from(value, 'utf8') : Buffer.from(value);
      parts.push(varint(b.length), b);
    } else if (wire === 1 || wire === 5) parts.push(fixed(value, wire === 1 ? 8 : 4));
    else throw new Error(`encode 는 wire ${wire} 를 만들지 않습니다`);
  }
  return Buffer.concat(parts);
}

// topotext.String. 글자(필드 2)에 substring(필드 3)과 attributeRun(필드 5)을 붙여 실제 문서처럼 다른 필드가 섞이게 한다.
const topotext = (text) => encode([
  [2, text],
  [3, [[2, text.length], [4, 0], [5, 1]]],
  [5, [[1, text.length], [2, [[1, 0]]]]],
]);

/**
 * 미리 알림 TitleDocument 칸 값(base64 글자). Document 안에 Version 하나, 그 data 에 text 의 String.
 * versions 를 주면 text 대신 그 목록으로 Version 을 차례로 만든다. 글자는 그 글자의 String 을 data 로,
 * null 은 data 없는 Version, Buffer 는 data 에 그대로 넣는다. gzip 이 false 면 압축하지 않는다.
 * zlib 이 true 면 gzip 대신 zlib 으로 압축한다 (pyicloud 시험의 실제 응답 꼴, 78 9c 로 시작).
 */
export function titleDocument(text, { gzip = true, zlib = false, versions } = {}) {
  const version = (v) => encode([
    [1, 0],
    [2, 0],
    ...(v === null || v === undefined ? [] : [[3, typeof v === 'string' ? topotext(v) : v]]),
  ]);
  const doc = encode([[1, 0], ...(versions ?? [text]).map((v) => [2, version(v)])]);
  if (zlib) return deflateSync(doc).toString('base64');
  return (gzip ? gzipSync(doc) : doc).toString('base64');
}
