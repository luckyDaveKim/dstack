import { SHEETS, enc, get, request } from './api.js';
import { listAccounts, login, logout, scopeNames, setDefaultAccount } from './auth.js';
import { buildQuery, listFiles, parseId, parseMax, whenText } from './drive.js';
import { parseValues, readStdin } from './input.js';

export const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';

export const io = { write: (s) => process.stdout.write(s), readStdin: () => readStdin() };
const out = (s = '') => io.write(s + '\n');
// --json 은 API 응답을 한 줄로, --raw 는 같은 내용을 들여쓰기 해서 찍는다.
const json = (v, opts) => out(JSON.stringify(v, null, opts.raw ? 2 : undefined));

const needId = (id, usage) => {
  if (!id) throw new Error(`사용법: ${usage}`);
  return parseId(id);
};

// 시트 이름과 A1 범위를 values API 범위 하나로. 범위에 이미 시트 이름(!)이 있으면 그대로 쓴다.
export function a1Range(sheet, range) {
  if (range?.includes('!')) return range;
  const tab = sheet ? `'${sheet.replace(/'/g, "''")}'` : undefined;
  return [tab, range].filter(Boolean).join('!');
}

const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

// RFC 4180 CSV. API 는 행 끝의 빈 칸을 빼고 주므로 가장 긴 행에 맞춰 채운다.
export function toCsv(rows = []) {
  const width = Math.max(0, ...rows.map((r) => r.length));
  return rows.map((r) => Array.from({ length: width }, (_, i) => csvCell(r[i])).join(',')).join('\n');
}

// 사람이 읽는 출력: 칸을 탭으로 나눈다. 칸 안의 탭과 줄바꿈은 공백으로 바꾼다.
export const toTsv = (rows = []) =>
  rows.map((r) => r.map((v) => String(v ?? '').replace(/[\t\r\n]+/g, ' ')).join('\t')).join('\n');

export function sheetLine(s) {
  const p = s.properties ?? {};
  const g = p.gridProperties;
  const size = g ? `${g.rowCount ?? 0}행 ${g.columnCount ?? 0}열` : '(차트)';
  return `${p.title}  ${size}${p.hidden ? ' (숨김)' : ''}`;
}

// --port 값. 주지 않으면 0 (OS가 빈 포트를 고른다).
function parsePort(s) {
  if (s === undefined) return 0;
  const port = Number(s);
  if (!/^\d+$/.test(s) || port < 1 || port > 65535) throw new Error(`--port 는 1에서 65535 사이의 숫자여야 합니다: ${s}`);
  return port;
}

export async function cmdAuth(_pos, opts) {
  if (opts.logout) {
    out(`${await logout()} 계정에서 로그아웃했습니다.`);
    return;
  }
  const noBrowser = Boolean(opts['no-browser']);
  const me = await login({
    credentials: opts.credentials, name: opts.name, port: parsePort(opts.port), noBrowser, replace: opts.replace,
  });
  // --no-browser 의 stdout 은 부르는 프로그램이 읽으므로 사람이 읽을 안내는 stderr 로 보낸다.
  if (noBrowser) out(`SAVED ${me.name} ${me.email ?? '-'}`);
  (noBrowser ? console.error : out)(`${me.name} 계정으로 로그인했습니다${me.email ? ` (${me.email})` : ''}. ` +
    (me.isDefault ? '기본 계정입니다.' : `기본 계정으로 쓰려면 \`gsheet accounts --set-default ${me.name}\` 를 실행하세요.`));
}

export async function cmdAccounts(_pos, opts) {
  const def = opts['set-default'];
  if (def) {
    await setDefaultAccount(def);
    return out(`기본 계정을 ${def} 로 바꿨습니다.`);
  }
  const accounts = await listAccounts();
  if (opts.json) return json(accounts, opts);
  if (!accounts.length) return out('로그인한 계정 없음. `gsheet auth` 로 로그인하세요.');
  for (const a of accounts) {
    const mark = a.default ? '*' : '';
    const lack = a.missing?.length ? ` 권한 부족: ${scopeNames(a.missing)}` : '';
    out(`${mark}${a.name}${a.email ? ` ${a.email}` : ''}${lack}`);
  }
}

export async function cmdList(pos, opts) {
  const name = [...pos, opts.query].filter(Boolean).join(' ');
  const files = await listFiles({ q: buildQuery({ mimeType: SHEET_MIME, name }), max: parseMax(opts.max) });
  if (opts.json) return json(files, opts);
  if (!files.length) return out('스프레드시트 없음');
  for (const f of files) out(`${whenText(f.modifiedTime)} ${f.name} #${f.id}`);
}

