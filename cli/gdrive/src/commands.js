import { open, rm, stat } from 'node:fs/promises';
import { openAsBlob } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { DRIVE, UPLOAD, enc, request } from './api.js';
import { listAccounts, login, logout, scopeNames, setDefaultAccount } from './auth.js';
import { LIST_FIELDS, buildQuery, getFile, listFiles, parseId, parseMax, personText, quote, timeText, whenText } from './drive.js';
import { parseSince } from './since.js';

export const io = { write: (s) => process.stdout.write(s), stdout: process.stdout };
const out = (s = '') => io.write(s + '\n');
// --json 은 API 응답을 한 줄로, --raw 는 같은 내용을 들여쓰기 해서 찍는다.
const json = (v, opts) => out(JSON.stringify(v, null, opts.raw ? 2 : undefined));

const needArg = (v, usage) => {
  if (!v) throw new Error(`사용법: ${usage}`);
  return v;
};

const G = 'application/vnd.google-apps.';
export const FOLDER_MIME = `${G}folder`;

// --type 이름: [mimeType, 사람이 읽는 이름]. / 로 끝나는 mimeType 은 그것으로 시작하는 종류 전부.
export const TYPES = {
  folder: [FOLDER_MIME, '폴더'],
  doc: [`${G}document`, '문서'],
  sheet: [`${G}spreadsheet`, '시트'],
  slide: [`${G}presentation`, '슬라이드'],
  form: [`${G}form`, '설문'],
  drawing: [`${G}drawing`, '그림'],
  shortcut: [`${G}shortcut`, '바로가기'],
  pdf: ['application/pdf', 'PDF'],
  image: ['image/', '이미지'],
  video: ['video/', '동영상'],
  audio: ['audio/', '소리'],
  text: ['text/', '글'],
};

export function resolveType(input) {
  if (!input) return undefined;
  const hit = TYPES[input.toLowerCase()];
  if (hit) return hit[0];
  if (input.includes('/')) return input;
  throw new Error(`모르는 종류입니다: ${input}\n종류: ${Object.keys(TYPES).join(', ')} 또는 mimeType (예: application/zip)`);
}

export function kindLabel(mime = '') {
  for (const [m, label] of Object.values(TYPES)) if (m.endsWith('/') ? mime.startsWith(m) : mime === m) return label;
  return mime.startsWith(G) ? mime.slice(G.length) : mime.split('/').pop();
}

export function sizeText(n) {
  if (n === undefined || n === null) return '';
  const b = Number(n);
  if (b < 1024) return `${b} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = b;
  let u = -1;
  do {
    v /= 1024;
    u++;
  } while (v >= 1024 && u < units.length - 1);
  return `${v < 10 ? v.toFixed(1) : Math.round(v)} ${units[u]}`;
}

// Google 문서 종류를 내려받을 때의 형식. 기본은 PDF, --text 면 글자.
const EXPORTS = {
  [`${G}document`]: { text: ['text/plain', '.txt'] },
  [`${G}spreadsheet`]: { text: ['text/csv', '.csv'] },
  [`${G}presentation`]: { text: ['text/plain', '.txt'] },
  [`${G}drawing`]: {},
};

export function exportFormat(mime, { text = false } = {}) {
  const e = EXPORTS[mime];
  if (!e) throw new Error(`이 종류는 내려받을 수 없습니다: ${kindLabel(mime)} (${mime})`);
  if (!text) return ['application/pdf', '.pdf'];
  if (!e.text) throw new Error(`${kindLabel(mime)}은(는) 글자로 바꿀 수 없습니다. --text 없이 PDF 로 받으세요.`);
  return e.text;
}

// 저장할 경로. -o 가 없으면 지금 폴더, 폴더면 그 안, 아니면 그 경로.
export async function outPath(name, output) {
  const safe = name.replace(/[/\\\0]/g, '_') || 'download';
  if (!output) return safe;
  if (output.endsWith('/')) return join(output, safe);
  const st = await stat(output).catch(() => null);
  return st?.isDirectory() ? join(output, safe) : output;
}

const withExt = (name, ext) => (ext && !name.toLowerCase().endsWith(ext) ? name + ext : name);

const MIMES = {
  '.pdf': 'application/pdf', '.txt': 'text/plain', '.md': 'text/markdown', '.csv': 'text/csv',
  '.json': 'application/json', '.html': 'text/html', '.htm': 'text/html', '.xml': 'application/xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.svg': 'image/svg+xml', '.zip': 'application/zip', '.gz': 'application/gzip',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.wav': 'audio/wav',
  '.doc': 'application/msword', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
};
export const guessMime = (name) => MIMES[extname(name).toLowerCase()] ?? 'application/octet-stream';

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
    (me.isDefault ? '기본 계정입니다.' : `기본 계정으로 쓰려면 \`gdrive accounts --set-default ${me.name}\` 를 실행하세요.`));
}

