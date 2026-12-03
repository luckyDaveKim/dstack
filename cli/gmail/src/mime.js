// 보낼 메일을 RFC 5322 / MIME 글자로 만든다. 제목과 본문은 UTF-8, 영문이 아닌 머리글은 RFC 2047 로 감싼다.
import { parseAddress, splitAddresses } from './mail.js';

const ASCII = /^[\x20-\x7e]*$/;

// 머리글 값에 줄바꿈이 들어가면 다른 머리글을 끼워 넣을 수 있어 막는다.
function noNewline(name, v) {
  if (/[\r\n]/.test(v)) throw new Error(`${name} 에 줄바꿈을 넣을 수 없습니다.`);
  return v;
}

// RFC 2047 encoded-word. 한 단어가 75자를 넘지 않게, 글자 중간에서 자르지 않고 나눈다.
export function encodeWord(s) {
  const words = [];
  let chunk = '';
  for (const ch of s) {
    if (Buffer.byteLength(chunk + ch) > 45) {
      words.push(chunk);
      chunk = '';
    }
    chunk += ch;
  }
  if (chunk) words.push(chunk);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w).toString('base64')}?=`).join('\r\n ');
}

// 영문만이면 그대로, 아니면 encoded-word.
export const encodeHeader = (s) => (ASCII.test(s) ? s : encodeWord(s));

// 받는 사람 한 명: "홍길동 <hong@example.com>" → =?UTF-8?B?...?= <hong@example.com>
export function encodeAddress(input) {
  const { name, email } = parseAddress(input);
  if (!/^[^\s@<>",;]+@[^\s@<>",;]+$/.test(email) || !ASCII.test(email)) {
    throw new Error(`메일 주소가 올바르지 않습니다: ${input}`);
  }
  if (!name) return email;
  if (!ASCII.test(name)) return `${encodeWord(name)} <${email}>`;
  // 영문 이름에 특수 문자가 있으면 따옴표로 묶는다.
  if (/^[\w !#$%&'*+\-/=?^`{|}~]*$/.test(name)) return `${name} <${email}>`;
  return `"${name.replace(/(["\\])/g, '\\$1')}" <${email}>`;
}

// --to, --cc 값(여러 번 주거나 쉼표로 나눈 것)을 주소 배열로.
export const addressList = (values = []) =>
  [values].flat().flatMap((v) => splitAddresses(noNewline('주소', v)));

// base64 를 76자마다 줄바꿈한다.
const wrap76 = (b64) => b64.replace(/.{1,76}/g, '$&\r\n');

// { to: [..], cc: [..], subject, body } → RFC 5322 메일 글자. From, Date, Message-ID 는 Gmail 이 붙인다.
export function buildMessage({ to, cc = [], subject = '', body = '' }) {
  if (!to?.length) throw new Error('받는 사람(--to)이 없습니다.');
  const lines = [
    `To: ${to.map(encodeAddress).join(',\r\n ')}`,
    ...(cc.length ? [`Cc: ${cc.map(encodeAddress).join(',\r\n ')}`] : []),
    `Subject: ${encodeHeader(noNewline('제목', subject))}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
  ];
  const text = body.replace(/\r\n?/g, '\n').replace(/\n/g, '\r\n');
  return `${lines.join('\r\n')}\r\n\r\n${wrap76(Buffer.from(text).toString('base64'))}`;
}

// Gmail API 의 raw 칸에 넣을 값
export const toRaw = (message) => Buffer.from(message).toString('base64url');
