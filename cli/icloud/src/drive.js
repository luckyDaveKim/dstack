// iCloud Drive 읽기 (drivews 목록, docws 내려받기). 읽기 전용: 목록과 내려받기 말고는 보내지 않는다.
// 요청 모양은 pyicloud services/drive.py 를 따른다. docs/protocol.md 의 "Drive" 절에 출처가 있다.
import { randomBytes } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { link, mkdir, rename, rm, utimes, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { SessionExpired } from './auth.js';
import { HttpError, appleReason } from './http.js';
import { serviceParams } from './signin.js';

export const ROOT_ID = 'FOLDER::com.apple.CloudDocs::root';
const TYPES = { FOLDER: 'folder', FILE: 'file', APP_LIBRARY: 'app_library' };
const CONCURRENCY = 4;

/**
 * Drive 항목 하나.
 * @typedef {object} DriveNode
 * @property {string} id         docwsid. docws 내려받기에 쓴다
 * @property {string} drivewsid  FOLDER::<zone>::<id> 나 FILE::<zone>::<id>. drivews 목록에 쓴다
 * @property {string} zone       com.apple.CloudDocs, 앱 보관함이면 iCloud.md.obsidian 같은 앱 컨테이너
 * @property {'folder'|'file'|'app_library'} type
 * @property {string} name       확장자까지 붙인 이름
 * @property {number} size       바이트. 폴더는 0
 * @property {string|null} modified  ISO 시각 (UTC). 폴더는 null
 * @property {string} etag
 */

export const ROOT = { id: 'root', drivewsid: ROOT_ID, zone: 'com.apple.CloudDocs', type: 'folder', name: '', size: 0, modified: null, etag: '' };

// 로컬 경로 한 조각으로 쓸 수 있는 이름
const safeName = (n) => n !== '' && n !== '.' && n !== '..' && !/[/\0]/.test(n);

const iso = (s) => {
  const t = typeof s === 'string' ? Date.parse(s) : NaN;
  return Number.isNaN(t) ? null : new Date(t).toISOString();
};

/**
 * drivews 가 준 항목 하나 → DriveNode. 모르는 type 이나 경로로 쓸 수 없는 이름이면 null.
 * 파일은 내려받을 docwsid 와 zone 이 있어야 한다. 폴더는 drivewsid 만 있으면 되고,
 * zone 이 없으면 drivewsid(FOLDER::<zone>::<id>)에서, 앱 보관함 이름이 없으면 zone 에서 가져온다.
 */
export function parseNode(raw) {
  const type = TYPES[raw?.type];
  if (!type || typeof raw.drivewsid !== 'string') return null;
  const zone = typeof raw.zone === 'string' ? raw.zone : raw.drivewsid.split('::')[1];
  if (type === 'file' && (typeof raw.docwsid !== 'string' || typeof raw.zone !== 'string')) return null;
  const base = typeof raw.name === 'string' && raw.name ? raw.name : type === 'app_library' ? zone ?? '' : '';
  const name = raw.extension ? `${base}.${raw.extension}` : base;
  if (!safeName(name)) return null;
  const size = Number(raw.size ?? 0);
  return {
    id: typeof raw.docwsid === 'string' ? raw.docwsid : '',
    drivewsid: raw.drivewsid,
    zone: zone ?? '',
    type,
    name,
    size: Number.isFinite(size) && size >= 0 ? size : 0,
    modified: type === 'file' ? iso(raw.dateModified) : null,
    etag: String(raw.etag ?? ''),
  };
}

export const isFolder = (n) => n.type !== 'file';

async function mapLimit(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
  return out;
}

export class Drive {
  /** hint: 세션이 끝났을 때 알릴 로그인 명령 */
  constructor(http, session, hint) {
    const { drivews, docws } = session.webservices ?? {};
    if (!drivews || !docws) {
      throw new Error('이 계정에서 iCloud Drive 를 쓸 수 없습니다 (webservices 에 drivews, docws 가 없음). 기기에서 iCloud Drive 를 켰는지 보세요.');
    }
    this.http = http;
    this.ws = { drivews, docws };
    this.params = serviceParams(session);
    this.hint = hint;
  }

  async call(url, opts = {}) {
    const r = await this.http.call(url, { ...opts, query: { ...this.params, ...opts.query } });
    if (r.status === 401 || r.status === 421) {
      throw new SessionExpired(`iCloud 세션이 끝났습니다 (${new URL(url).pathname} ${r.status}). 다시 로그인하세요: ${this.hint}`);
    }
    if (!r.ok) throw new HttpError(`${new URL(url).host}${new URL(url).pathname} 가 ${r.status} 로 답했습니다${appleReason(r.body)}`, r.status, r.body);
    return r.body;
  }

  /** 폴더(앱 보관함 포함)의 항목. 쓸 수 없는 이름이나 모르는 type 은 skipped 에 이름만 남긴다. */
  async list(folder) {
    const body = await this.call(`${this.ws.drivews}/retrieveItemDetailsInFolders`, {
      method: 'POST',
      json: [{ drivewsid: folder.drivewsid, partialData: false }],
    });
    const data = Array.isArray(body) ? body[0] : null;
    if (!Array.isArray(data?.items)) {
      throw new Error(`폴더를 읽지 못했습니다: ${folder.name || '/'} (${data?.status ?? '응답에 items 가 없음'})`);
    }
    // 목록이 잘렸으면 sync 가 없는 줄 알고 지우지 않도록 멈춘다.
    if (Number.isInteger(data.numberOfItems) && data.numberOfItems > data.items.length) {
      throw new Error(`${folder.name || '/'} 폴더 목록이 잘렸습니다 (${data.items.length}/${data.numberOfItems}).`);
    }
    const children = [];
    const skipped = [];
    for (const raw of data.items) {
      const node = parseNode(raw);
      if (node) children.push(node);
      else skipped.push(String(raw?.name ?? raw?.drivewsid ?? '?'));
    }
    return { children, skipped };
  }

  /** 앱 보관함 목록 (Obsidian, Pages 같은 앱의 iCloud 폴더). */
  async apps() {
    const body = await this.call(`${this.ws.drivews}/retrieveAppLibraries`);
    return (body?.items ?? []).map(parseNode).filter(Boolean);
  }

  /**
   * "/" 나 "Documents/a.txt", "Obsidian/MyVault" 같은 경로 → DriveNode.
   * 첫 조각이 Drive 루트에 없으면 앱 보관함 이름이나 컨테이너(iCloud.md.obsidian)에서 찾는다.
   */
  async resolve(path) {
    const parts = String(path ?? '/').split('/').filter(Boolean);
    let node = ROOT;
    for (const [i, part] of parts.entries()) {
      if (!isFolder(node)) throw new Error(`${parts.slice(0, i).join('/')} 는 파일입니다.`);
      const { children } = await this.list(node);
      let hit = children.find((c) => c.name === part);
      if (!hit && i === 0) hit = (await this.apps()).find((a) => a.name === part || a.zone === part);
      if (!hit) {
        const names = children.map((c) => c.name).join(', ');
        throw new Error(`없습니다: ${parts.slice(0, i + 1).join('/')}. ${parts.slice(0, i).join('/') || '/'} 에 있는 것: ${names || '없음'}` +
          (i === 0 ? '. 앱 보관함은 `icloud ls --apps` 로 봅니다.' : ''));
      }
      node = hit;
    }
    return node;
  }

  /**
   * 폴더 아래 전부. files 는 상대 경로 → 파일, dirs 는 폴더 상대 경로, skipped 는 건너뛴 이름.
   * 폴더는 단계마다 CONCURRENCY 개씩 함께 읽는다.
   */
  async walk(folder) {
    const files = new Map();
    const dirs = [];
    const skipped = [];
    let level = [{ node: folder, rel: '' }];
    while (level.length) {
      const listed = await mapLimit(level, CONCURRENCY, async (f) => ({ f, ...(await this.list(f.node)) }));
      level = [];
      for (const { f, children, skipped: s } of listed) {
        skipped.push(...s.map((n) => (f.rel ? `${f.rel}/${n}` : n)));
        for (const c of children) {
          const rel = f.rel ? `${f.rel}/${c.name}` : c.name;
          if (isFolder(c)) {
            dirs.push(rel);
            level.push({ node: c, rel });
          } else files.set(rel, c);
        }
      }
    }
    return { files, dirs, skipped };
  }

  /**
   * 파일 하나를 path 에 쓴다. 같은 폴더의 임시 파일에 받은 뒤 옮기므로 받다 멈춰도 반쯤 쓴 파일이 남지 않는다.
   * overwrite 가 아니면 있는 파일을 덮어쓰지 않는다. 0바이트 파일은 docws 가 400 을 주므로 묻지 않고 빈 파일을 만든다 (pyicloud DriveNode.open).
   */
  async download(node, path, { overwrite = false } = {}) {
    await mkdir(dirname(path), { recursive: true });
    const tmp = join(dirname(path), `.icloud-tmp-${process.pid}-${randomBytes(4).toString('hex')}`);
    try {
      if (node.size === 0) await writeFile(tmp, '');
      else await this.fetchTo(node, createWriteStream(tmp, { mode: 0o644 }));
      if (node.modified) await utimes(tmp, new Date(), new Date(node.modified));
      if (overwrite) await rename(tmp, path);
      else await link(tmp, path);
    } catch (e) {
      if (e.code === 'EEXIST') throw new Error(`이미 있는 파일이라 덮어쓰지 않았습니다: ${path}`);
      throw e;
    } finally {
      await rm(tmp, { force: true });
    }
  }

  /** 파일 내용을 쓰기 스트림으로 보낸다. stdout 은 닫지 않는다. */
  async fetchTo(node, stream) {
    const end = stream !== process.stdout;
    if (node.size === 0) return void (end && stream.end());
    const meta = await this.call(`${this.ws.docws}/ws/${encodeURIComponent(node.zone)}/download/by_id`, { query: { document_id: node.id } });
    const url = meta?.data_token?.url ?? meta?.package_token?.url;
    if (typeof url !== 'string') throw new Error(`내려받을 주소가 없습니다: ${node.name}`);
    const res = await this.http.fetch(url, { query: this.params, download: true });
    if (!res.ok) throw new HttpError(`${node.name} 을 내려받지 못했습니다 (${res.status})`, res.status, null);
    await pipeline(Readable.fromWeb(res.body), stream, { end });
  }
}