export async function cmdAccounts(_pos, opts) {
  const def = opts['set-default'];
  if (def) {
    await setDefaultAccount(def);
    return out(`기본 계정을 ${def} 로 바꿨습니다.`);
  }
  const accounts = await listAccounts();
  if (opts.json) return json(accounts, opts);
  if (!accounts.length) return out('로그인한 계정 없음. `gdrive auth` 로 로그인하세요.');
  for (const a of accounts) {
    const mark = a.default ? '*' : '';
    const lack = a.missing?.length ? ` 권한 부족: ${scopeNames(a.missing)}` : '';
    out(`${mark}${a.name}${a.email ? ` ${a.email}` : ''}${lack}`);
  }
}

export async function cmdList(pos, opts) {
  const q = buildQuery({
    mimeType: resolveType(opts.type),
    name: [...pos, opts.query].filter(Boolean).join(' '),
    folder: opts.folder && parseId(opts.folder),
    since: opts.since ? parseSince(opts.since) : undefined,
  });
  const files = await listFiles({ q, max: parseMax(opts.max) });
  if (opts.json) return json(files, opts);
  if (!files.length) return out('파일 없음');
  for (const f of files) out(`${whenText(f.modifiedTime)} [${kindLabel(f.mimeType)}] ${f.name} #${f.id}`);
}

