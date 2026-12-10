// Drive API 로 파일을 찾고 정보를 읽는다.
// 원본은 cli/shared/drive.js 이고 각 CLI 의 src/drive.js 는 그 복사본이다. 고칠 때는 원본을 고치고 `node cli/shared/sync.mjs` 로 복사한다.
import { DRIVE, enc, get } from './api.js';

export const DEFAULT_MAX = 20;

// list 가 받는 칸. --json 은 이 칸을 API 응답 그대로 준다.
export const LIST_FIELDS =
  'id,name,mimeType,modifiedTime,createdTime,webViewLink,size,parents,' +
  'owners(displayName,emailAddress),lastModifyingUser(displayName,emailAddress)';

// Drive 검색어 안의 문자열 값. \ 와 ' 를 escape 한다.
export const quote = (s) => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

// 조건을 and 로 묶은 Drive 검색어. 휴지통은 늘 뺀다.
// mimeType 이 / 로 끝나면 그 앞부분으로 시작하는 종류 전부 (예: image/).
export function buildQuery({ mimeType, name, folder, since } = {}) {
  const parts = ['trashed = false'];
  if (mimeType) parts.push(mimeType.endsWith('/') ? `mimeType contains ${quote(mimeType)}` : `mimeType = ${quote(mimeType)}`);
  if (name) parts.push(`name contains ${quote(name)}`);
  if (folder) parts.push(`${quote(folder)} in parents`);
  if (since) parts.push(`modifiedTime > ${quote(since.toISOString())}`);
  return parts.join(' and ');
}

// 바뀐 때 최신순으로 max 개까지. 공유받은 파일과 공유 드라이브 파일도 함께.
export async function listFiles({ q, max = DEFAULT_MAX }) {
  const files = [];
  let pageToken;
  do {
    const r = await get(DRIVE, {
      q,
      orderBy: 'modifiedTime desc',
      pageSize: Math.min(1000, max - files.length),
      pageToken,
      fields: `nextPageToken,files(${LIST_FIELDS})`,
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });
    files.push(...(r.files ?? []));
    pageToken = r.nextPageToken;
  } while (pageToken && files.length < max);
  return files.slice(0, max);
}

export const getFile = (id, fields = '*') =>
  get(`${DRIVE}/${enc(id)}`, { fields, supportsAllDrives: true });

// 파일 id 또는 Google 주소(…/d/<id>/…, …/folders/<id>, ?id=<id>)에서 id 를 꺼낸다.
export function parseId(input) {
  const s = String(input ?? '').trim().replace(/^#/, '');
  return s.match(/\/(?:d|folders)\/([\w-]+)/)?.[1] ?? s.match(/[?&]id=([\w-]+)/)?.[1] ?? s;
}

export function parseMax(v) {
  if (v === undefined) return DEFAULT_MAX;
  const n = Number(v);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--max 는 1 이상의 정수여야 합니다: ${v}`);
  return n;
}

const pad = (n) => String(n).padStart(2, '0');

// 로컬 시각으로 짧게. 올해면 MM-DD HH:mm, 아니면 YYYY-MM-DD.
export function whenText(iso, now = new Date()) {
  if (!iso) return '';
  const d = new Date(iso);
  if (d.getFullYear() !== now.getFullYear()) return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// 로컬 시각으로 길게: YYYY-MM-DD HH:mm.
export function timeText(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const personText = (p) => (p ? [p.displayName, p.emailAddress && `<${p.emailAddress}>`].filter(Boolean).join(' ') : '');
