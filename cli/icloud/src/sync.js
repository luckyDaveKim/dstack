// iCloud 폴더 → 로컬 폴더 한 방향 미러. iCloud 에는 아무것도 쓰지 않는다.
// 로컬 폴더의 .icloud-sync.json(목록 파일)에 sync 가 만든 파일만 적고, 그 파일만 바꾸거나 지운다.
import { lstat, mkdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { SessionExpired } from './auth.js';

export const MANIFEST = '.icloud-sync.json';
const CONCURRENCY = 4;
const SAVE_EVERY = 100;

/**
 * 목록 파일 모양.
 * { version: 1, remote: "<원격 경로>", files: { "<상대 경로>": { etag, size, mtime } } }
 * etag 가 null 인 칸은 받기 시작했지만 끝나지 않은 파일이다. 그 경로는 sync 것이고 다음에 다시 받는다.
 */
const emptyManifest = (remote) => ({ version: 1, remote, files: {} });

/**
 * 할 일 정하기. remote: 상대 경로 → DriveNode, manifest: 목록 파일, local: 로컬에 이미 있는 상대 경로.
 * - add: 원격에만 있고 로컬에 없다
 * - change: sync 가 만든 파일인데 etag 나 크기가 바뀌었거나 로컬에서 없어졌다
 * - remove: sync 가 만든 파일인데 원격에서 없어졌다
 * - conflict: 원격에 있는데 로컬에 sync 가 만들지 않은 파일이 이미 있다. 건드리지 않는다
 * 목록 파일에 없는 로컬 파일은 지우지도 바꾸지도 않는다.
 */
export function planSync(remote, manifest, local) {
  const known = manifest.files;
  const plan = { add: [], change: [], remove: [], conflict: [], unchanged: 0 };
  for (const [rel, node] of remote) {
    const had = known[rel];
    if (rel === MANIFEST) plan.conflict.push(rel);
    else if (!had) (local.has(rel) ? plan.conflict : plan.add).push(rel);
    else if (had.etag !== node.etag || had.size !== node.size || !local.has(rel)) plan.change.push(rel);
    else plan.unchanged++;
  }
  for (const rel of Object.keys(known)) if (!remote.has(rel)) plan.remove.push(rel);
  for (const k of ['add', 'change', 'remove', 'conflict']) plan[k].sort();
  return plan;
}

async function exists(path) {
  try {
    await lstat(path);
    return true;
  } catch (e) {
    // ENAMETOOLONG: 그 이름으로는 이 디스크에 파일이 있을 수 없다 (예전 판의 분해형 이름이 255바이트를 넘은 경우).
    if (e.code === 'ENOENT' || e.code === 'ENOTDIR' || e.code === 'ENAMETOOLONG') return false;
    throw e;
  }
}

async function readManifest(dir, remote) {
  let data;
  try {
    data = JSON.parse(await readFile(join(dir, MANIFEST), 'utf8'));
  } catch (e) {
    if (e.code === 'ENOENT') return emptyManifest(remote);
    throw new Error(`${join(dir, MANIFEST)} 를 읽지 못했습니다: ${e.message}`);
  }
  if (data?.version !== 1 || typeof data.files !== 'object' || data.files === null) {
    throw new Error(`${join(dir, MANIFEST)} 가 icloud sync 목록 파일이 아닙니다.`);
  }
  // 목록 파일은 로컬 파일이지만 그 경로를 지우므로 폴더 밖을 가리키는 칸이 있으면 쓰지 않는다.
  const outside = Object.keys(data.files).find((rel) => rel.split('/').some((p) => p === '' || p === '.' || p === '..'));
  if (outside !== undefined) throw new Error(`${join(dir, MANIFEST)} 에 폴더 밖을 가리키는 경로가 있습니다: ${outside}`);
  // 다른 원격 폴더의 미러에 받으면 지금 원격에 없는 파일을 모두 지우게 되므로 멈춘다.
  if (data.remote !== remote) {
    throw new Error(`${dir} 는 다른 원격 폴더(${data.remote})의 미러입니다. 다른 로컬 폴더를 주세요.`);
  }
  return data;
}

async function writeManifest(dir, manifest) {
  const path = join(dir, MANIFEST);
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(manifest, null, 1) + '\n');
  await rename(tmp, path);
}

const nfc = (s) => s.normalize('NFC');