export async function cmdShow([input], opts) {
  const id = parseId(needArg(input, 'gdrive show <id>'));
  const f = await getFile(id);
  if (opts.json) return json(f, opts);
  out(f.name);
  out(`종류: ${kindLabel(f.mimeType)} (${f.mimeType})`);
  if (f.size !== undefined) out(`크기: ${sizeText(f.size)}`);
  const editor = personText(f.lastModifyingUser);
  out(`바뀐 때: ${timeText(f.modifiedTime)}${editor ? ` (${editor})` : ''}`);
  out(`만든 때: ${timeText(f.createdTime)}`);
  const owners = (f.owners ?? []).map(personText).filter(Boolean).join(', ');
  if (owners) out(`주인: ${owners}`);
  if (f.parents?.length) out(`폴더: ${f.parents.map((p) => `#${p}`).join(', ')}`);
  if (f.shortcutDetails?.targetId) out(`원본: #${f.shortcutDetails.targetId}`);
  if (f.webViewLink) out(f.webViewLink);
  out(`#${f.id}`);
}

export async function cmdDownload([input], opts) {
  const id = parseId(needArg(input, 'gdrive download <id> [-o <경로>] [--text]'));
  const f = await getFile(id, 'id,name,mimeType,size,shortcutDetails');
  if (f.mimeType === FOLDER_MIME) throw new Error('폴더는 내려받을 수 없습니다. 안의 파일은 gdrive list --folder <id> 로 찾으세요.');
  if (f.mimeType === `${G}shortcut`) {
    throw new Error(`바로가기입니다. 원본을 받으세요: gdrive download ${f.shortcutDetails?.targetId ?? '<원본 id>'}`);
  }
  let res;
  let name = f.name;
  if (f.mimeType.startsWith(G)) {
    const [mime, ext] = exportFormat(f.mimeType, { text: opts.text });
    res = await request('GET', `${DRIVE}/${enc(id)}/export`, { query: { mimeType: mime }, raw: true });
    name = withExt(name, ext);
  } else {
    if (opts.text) throw new Error('--text 는 Google 문서, 시트, 슬라이드에만 씁니다. 이 파일은 그대로 받으세요.');
    res = await request('GET', `${DRIVE}/${enc(id)}`, { query: { alt: 'media', supportsAllDrives: true }, raw: true });
  }
  const body = Readable.fromWeb(res.body);
  if (opts.output === '-') {
    await pipeline(body, io.stdout, { end: false });
    return;
  }
  const path = await outPath(name, opts.output);
  const fh = await open(path, 'wx').catch((e) => {
    if (e.code === 'EEXIST') throw new Error(`이미 있는 파일입니다: ${path}\n덮어쓰지 않습니다. 다른 경로를 -o 로 주세요.`);
    throw e;
  });
  try {
    await pipeline(body, fh.createWriteStream());
  } catch (e) {
    await rm(path, { force: true });
    throw e;
  } finally {
    await fh.close().catch(() => {});
  }
  const bytes = (await stat(path)).size;
  if (opts.json) return json({ ...f, path, bytes }, opts);
  out(`받음: ${path} (${sizeText(bytes)})`);
}

// 같은 폴더에 같은 이름이 있는지. Drive 는 이름이 같아도 덮어쓰지 않고 하나 더 만든다.
async function sameName(name, folder, mimeType) {
  const parts = ['trashed = false', `name = ${quote(name)}`, `${quote(folder ?? 'root')} in parents`];
  if (mimeType) parts.push(`mimeType = ${quote(mimeType)}`);
  return listFiles({ q: parts.join(' and '), max: 10 });
}

async function folderName(folder) {
  if (!folder) return '내 드라이브';
  const f = await getFile(folder, 'id,name,mimeType');
  if (f.mimeType !== FOLDER_MIME) throw new Error(`폴더가 아닙니다: ${f.name} (${kindLabel(f.mimeType)}) #${f.id}`);
  return f.name;
}

async function dryRun(what, { name, folder, mimeType }, extra, opts) {
  const where = await folderName(folder);
  const dup = await sameName(name, folder, mimeType);
  if (opts.json) return json({ dryRun: true, ...extra, existing: dup }, opts);
  out(`${what} → ${where} / ${name}. --dry-run 이라 바꾸지 않았습니다.`);
  if (dup.length) out(`같은 이름이 이미 ${dup.length}개 있습니다 (${dup.map((d) => `#${d.id}`).join(', ')}). 덮어쓰지 않고 하나 더 만듭니다.`);
}

export async function cmdUpload([path], opts) {
  needArg(path, 'gdrive upload <경로> [--folder <id>] [--name <이름>] [--dry-run]');
  const st = await stat(path).catch(() => null);
  if (!st?.isFile()) throw new Error(`올릴 파일이 없습니다: ${path}`);
  const name = opts.name ?? basename(path);
  const folder = opts.folder && parseId(opts.folder);
  const mimeType = guessMime(name);
  const metadata = { name, ...(folder ? { parents: [folder] } : {}) };
  if (opts.dryRun) {
    return dryRun(`올립니다: ${path} (${sizeText(st.size)}, ${mimeType})`, { name, folder }, { path, size: st.size, mimeType, metadata }, opts);
  }
  // 크기와 상관없이 한 번에 보내도록 resumable 업로드를 쓴다: 먼저 정보를 보내 올릴 주소를 받고, 그 주소로 내용을 보낸다.
  const start = await request('POST', UPLOAD, {
    query: { uploadType: 'resumable', supportsAllDrives: true, fields: LIST_FIELDS },
    body: metadata,
    headers: { 'x-upload-content-type': mimeType, 'x-upload-content-length': String(st.size) },
    raw: true,
  });
  const location = start.headers.get('location');
  if (!location) throw new Error('Drive API 가 올릴 주소를 주지 않았습니다.');
  const f = await request('PUT', location, { data: await openAsBlob(path, { type: mimeType }), headers: { 'content-type': mimeType } });
  if (opts.json) return json(f, opts);
  out(`올림: ${f.name} ${f.webViewLink ?? ''} #${f.id}`.replace('  ', ' '));
}

export async function cmdMkdir(pos, opts) {
  const name = needArg(pos.join(' ').trim(), 'gdrive mkdir <이름> [--folder <id>] [--dry-run]');
  const folder = opts.folder && parseId(opts.folder);
  const metadata = { name, mimeType: FOLDER_MIME, ...(folder ? { parents: [folder] } : {}) };
  if (opts.dryRun) return dryRun('폴더를 만듭니다', { name, folder, mimeType: FOLDER_MIME }, { metadata }, opts);
  const f = await request('POST', DRIVE, { query: { supportsAllDrives: true, fields: LIST_FIELDS }, body: metadata });
  if (opts.json) return json(f, opts);
  out(`만듦: 폴더 ${f.name} ${f.webViewLink ?? ''} #${f.id}`.replace('  ', ' '));
}
