// 쓰기 명령의 값은 인자가 아니라 표준 입력으로 받는다. 긴 인자는 프로세스를 죽일 수 있어서다.

export async function readStdin(stream = process.stdin) {
  if (stream.isTTY) throw new Error('값을 표준 입력으로 주세요. 예: gsheet append <id> < rows.csv');
  const chunks = [];
  for await (const c of stream) chunks.push(typeof c === 'string' ? Buffer.from(c) : c);
  return Buffer.concat(chunks).toString('utf8');
}

// RFC 4180 CSV. 따옴표 안의 쉼표, 줄바꿈, "" 를 다룬다. 마지막 빈 줄은 버린다.
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += ch;
  }
  if (quoted) throw new Error('CSV 따옴표가 닫히지 않았습니다.');
  if (cell !== '' || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

const cellValue = (v) => {
  if (v === null || v === undefined) return '';
  if (typeof v === 'object') throw new Error(`JSON 칸에는 글자, 숫자, true/false, null 만 쓸 수 있습니다: ${JSON.stringify(v)}`);
  return v;
};

// 표준 입력의 값을 행 배열로. [ 나 { 로 시작하면 JSON (행 배열, 또는 values 칸이 있는 객체), 아니면 CSV.
export function parseValues(text) {
  const s = text.replace(/^﻿/, '');
  if (!s.trim()) throw new Error('표준 입력이 비었습니다. 더하거나 쓸 값을 CSV 나 JSON 으로 주세요.');
  if (/^\s*[[{]/.test(s)) {
    let v;
    try {
      v = JSON.parse(s);
    } catch (e) {
      throw new Error(`JSON 을 읽지 못했습니다: ${e.message}`);
    }
    const rows = Array.isArray(v) ? v : v?.values;
    if (!Array.isArray(rows) || !rows.every(Array.isArray)) {
      throw new Error('JSON 은 행 배열이어야 합니다. 예: [["이름","금액"],["서버",1000]] 또는 {"values": [...]}');
    }
    return rows.map((r) => r.map(cellValue));
  }
  return parseCsv(s);
}
