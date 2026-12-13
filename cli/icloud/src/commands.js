import { stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { createInterface as createAsk } from 'node:readline/promises';
import {
  authCommand, listAccounts, loadSession, loginName, readSession, removeSession, saveSession, setDefaultAccount, storeLogin,
} from './auth.js';
import { Drive, isFolder } from './drive.js';
import { Reminders, checkDue, nestReminders, parseRecords, selectReminders } from './reminders.js';
import { resume, signIn } from './signin.js';
import { runSync } from './sync.js';
import { safeJson, safeText } from './terminal.js';

// Drive 파일 이름, 미리 알림과 목록 이름은 공유한 사람이 정할 수 있으므로 찍는 곳에서 제어 문자를 거른다 (terminal.js).
const out = (s = '') => process.stdout.write(`${safeText(s)}\n`);
const say = (s) => process.stderr.write(`${safeText(s)}\n`);
// --json 은 값은 그대로 두고 DEL, C1 표기만 바꾼다. C0 는 JSON.stringify 가 이미 \u00NN 으로 쓴다.
const json = (v) => process.stdout.write(`${safeJson(JSON.stringify(v))}\n`);

// ---------- 입력 ----------

// 터미널이면 한 줄씩 묻고 비밀번호는 화면에 찍지 않는다 (naver-mail 과 같은 방식).
// 터미널이 아니면(파이프) stdin 의 줄을 차례로 읽는다.
function prompter() {
  if (process.stdin.isTTY) {
    return {
      ask: async (question) => {
        const rl = createAsk({ input: process.stdin, output: process.stderr });
        try {
          return (await rl.question(question)).trim();
        } finally {
          rl.close();
        }
      },
      askHidden: (question) => {
        process.stderr.write(question);
        return hidden(process.stdin);
      },
      close: () => {},
    };
  }
  const rl = createInterface({ input: process.stdin, terminal: false });
  const lines = rl[Symbol.asyncIterator]();
  const next = async (question) => {
    process.stderr.write(question);
    const { value, done } = await lines.next();
    process.stderr.write('\n');
    if (done) throw new Error('입력이 끝나 더 물을 수 없습니다.');
    return value.trim();
  };
  return { ask: next, askHidden: next, close: () => rl.close() };
}

// raw mode 로 한 줄을 받는다. 글자를 화면에 찍지 않는다.
function hidden(stdin) {
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');
  return new Promise((resolveLine, reject) => {
    let s = '';
    const finish = () => {
      stdin.off('data', onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stderr.write('\n');
    };
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n' || ch === '\u0004') {
          finish();
          resolveLine(s);
          return;
        }
        if (ch === '\u0003') {
          finish();
          reject(new Error('취소했습니다.'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') s = s.slice(0, -1);
        else s += ch;
      }
    };
    stdin.on('data', onData);
  });
}

// ---------- 접속 ----------

// 저장한 세션을 이어 쓰고, 끝나면 새로 받은 쿠키와 서비스 주소를 저장한다.
async function withSession(fn) {
  const { name, session } = await loadSession();
  const hint = authCommand(name, session.appleId);
  const live = await resume(session, hint);
  try {
    return await fn(live, hint);
  } finally {
    await saveSession(name, { ...live.session, cookies: live.http.cookies });
  }
}

const withDrive = (fn) => withSession((live, hint) => fn(new Drive(live.http, live.session, hint)));
const withReminders = (fn) => withSession((live, hint) => fn(new Reminders(live.http, live.session, hint)));

// ---------- 출력 ----------

export function sizeText(n) {
  if (n < 1024) return `${n}B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)}KB`;
  return `${(n / 1024 / 1024).toFixed(1)}MB`;
}

const pad = (n) => String(n).padStart(2, '0');
const localTime = (iso) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export function nodeLine(n) {
  if (n.type === 'app_library') return `${n.name}/ (앱 보관함 ${n.zone})`;
  if (n.type === 'folder') return `${n.name}/`;
  return `${n.name} (${sizeText(n.size)}${n.modified ? `, ${localTime(n.modified)}` : ''})`;
}

// 미리 알림 한 줄: [ ] !!! 제목 (목록, 기한, 깃발)
const MARKS = { high: '!!! ', medium: '!! ', low: '! ' };

export function reminderLine(r) {
  const due = r.due === null ? null : r.allDay ? r.due : localTime(r.due);
  const extra = [r.list, due, r.flagged ? '깃발' : null].filter(Boolean);
  const title = r.title ?? '(제목을 풀지 못함)';
  return `[${r.completed ? 'x' : ' '}] ${MARKS[r.priority] ?? ''}${title}${extra.length ? ` (${extra.join(', ')})` : ''}`;
}

const byName = (a, b) => (isFolder(b) - isFolder(a)) || a.name.localeCompare(b.name);
const remoteKey = (path) => String(path ?? '').split('/').filter(Boolean).join('/') || '/';

// ---------- 명령 ----------

export async function cmdAuth(_pos, opts) {
  if (opts.logout) {
    out(`${await removeSession()} 계정의 세션 파일을 지웠습니다.`);
    return;
  }
  const p = prompter();
  try {
    const appleId = opts.user || (await p.ask('Apple ID: '));
    if (!appleId) throw new Error('Apple ID 를 넣어 주세요.');
    const name = await loginName(appleId, opts.name);
    const password = await p.askHidden('비밀번호: ');
    if (!password) throw new Error('비밀번호를 넣어 주세요.');
    const { session, warning } = await signIn({ appleId, password, previous: await readSession(name), ask: p.ask, say });
    const me = await storeLogin(name, session);
    out(`${name} 계정으로 로그인했습니다 (${appleId}). ` +
      (me.isDefault ? '기본 계정입니다.' : `기본 계정으로 쓰려면 \`icloud accounts --set-default ${name}\` 를 실행하세요.`));
    if (warning) say(`icloud: ${warning}`);
  } finally {
    p.close();
  }
}

export async function cmdAccounts(_pos, opts) {
  const def = opts['set-default'];
  if (def) {
    await setDefaultAccount(def);
    return out(`기본 계정을 ${def} 로 바꿨습니다.`);
  }
  const accounts = await listAccounts();
  if (opts.json) return json(accounts);
  if (!accounts.length) return out('로그인한 계정 없음. `icloud auth` 로 로그인하세요.');
  for (const a of accounts) out(`${a.default ? '*' : ''}${a.name}${a.appleId ? ` ${a.appleId}` : ''}`);
}

const slim = ({ name, type, size, modified, etag, zone, id, drivewsid }) => ({ name, type, size, modified, etag, zone, id, drivewsid });

export async function cmdLs([path], opts) {
  const items = await withDrive(async (drive) => {
    if (opts.apps) return drive.apps();
    const node = await drive.resolve(path ?? '/');
    return isFolder(node) ? (await drive.list(node)).children : [node];
  });
  items.sort(byName);
  if (opts.json) return json(items.map(slim));
  if (!items.length) return out('비어 있음');
  for (const n of items) out(nodeLine(n));
}

export async function cmdGet([path], opts) {
  if (!path) throw new Error('사용법: icloud get <경로> [-o <파일|폴더|->]');
  await withDrive(async (drive) => {
    const node = await drive.resolve(path);
    if (isFolder(node)) throw new Error(`${path} 는 폴더입니다. 폴더는 \`icloud sync <원격 폴더> <로컬 폴더>\` 로 받습니다.`);
    if (opts.out === '-') return drive.fetchTo(node, process.stdout);
    // 로컬 이름은 NFC 로 쓴다 (sync 와 같다).
    const name = node.name.normalize('NFC');
    let target = resolve(opts.out ?? name);
    if ((await stat(target).catch(() => null))?.isDirectory()) target = join(target, name);
    await drive.download(node, target);
    out(target);
  });
}

export async function cmdSync([remote, local, ...rest], opts) {
  if (!remote || !local || rest.length) throw new Error('사용법: icloud sync <원격 폴더> <로컬 폴더> [--dry-run] [--json]');
  const dryRun = Boolean(opts['dry-run']);
  const r = await withDrive(async (drive) => {
    const node = await drive.resolve(remote);
    if (!isFolder(node)) throw new Error(`${remote} 는 파일입니다. 파일 하나는 \`icloud get\` 으로 받습니다.`);
    return runSync(drive, node, remoteKey(remote), local, { dryRun });
  });
  if (r.failed.length) process.exitCode = 1;
  if (opts.json) {
    return json({
      remote: remoteKey(remote), local: resolve(local), dryRun, added: r.add, changed: r.change, removed: r.remove,
      unchanged: r.unchanged, conflicts: r.conflict, skipped: r.skipped, failed: r.failed,
    });
  }
  for (const p of r.add) out(`+ ${p}`);
  for (const p of r.change) out(`~ ${p}`);
  for (const p of r.remove) out(`- ${p}`);
  for (const p of r.conflict) say(`! ${p}: 로컬에 sync 가 만들지 않은 파일이 있어 건너뜁니다`);
  for (const p of r.skipped) say(`! ${p}: 로컬 파일 이름으로 쓸 수 없어 건너뜁니다`);
  for (const f of r.failed) say(`x ${f.path}: ${f.error}`);
  out(`새 파일 ${r.add.length}, 바뀐 파일 ${r.change.length}, 지운 파일 ${r.remove.length}, 그대로 ${r.unchanged}` +
    `${r.conflict.length + r.skipped.length ? `, 건너뜀 ${r.conflict.length + r.skipped.length}` : ''}` +
    `${r.failed.length ? `, 실패 ${r.failed.length}` : ''}${dryRun ? ' (--dry-run: 바꾸지 않았습니다)' : ''}`);
}

const REMINDERS_USAGE = '사용법: icloud reminders lists [--json] 또는 icloud reminders list [--list <이름>] [--due today|overdue|<YYYY-MM-DD>] [--all] [--json]';

export async function cmdReminders([sub, ...rest], opts) {
  if (rest.length || (sub !== 'lists' && sub !== 'list')) throw new Error(REMINDERS_USAGE);
  if (sub === 'lists' && (opts.list !== undefined || opts.due !== undefined || opts.all)) {
    throw new Error(`reminders lists 는 --json 만 받습니다. ${REMINDERS_USAGE}`);
  }
  checkDue(opts.due);
  const { records, skipped } = await withReminders(async (rem) => ({ records: await rem.records(), skipped: rem.skipped }));
  if (skipped.length) {
    const codes = [...new Set(skipped.map((s) => s.serverErrorCode))].join(', ');
    say(`icloud: 레코드 ${skipped.length}개를 받지 못해 뺐습니다 (${codes}).`);
  }
  const data = parseRecords(records);
  if (sub === 'lists') {
    if (opts.json) return json(data.lists);
    if (!data.lists.length) return out('목록 없음');
    for (const l of data.lists) out(`${l.name} (${l.open})`);
    return;
  }
  // 하위 항목은 부모 바로 아래에 둔다. 글자 출력은 깊이만큼 두 칸씩 들여쓴다.
  const items = nestReminders(selectReminders(data, { list: opts.list, due: opts.due, all: Boolean(opts.all) }));
  const broken = items.filter(({ reminder }) => reminder.title === null).length;
  if (broken) say(`icloud: 미리 알림 ${broken}개의 제목을 풀지 못했습니다.`);
  if (opts.json) return json(items.map(({ reminder }) => reminder));
  if (!items.length) return out('미리 알림 없음');
  for (const { reminder, depth } of items) out(`${'  '.repeat(depth)}${reminderLine(reminder)}`);
}
