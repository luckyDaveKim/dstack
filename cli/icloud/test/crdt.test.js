import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateSync, gzipSync } from 'node:zlib';
import { documentText, readProto, unpack } from '../src/crdt.js';
import { encode, titleDocument } from './proto.js';

const hex = (s) => Buffer.from(s.replace(/\s/g, ''), 'hex');
const PROTO_ERROR = { message: /^protobuf 를 풀지 못했습니다: / };
const DOC_ERROR = { message: /^문서를 풀지 못했습니다: / };

test('readProto: varint 는 Number, Number.MAX_SAFE_INTEGER 를 넘으면 BigInt', () => {
  assert.deepEqual(readProto(hex('08 01')), [{ field: 1, wire: 0, value: 1 }]);
  assert.deepEqual(readProto(hex('08 96 01')), [{ field: 1, wire: 0, value: 150 }]);
  assert.deepEqual(readProto(encode([[2, Number.MAX_SAFE_INTEGER]])), [{ field: 2, wire: 0, value: Number.MAX_SAFE_INTEGER }]);
  assert.deepEqual(readProto(encode([[2, 2n ** 53n]])), [{ field: 2, wire: 0, value: 2n ** 53n }]);
  // 10바이트 varint (uint64 가장 큰 값, int64 -1 도 이 꼴이다)
  assert.deepEqual(readProto(hex('18 ff ff ff ff ff ff ff ff ff 01')), [{ field: 3, wire: 0, value: 2n ** 64n - 1n }]);
  assert.deepEqual(readProto(encode([[1000, 7]])), [{ field: 1000, wire: 0, value: 7 }], 'tag 도 여러 바이트 varint 다');
});

test('readProto: fixed64, fixed32 는 8, 4바이트 Buffer', () => {
  assert.deepEqual(readProto(hex('11 01 02 03 04 05 06 07 08')), [{ field: 2, wire: 1, value: hex('01 02 03 04 05 06 07 08') }]);
  assert.deepEqual(readProto(hex('1d 0a 0b 0c 0d')), [{ field: 3, wire: 5, value: hex('0a 0b 0c 0d') }]);
});

test('readProto: length-delimited 는 복사하지 않은 Buffer, 필드는 나온 차례대로 여럿 다 담는다', () => {
  const buf = hex('22 03 61 62 63');
  const [f] = readProto(buf);
  assert.deepEqual(f, { field: 4, wire: 2, value: Buffer.from('abc') });
  assert.ok(Buffer.isBuffer(f.value));
  assert.equal(f.value.buffer, buf.buffer);
  assert.equal(f.value.byteOffset, buf.byteOffset + 2);
  assert.deepEqual(readProto(encode([[1, 1], [2, 'a'], [2, ''], [1, 2]])), [
    { field: 1, wire: 0, value: 1 },
    { field: 2, wire: 2, value: Buffer.from('a') },
    { field: 2, wire: 2, value: Buffer.alloc(0) },
    { field: 1, wire: 0, value: 2 },
  ]);
  assert.deepEqual(readProto(Buffer.alloc(0)), []);
  assert.deepEqual(readProto(new Uint8Array([0x08, 0x05])), [{ field: 1, wire: 0, value: 5 }]);
});

test('readProto: 잘린 버퍼, group, 모르는 wire, 10바이트를 넘는 varint, field 0 은 멈춘다', () => {
  const bad = {
    '길이가 버퍼 끝을 넘음': hex('0a 05 61 62'),
    'varint 가 잘림': hex('08 80'),
    'tag 가 잘림': hex('80'),
    'fixed64 가 잘림': hex('09 01 02 03'),
    'fixed32 가 잘림': hex('0d 01 02'),
    'group 시작 (wire 3)': hex('0b 08 01 0c'),
    'group 끝 (wire 4)': hex('0c'),
    '모르는 wire 6': hex('0e 00'),
    '모르는 wire 7': hex('0f 00'),
    '11바이트 varint': hex('08 80 80 80 80 80 80 80 80 80 80 01'),
    'field 0': hex('00 01'),
  };
  for (const [why, buf] of Object.entries(bad)) assert.throws(() => readProto(buf), PROTO_ERROR, why);
  assert.throws(() => readProto(hex('0b')), /group\(wire 3\)/);
  assert.throws(() => readProto(hex('0a 05 61 62')), /길이\(5\)가 버퍼 끝을 넘습니다/);
  assert.throws(() => readProto('0801'), PROTO_ERROR, 'Buffer 가 아니면 멈춘다');
});

