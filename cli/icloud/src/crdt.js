// 미리 알림 CloudKit 레코드의 TitleDocument, NotesDocument 칸 값을 글자로 푼다. 읽기만 한다.
// 칸 값은 base64 글자이고, 풀면 zlib 이나 gzip 으로 압축한 protobuf 다. Apple Notes 와 같은 CRDT 문서 꼴이며 .proto 없이 쓰는 필드만 읽는다.
//   versioned_document.Document  1 serializationVersion(varint), 2 version(Version, 여럿)
//   versioned_document.Version   1 serializationVersion(varint), 2 minimumSupportedVersion(varint), 3 data(bytes)
//   topotext.String (data 를 푼 것)  2 string(utf8), 3 substring(여럿), 4 timestamp, 5 attributeRun(여럿) 등
// 글자는 data(필드 3)가 있는 첫 Version 의 String 필드 2 다. pyicloud 도 version[0] 을 쓴다
// (pyicloud services/reminders/_protocol.py). String 의 다른 필드(attributeRun 등)는 풀지 않는다.
import { gunzipSync, inflateSync } from 'node:zlib';

const MAX_FIELD = 2n ** 29n - 1n;
const SAFE = BigInt(Number.MAX_SAFE_INTEGER);

const fail = (why, pos) => new Error(`protobuf 를 풀지 못했습니다: ${why} (위치 ${pos})`);

/** pos 에서 varint 하나를 읽어 [값(64비트 BigInt), 다음 위치]. */
function varint(buf, pos) {
  let n = 0n;
  for (let i = 0; i < 10; i++) {
    if (pos + i >= buf.length) throw fail('varint 가 버퍼 끝에서 잘렸습니다', pos);
    const b = buf[pos + i];
    n |= BigInt(b & 0x7f) << BigInt(7 * i);
    if (b < 0x80) return [BigInt.asUintN(64, n), pos + i + 1];
  }
  throw fail('varint 가 10바이트를 넘습니다', pos);
}

const asBuffer = (u8) => (Buffer.isBuffer(u8) ? u8 : Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength));

/**
 * protobuf 바이트 → [{ field, wire, value }]. 나온 차례대로 담고, 같은 필드가 여럿이면 여럿 다 담는다.
 * value: wire 0(varint)은 Number (Number.MAX_SAFE_INTEGER 를 넘으면 BigInt), wire 1 은 8바이트 Buffer,
 * wire 2 는 Buffer (buf 의 subarray, 복사하지 않는다), wire 5 는 4바이트 Buffer.
 * group(wire 3, 4), 모르는 wire, 버퍼 끝을 넘는 길이, 10바이트를 넘는 varint, field 0 은 Error.
 */
export function readProto(buf) {
  if (!(buf instanceof Uint8Array)) throw new Error('protobuf 를 풀지 못했습니다: Buffer 가 아닙니다');
  const b = asBuffer(buf);
  const out = [];
  let pos = 0;
  while (pos < b.length) {
    const start = pos;
    let tag;
    [tag, pos] = varint(b, pos);
    const field = tag >> 3n;
    const wire = Number(tag & 7n);
    if (field === 0n || field > MAX_FIELD) throw fail(`field 번호 ${field} 는 쓸 수 없습니다`, start);
    let value;
    if (wire === 0) {
      let n;
      [n, pos] = varint(b, pos);
      value = n <= SAFE ? Number(n) : n;
    } else if (wire === 2) {
      let len;
      [len, pos] = varint(b, pos);
      if (len > BigInt(b.length - pos)) throw fail(`길이(${len})가 버퍼 끝을 넘습니다`, start);
      value = b.subarray(pos, pos + Number(len));
      pos += Number(len);
    } else if (wire === 1 || wire === 5) {
      const size = wire === 1 ? 8 : 4;
      if (pos + size > b.length) throw fail(`${size}바이트 값(wire ${wire})이 버퍼 끝에서 잘렸습니다`, start);
      value = b.subarray(pos, pos + size);
      pos += size;
    } else if (wire === 3 || wire === 4) {
      throw fail(`group(wire ${wire})은 다루지 않습니다`, start);
    } else {
      throw fail(`모르는 wire ${wire}`, start);
    }
    out.push({ field: Number(field), wire, value });
  }
  return out;
}

/**
 * base64 글자나 Buffer → Buffer. 앞 두 바이트가 gzip(1f 8b)이나 zlib(78 로 시작하고 헤더 검사를 통과) 머리면 풀고,
 * 아니면 그대로 돌려준다.
 */
export function unpack(value) {
  let buf;
  if (typeof value === 'string') buf = Buffer.from(value, 'base64');
  else if (value instanceof Uint8Array) buf = asBuffer(value);
  else throw new Error(`base64 글자나 Buffer 가 아닙니다: ${value === null ? 'null' : typeof value}`);
  if (buf.length < 2) return buf;
  try {
    if (buf[0] === 0x1f && buf[1] === 0x8b) return gunzipSync(buf);
    if (buf[0] === 0x78 && (buf[0] * 256 + buf[1]) % 31 === 0) return inflateSync(buf);
  } catch (e) {
    throw new Error(`압축을 풀지 못했습니다: ${e.message}`, { cause: e });
  }
  return buf;
}

/**
 * TitleDocument, NotesDocument 칸 값(base64 글자나 Buffer) → 글자. 빈 값(null, undefined, '', 빈 Buffer)이면 ''.
 * data 가 있는 첫 Version 을 쓴다.
 * String 에 필드 2 가 없으면 ''. Version 이 없거나 data 가 있는 Version 이 없으면 Error.
 */
export function documentText(value) {
  if (value === null || value === undefined || value.length === 0) return '';
  const versions = readProto(unpack(value)).filter((f) => f.field === 2 && f.wire === 2);
  if (!versions.length) throw new Error('문서를 풀지 못했습니다: Version 이 없습니다');
  let data;
  for (let i = 0; i < versions.length && data === undefined; i++) {
    data = readProto(versions[i].value).findLast((f) => f.field === 3 && f.wire === 2)?.value;
  }
  if (data === undefined) throw new Error(`문서를 풀지 못했습니다: Version ${versions.length}개 모두 data 가 없습니다`);
  const text = readProto(data).findLast((f) => f.field === 2 && f.wire === 2);
  return text ? text.value.toString('utf8') : '';
}
