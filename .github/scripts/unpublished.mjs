// cli/ 아래 package.json 이 있는 폴더 가운데, 그 버전이 npm 에 아직 없는 폴더를 한 줄에 하나씩 찍는다.
// publish 워크플로가 이 목록만 테스트하고 올린다.
//
//   node .github/scripts/unpublished.mjs [cli 폴더]
//
// npm 조회가 404 말고 다른 이유로 실패하면 그 폴더를 건너뛰지 않고 멈춘다.
// 조회 실패를 "없음"으로 보면 이미 있는 버전을 다시 올리려 하고, "있음"으로 보면 배포가 조용히 빠진다.

import { execFile } from 'node:child_process';
import { readdir, readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);

// name@version 이 npm 에 있으면 true, 없으면 false.
export async function npmHasVersion(name, version) {
  try {
    const { stdout } = await run('npm', ['view', `${name}@${version}`, 'version', '--json']);
    // 패키지는 있고 그 버전만 없으면 npm 은 성공으로 끝나고 아무것도 찍지 않는다.
    return stdout.trim() !== '';
  } catch (err) {
    if (/\bE404\b/.test(`${err.stdout}\n${err.stderr}`)) return false;
    throw new Error(`npm view ${name}@${version} 실패: ${(err.stderr || err.message).trim()}`);
  }
}

export async function listPackages(cliDir) {
  const entries = await readdir(cliDir, { withFileTypes: true });
  const packages = [];
  for (const entry of entries.filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const dir = join(cliDir, entry.name);
    let pkg;
    try {
      pkg = JSON.parse(await readFile(join(dir, 'package.json'), 'utf8'));
    } catch (err) {
      if (err.code === 'ENOENT') continue;
      throw err;
    }
    if (pkg.private) continue;
    packages.push({ dir, name: pkg.name, version: pkg.version });
  }
  return packages;
}

export async function unpublished(cliDir, hasVersion = npmHasVersion) {
  const result = [];
  for (const pkg of await listPackages(cliDir)) {
    if (!(await hasVersion(pkg.name, pkg.version))) result.push(pkg);
  }
  return result;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const cliDir = process.argv[2] ?? 'cli';
  for (const pkg of await unpublished(cliDir)) console.log(pkg.dir);
}
