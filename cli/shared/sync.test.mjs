import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sync } from './sync.mjs';

test('각 CLI 의 src/ 복사본이 cli/shared 원본과 같다', async () => {
  assert.deepEqual(await sync(), [], '원본을 고치고 `node cli/shared/sync.mjs` 를 돌리세요');
});
