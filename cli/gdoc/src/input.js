// 쓰기 명령의 본문은 인자가 아니라 표준 입력으로 받는다. 긴 인자는 프로세스를 죽일 수 있어서다.
// 터미널이면(아무것도 이어 주지 않았으면) null.
export async function readStdin(stream = process.stdin) {
  if (stream.isTTY) return null;
  const chunks = [];
  for await (const c of stream) chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
  return Buffer.concat(chunks).toString('utf8').replace(/^﻿/, '');
}