export async function cmdShow([input], opts) {
  const id = needId(input, 'gsheet show <id>');
  const s = await get(`${SHEETS}/${enc(id)}`);
  if (opts.json) return json(s, opts);
  out(s.properties?.title ?? '(제목 없음)');
  if (s.spreadsheetUrl) out(s.spreadsheetUrl);
  const sheets = s.sheets ?? [];
  out(`탭 ${sheets.length}개`);
  for (const sh of sheets) out(`  ${sheetLine(sh)}`);
  out(`#${s.spreadsheetId ?? id}`);
}

// 탭 이름. 안 주면 첫 번째 표 탭.
async function sheetOrFirst(id, sheet) {
  if (sheet) return sheet;
  const s = await get(`${SHEETS}/${enc(id)}`, { fields: 'sheets.properties(title,sheetType)' });
  const first = (s.sheets ?? []).find((sh) => (sh.properties?.sheetType ?? 'GRID') === 'GRID');
  if (!first) throw new Error('표 탭이 없습니다.');
  return first.properties.title;
}

export async function cmdRead([input], opts) {
  const id = needId(input, 'gsheet read <id> [--sheet <탭>] [--range A1:D20] [--csv|--json]');
  if (opts.csv && opts.json) throw new Error('--csv 와 --json 은 함께 쓸 수 없습니다.');
  // 탭도 범위도 안 주면 첫 번째 표 탭 전체.
  const range = a1Range(opts.sheet, opts.range) || a1Range(await sheetOrFirst(id));
  const v = await get(`${SHEETS}/${enc(id)}/values/${enc(range)}`);
  if (opts.json) return json(v, opts);
  if (opts.csv) return io.write(v.values?.length ? toCsv(v.values) + '\n' : '');
  if (!v.values?.length) return out('(빈 범위)');
  out(toTsv(v.values));
}

// USER_ENTERED: 손으로 친 것처럼 숫자, 날짜, =수식을 알아본다. --literal 이면 RAW: 글자 그대로.
const inputOption = (opts) => (opts.literal ? 'RAW' : 'USER_ENTERED');

const width = (rows) => Math.max(0, ...rows.map((r) => r.length));

export async function cmdAppend([input], opts) {
  const id = needId(input, 'gsheet append <id> [--sheet <탭>] < rows.csv');
  const values = parseValues(await io.readStdin());
  const range = a1Range(await sheetOrFirst(id, opts.sheet));
  if (opts.dryRun) {
    if (opts.json) return json({ dryRun: true, range, valueInputOption: inputOption(opts), values }, opts);
    out(`${range} 탭의 표 끝에 ${values.length}행 ${width(values)}열을 더합니다. --dry-run 이라 바꾸지 않았습니다.`);
    return out(toTsv(values));
  }
  const r = await request('POST', `${SHEETS}/${enc(id)}/values/${enc(range)}:append`, {
    query: { valueInputOption: inputOption(opts), insertDataOption: 'INSERT_ROWS' },
    body: { majorDimension: 'ROWS', values },
  });
  if (opts.json) return json(r, opts);
  const u = r.updates ?? {};
  out(`더함: ${u.updatedRange ?? range} (${u.updatedRows ?? values.length}행)`);
}

export async function cmdWrite([input], opts) {
  const usage = 'gsheet write <id> --range A1:C3 [--sheet <탭>] < values.csv';
  const id = needId(input, usage);
  if (!opts.range) throw new Error(`--range 를 주세요. 사용법: ${usage}`);
  const values = parseValues(await io.readStdin());
  const range = a1Range(opts.sheet, opts.range);
  if (opts.dryRun) {
    const now = await get(`${SHEETS}/${enc(id)}/values/${enc(range)}`);
    if (opts.json) {
      return json({ dryRun: true, range, valueInputOption: inputOption(opts), current: now.values ?? [], values }, opts);
    }
    out(`${now.range ?? range} 에 ${values.length}행 ${width(values)}열을 씁니다. --dry-run 이라 바꾸지 않았습니다.`);
    out('지금 값:');
    out(now.values?.length ? toTsv(now.values) : '(빈 범위)');
    out('바꿀 값:');
    return out(toTsv(values));
  }
  const r = await request('PUT', `${SHEETS}/${enc(id)}/values/${enc(range)}`, {
    query: { valueInputOption: inputOption(opts) },
    body: { majorDimension: 'ROWS', values },
  });
  if (opts.json) return json(r, opts);
  out(`씀: ${r.updatedRange ?? range} (${r.updatedRows ?? 0}행 ${r.updatedColumns ?? 0}열, ${r.updatedCells ?? 0}칸)`);
}
