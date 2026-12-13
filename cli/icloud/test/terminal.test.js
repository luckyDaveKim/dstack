// 공유받은 Drive 파일 이름, 미리 알림 제목, 목록 이름의 제어 문자가 터미널에 날것으로 닿지 않는지 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FakeApple } from './fake-apple.js';
import { listRecord, reminderRecord } from './reminder-records.js';

const BIN = fileURLToPath(new URL('../bin/icloud.js', import.meta.url));
const home = await mkdtemp(join(tmpdir(), 'icloud-terminal-'));
const apple = await new FakeApple().start();
test.after(async () => {
  await apple.stop();
  await rm(home, { recursive: true, force: true });
});

// ESC 로 화면 지우기, OSC 52 로 클립보드 쓰기, CR 로 줄 덮어쓰기, C1(CSI) 를 섞는다.
const EVIL = 'a\x1b[2Jb\x1b]52;c;aGk=\x07c\rd\x9be';
const SHOWN = 'a\\x1b[2Jb\\x1b]52;c;aGk=\\x07c\\x0dd\\x9be';
const RAW = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/;

const docs = apple.drive.root.children.find((n) => n.name === 'Documents');
docs.children.push({ ...docs.children[0], drivewsid: 'FILE::com.apple.CloudDocs::X1', docwsid: 'X1', name: EVIL, extension: 'txt', etag: 'X1::1' });
apple.reminders = [listRecord('L-EVIL', EVIL), reminderRecord('R-EVIL', EVIL, { list: 'L-EVIL' })];

function icloud(args, input = '') {
  return new Promise((resolve, reject) => {
    const env = { ...process.env, XDG_CONFIG_HOME: join(home, 'config'), ICLOUD_IDMSA_URL: apple.url, ICLOUD_SETUP_URL: apple.url, TZ: 'Asia/Seoul' };
    delete env.ICLOUD_ACCOUNT;
    const p = spawn(process.execPath, [BIN, ...args], { env, stdio: 'pipe' });
    let stdout = '';
    let stderr = '';
    p.stdout.on('data', (d) => (stdout += d));
    p.stderr.on('data', (d) => (stderr += d));
    p.on('error', reject);
    p.on('close', (code) => resolve({ code, stdout, stderr }));
    p.stdin.end(input);
  });
}

test('로그인', async () => {
  const r = await icloud(['auth'], 'me@example.com\npw\n123456\n');
  assert.equal(r.code, 0, r.stderr);
});

test('ls: 파일 이름의 제어 문자를 보이는 표기로 찍고, --json 은 값을 그대로 둔다', async () => {
  const r = await icloud(['ls', 'Documents']);
  assert.equal(r.code, 0, r.stderr);
  assert.ok(!RAW.test(r.stdout.replace(/\n/g, '')), JSON.stringify(r.stdout));
  assert.ok(r.stdout.includes(`${SHOWN}.txt`), r.stdout);

  const j = await icloud(['ls', 'Documents', '--json']);
  assert.ok(!RAW.test(j.stdout.replace(/\n$/, '')), JSON.stringify(j.stdout));
  assert.ok(JSON.parse(j.stdout).some((n) => n.name === `${EVIL}.txt`));
});

test('오류: 메시지에 섞인 원격 이름의 제어 문자도 거른다', async () => {
  const r = await icloud(['ls', 'Documents/nope']);
  assert.equal(r.code, 1);
  assert.ok(!RAW.test(r.stderr.replace(/\n/g, '')), JSON.stringify(r.stderr));
  assert.ok(r.stderr.includes(SHOWN), r.stderr);
});

test('reminders: 목록 이름과 제목의 제어 문자를 보이는 표기로 찍고, --json 은 값을 그대로 둔다', async () => {
  const lists = await icloud(['reminders', 'lists']);
  assert.equal(lists.code, 0, lists.stderr);
  assert.equal(lists.stdout, `${SHOWN} (1)\n`);

  const list = await icloud(['reminders', 'list']);
  assert.equal(list.code, 0, list.stderr);
  assert.equal(list.stdout, `[ ] ${SHOWN} (${SHOWN})\n`);

  const j = await icloud(['reminders', 'list', '--json']);
  assert.ok(!RAW.test(j.stdout.replace(/\n$/, '')), JSON.stringify(j.stdout));
  assert.equal(JSON.parse(j.stdout)[0].title, EVIL);
});