test('unpack: gzip 과 zlib 은 풀고, 아니면 그대로 Buffer 로 돌려준다', () => {
  const raw = encode([[1, 1], [2, '제목']]);
  assert.deepEqual(unpack(gzipSync(raw)), raw);
  assert.deepEqual(unpack(gzipSync(raw).toString('base64')), raw);
  assert.deepEqual(unpack(deflateSync(raw)), raw);
  assert.deepEqual(unpack(raw.toString('base64')), raw);
  assert.deepEqual(unpack(raw), raw);
  assert.deepEqual(unpack(''), Buffer.alloc(0));
  // 0x78 로 시작해도 zlib 헤더 검사를 통과하지 못하면 그대로 (78 01 은 통과, 78 02 는 통과 못 함)
  assert.deepEqual(unpack(hex('78 02 03')), hex('78 02 03'));
  assert.throws(() => unpack(hex('1f 8b 00 00')), /^Error: 압축을 풀지 못했습니다: /);
});

test('titleDocument: 시험 문서의 String 에는 글자 말고도 substring, attributeRun 이 섞여 있다', () => {
  const [version] = readProto(unpack(titleDocument('장보기'))).filter((f) => f.field === 2);
  const data = readProto(version.value).find((f) => f.field === 3).value;
  assert.deepEqual(readProto(data).map((f) => f.field), [2, 3, 5]);
});

test('documentText: gzip 된 base64 문서에서 글자를 꺼낸다', () => {
  const doc = titleDocument('장보기');
  assert.deepEqual(Buffer.from(doc, 'base64').subarray(0, 2), hex('1f 8b'));
  assert.equal(documentText(doc), '장보기');
});

test('documentText: gzip 안 된 문서', () => {
  const doc = titleDocument('Buy milk', { gzip: false });
  assert.notDeepEqual(Buffer.from(doc, 'base64').subarray(0, 2), hex('1f 8b'));
  assert.equal(documentText(doc), 'Buy milk');
});

test('documentText: 한글, 이모지, 줄바꿈', () => {
  const text = '우유 사기 🥛\n두 번째 줄 👨‍👩‍👧';
  assert.equal(documentText(titleDocument(text)), text);
  assert.equal(documentText(titleDocument(text, { gzip: false })), text);
});

test('documentText: 빈 글자와 String 에 필드 2 가 없는 문서는 빈 글자', () => {
  assert.equal(documentText(titleDocument('')), '');
  const noString = encode([[1, 0], [2, [[1, 0], [2, 0], [3, [[3, [[2, 0]]], [5, [[1, 0]]]]]]]]);
  assert.equal(documentText(noString), '');
  assert.equal(documentText(titleDocument(null, { versions: [Buffer.alloc(0)] })), '', 'data 가 비어 있어도 빈 글자');
});

test('documentText: Version 이 여럿이면 data 가 있는 첫 것 (pyicloud version[0])', () => {
  assert.equal(documentText(titleDocument(null, { versions: ['첫 제목', '둘째 제목'] })), '첫 제목');
  assert.equal(documentText(titleDocument(null, { versions: [null, '첫 제목', '둘째 제목'] })), '첫 제목');
  assert.equal(documentText(titleDocument(null, { versions: [null, '하나뿐', null] })), '하나뿐');
});

test('documentText: Buffer 로 줘도 된다', () => {
  assert.equal(documentText(Buffer.from(titleDocument('회의 준비'), 'base64')), '회의 준비');
  assert.equal(documentText(Buffer.from(titleDocument('회의 준비', { gzip: false }), 'base64')), '회의 준비');
});

test('documentText: null, undefined, 빈 글자, 빈 Buffer 는 빈 글자', () => {
  assert.equal(documentText(null), '');
  assert.equal(documentText(undefined), '');
  assert.equal(documentText(''), '');
  assert.equal(documentText(Buffer.alloc(0)), '');
});

test('documentText: 구조가 틀리면 멈춘다', () => {
  assert.throws(() => documentText(titleDocument(null, { versions: [] })), { message: /^문서를 풀지 못했습니다: Version 이 없습니다/ });
  assert.throws(() => documentText(encode([[1, 0], [2, 5]]).toString('base64')), DOC_ERROR, 'version 필드가 메시지가 아니면 Version 이 없는 것');
  assert.throws(() => documentText(titleDocument(null, { versions: [null, null] })), { message: /^문서를 풀지 못했습니다: Version 2개 모두 data 가 없습니다/ });
  assert.throws(() => documentText(Buffer.from('hello')), PROTO_ERROR, 'protobuf 가 아닌 바이트');
  assert.throws(() => documentText(titleDocument(null, { versions: [hex('0a 09')] })), PROTO_ERROR, 'data 가 깨진 String');
  assert.throws(() => documentText(hex('1f 8b 08 00')), /^Error: 압축을 풀지 못했습니다: /);
});