// 예전 판이 원격 이름 그대로(분해형 NFD 포함) 적은 미러를 NFC 이름으로 한 번 옮긴다. 다시 받지 않는다.
// dryRun 이면 목록만 메모리에서 바꾼다. 맥(APFS)은 두 꼴을 같은 이름으로 보고 리눅스는 다른 이름으로 보므로,
// 옮기기 전에 두 경로가 같은 것(inode)인지 본다: 같으면 이름 꼴만 바꾸고, 다르면 NFC 쪽으로 옮긴다.
async function migrateToNfc(dir, manifest, dryRun) {
  const old = Object.keys(manifest.files).filter((rel) => rel !== nfc(rel));
  if (old.length === 0) return;
  if (!dryRun) {
    // 폴더를 얕은 것부터. 부모를 바꾼 뒤에는 자식을 NFC 부모 아래에서 찾는다.
    const folders = new Set();
    for (const rel of old) {
      const parts = rel.split('/');
      for (let i = 1; i < parts.length; i++) folders.add(parts.slice(0, i).join('/'));
    }
    const byDepth = [...folders].sort((a, b) => a.split('/').length - b.split('/').length);
    for (const f of byDepth) {
      const name = f.slice(f.lastIndexOf('/') + 1);
      if (name === nfc(name)) continue;
      const parent = nfc(f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '');
      await renameIfSame(join(dir, parent, name), join(dir, parent, nfc(name)));
    }
    for (const rel of old) {
      const to = join(dir, nfc(rel));
      const base = rel.slice(rel.lastIndexOf('/') + 1);
      const from = [join(dir, nfc(dirname(rel)), base), join(dir, rel)];
      for (const f of from) {
        if (!(await exists(f))) continue;
        await mkdir(dirname(to), { recursive: true });
        if (!(await renameIfSame(f, to)) && !(await exists(to))) await rename(f, to);
        break;
      }
    }
  }
  for (const rel of old) {
    manifest.files[nfc(rel)] ??= manifest.files[rel];
    delete manifest.files[rel];
  }
  if (dryRun) return;
  await writeManifest(dir, manifest);
  for (const rel of old) await pruneEmpty(dir, rel, new Set());
}

// from 과 to 가 같은 것(같은 inode)이면 이름 꼴만 바꾸고 true. from 이 없거나 다른 것이면 false.
async function renameIfSame(from, to) {
  const a = await lstat(from).catch(() => null);
  if (!a) return false;
  const b = await lstat(to).catch(() => null);
  if (b && (b.ino !== a.ino || b.dev !== a.dev)) return false;
  if (from !== to) await rename(from, to);
  return true;
}

// 지운 파일의 빈 부모 폴더를 root 까지 지운다. 원격에 있는 폴더(keep)나 비어 있지 않은 폴더에서 멈춘다.
async function pruneEmpty(root, rel, keep) {
  for (let d = dirname(rel); d !== '.' && d !== '/' && !keep.has(d); d = dirname(d)) {
    try {
      await rmdir(join(root, d));
    } catch {
      return;
    }
  }
}

/**
 * remoteNode(폴더) 를 localDir 로 미러한다. dryRun 이면 계획만 돌려준다.
 * 같은 일을 몇 번 돌려도, 중간에 멈춘 뒤 다시 돌려도 같은 결과가 되게 한다:
 * 받기 전에 받을 경로를 목록 파일에 먼저 적고(etag null), 받을 때마다 채운다.
 */
export async function runSync(drive, remoteNode, remotePath, localDir, { dryRun = false } = {}) {
  const dir = resolve(localDir);
  const walked = await drive.walk(remoteNode);
  // 로컬 경로는 늘 NFC 로 쓴다. iCloud 는 한글 이름을 분해형(NFD)으로 줄 때가 있는데, 리눅스는 두 꼴을 다른 이름으로 보고
  // 분해형 한글은 바이트가 세 배쯤이라 255 바이트 이름 한도를 넘기도 한다.
  const files = new Map([...walked.files].map(([rel, node]) => [nfc(rel), node]));
  const dirs = walked.dirs.map(nfc);
  const { skipped } = walked;
  const manifest = await readManifest(dir, remotePath);
  await migrateToNfc(dir, manifest, dryRun);
  const local = new Set();
  for (const rel of files.keys()) if (await exists(join(dir, rel))) local.add(rel);
  const plan = planSync(files, manifest, local);
  const result = { ...plan, skipped, failed: [] };
  if (dryRun) return result;

  await mkdir(dir, { recursive: true });
  const fetch = [...plan.add, ...plan.change];
  for (const rel of fetch) manifest.files[rel] = { etag: null, size: null, mtime: null };
  if (fetch.length || plan.remove.length || !(await exists(join(dir, MANIFEST)))) await writeManifest(dir, manifest);
  for (const d of dirs) if (!(await exists(join(dir, d)))) await mkdir(join(dir, d), { recursive: true });

  let done = 0;
  let next = 0;
  let stop = null;
  const worker = async () => {
    while (next < fetch.length && !stop) {
      const rel = fetch[next++];
      const node = files.get(rel);
      try {
        await drive.download(node, join(dir, rel), { overwrite: true });
        manifest.files[rel] = { etag: node.etag, size: node.size, mtime: node.modified };
        if (++done % SAVE_EVERY === 0) await writeManifest(dir, manifest);
      } catch (e) {
        if (e instanceof SessionExpired) stop = e;
        else result.failed.push({ path: rel, error: e.message });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, fetch.length) }, worker));
  if (stop) {
    await writeManifest(dir, manifest);
    throw stop;
  }

  const remoteDirs = new Set(dirs);
  for (const rel of plan.remove) {
    try {
      await rm(join(dir, rel), { force: true });
    } catch (e) {
      result.failed.push({ path: rel, error: e.message });
      continue;
    }
    delete manifest.files[rel];
    await pruneEmpty(dir, rel, remoteDirs);
  }
  if (fetch.length || plan.remove.length) await writeManifest(dir, manifest);
  return result;
}
