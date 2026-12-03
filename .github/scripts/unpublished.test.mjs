import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { npmHasVersion, unpublished } from './unpublished.mjs';

async function makeCli(packages) {
  const root = await mkdtemp(join(tmpdir(), 'unpublished-'));
  for (const [dir, pkg] of Object.entries(packages)) {
    await mkdir(join(root, dir), { recursive: true });
    if (pkg) await writeFile(join(root, dir, 'package.json'), JSON.stringify(pkg));
  }
  return root;
}

test('npm 에 없는 버전의 폴더만 고른다', async () => {
  const root = await makeCli({
    gmail: { name: '@dstack-cli/gmail', version: '0.4.0' },
    gcal: { name: '@dstack-cli/gcal', version: '0.6.0' },
    newcli: { name: '@dstack-cli/newcli', version: '0.1.0' },
    notes: null,
    secret: { name: 'secret', version: '1.0.0', private: true },
  });
  const onNpm = new Set(['@dstack-cli/gmail@0.4.0', '@dstack-cli/gcal@0.5.0']);
  const result = await unpublished(root, async (name, version) => onNpm.has(`${name}@${version}`));
  assert.deepEqual(
    result.map((p) => p.dir),
    [join(root, 'gcal'), join(root, 'newcli')],
  );
});

test('조회가 실패하면 멈춘다', async () => {
  const root = await makeCli({ gmail: { name: '@dstack-cli/gmail', version: '0.4.0' } });
  await assert.rejects(
    unpublished(root, async () => {
      throw new Error('network');
    }),
    /network/,
  );
});

async function withFakeNpm(script, fn) {
  const bin = await mkdtemp(join(tmpdir(), 'fake-npm-'));
  await writeFile(join(bin, 'npm'), `#!/bin/sh\n${script}\n`);
  await chmod(join(bin, 'npm'), 0o755);
  const saved = process.env.PATH;
  process.env.PATH = `${bin}:${saved}`;
  try {
    return await fn();
  } finally {
    process.env.PATH = saved;
  }
}

test('npmHasVersion: 버전이 있으면 true', async () => {
  await withFakeNpm(`echo '"0.4.0"'`, async () => {
    assert.equal(await npmHasVersion('@dstack-cli/gmail', '0.4.0'), true);
  });
});

test('npmHasVersion: 패키지는 있고 버전만 없으면(빈 출력) false', async () => {
  await withFakeNpm(`exit 0`, async () => {
    assert.equal(await npmHasVersion('@dstack-cli/gmail', '9.9.9'), false);
  });
});

test('npmHasVersion: 패키지가 없으면(E404) false', async () => {
  await withFakeNpm(`echo '{"error":{"code":"E404"}}'; echo 'npm error code E404' >&2; exit 1`, async () => {
    assert.equal(await npmHasVersion('@dstack-cli/newcli', '0.1.0'), false);
  });
});

test('npmHasVersion: 다른 오류는 던진다', async () => {
  await withFakeNpm(`echo 'npm error code E403' >&2; exit 1`, async () => {
    await assert.rejects(npmHasVersion('@dstack-cli/gmail', '0.4.0'), /E403/);
  });
});
