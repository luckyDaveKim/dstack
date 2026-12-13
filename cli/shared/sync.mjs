// cli/shared 의 원본 파일을 각 CLI 의 src/ 로 복사한다.
// CLI 는 폴더마다 따로 npm 에 올리고 패키지에는 그 폴더의 bin/, src/ 만 들어가므로, 공용 코드는 복사본으로 둔다.
//   node cli/shared/sync.mjs          복사한다
//   node cli/shared/sync.mjs --check  복사하지 않고, 원본과 다른 복사본을 찍고 1로 끝난다
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SHARED = dirname(fileURLToPath(import.meta.url));
const CLI = join(SHARED, '..');
const GOOGLE = ['gcal', 'gdoc', 'gdrive', 'gmail', 'gsheet', 'gtask'];

// 원본 파일 → 복사할 CLI 와 src/ 안의 이름.
export const COPIES = [
  { from: 'google-auth.js', to: 'auth.js', clis: GOOGLE },
  { from: 'update.js', to: 'update.js', clis: [...GOOGLE, 'icloud', 'naver-mail'] },
  { from: 'since.js', to: 'since.js', clis: ['gdrive', 'gmail', 'naver-mail'] },
  { from: 'terminal.js', to: 'terminal.js', clis: ['gmail', 'icloud', 'naver-mail'] },
  { from: 'drive.js', to: 'drive.js', clis: ['gdoc', 'gdrive', 'gsheet'] },
];

const read = async (path) => {
  try {
    return await readFile(path, 'utf8');
  } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
};

/** 원본과 다른 복사본(없는 것 포함)의 경로. write 면 원본으로 덮어쓴다. */
export async function sync({ write = false } = {}) {
  const changed = [];
  for (const { from, to, clis } of COPIES) {
    const source = await readFile(join(SHARED, from), 'utf8');
    for (const cli of clis) {
      const path = join(CLI, cli, 'src', to);
      if ((await read(path)) === source) continue;
      changed.push(relative(join(CLI, '..'), path));
      if (write) await writeFile(path, source);
    }
  }
  return changed;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  const changed = await sync({ write: !check });
  if (check && changed.length) {
    console.error(`원본(cli/shared)과 다른 복사본입니다. 원본을 고치고 \`node cli/shared/sync.mjs\` 를 돌리세요:\n${changed.join('\n')}`);
    process.exit(1);
  }
  if (!check) console.log(changed.length ? `복사했습니다:\n${changed.join('\n')}` : '모두 원본과 같습니다.');
}
