import { createInterface } from 'node:readline/promises';
import * as api from './api.js';
import { currentAccount, listAccounts, login, logout } from './auth.js';
import { dueFilter, fromDue, parseDate, startOfDay, toDue, ymd } from './dates.js';

const DEFAULT_LIST = process.env.GTASK_LIST || '@default';

const out = (s = '') => process.stdout.write(s + '\n');
// --json 은 필요한 필드만 한 줄로, --raw 는 API 응답을 그대로 찍는다.
const json = (v, opts, slim) =>
  out(opts.raw ? JSON.stringify(v, null, 2) : JSON.stringify(slim ? (Array.isArray(v) ? v.map(slim) : slim(v)) : v));

// due 는 "YYYY-MM-DD", done 은 끝낸 일에만 true.
export const slimTask = (t) => ({
  id: t.id,
  title: t.title,
  done: t.status === 'completed' || undefined,
  due: fromDue(t.due),
  notes: t.notes,
  parent: t.parent,
  list: t._list,
});
const slimList = (l) => ({ id: l.id, title: l.title });

// --list 값은 목록 id 또는 이름. 이름이면 목록에서 찾는다.
async function resolveLists(names) {
  const wanted = names?.length ? names : [DEFAULT_LIST];
  if (wanted.every((n) => n === '@default')) return wanted.map((id) => ({ id, title: id }));
  const lists = await api.listTaskLists();
  return wanted.map((n) => {
    if (n === '@default') return { id: '@default', title: '@default' };
    const lower = n.toLowerCase();
    const hit =
      lists.find((l) => l.id === n) ??
      lists.find((l) => l.title?.toLowerCase() === lower) ??
      lists.find((l) => l.title?.toLowerCase().includes(lower));
    if (!hit) throw new Error(`할 일 목록을 찾지 못했습니다: "${n}" (gtask lists 로 목록을 보세요)`);
    return hit;
  });
}

async function oneList(list) {
  if (list?.length > 1) throw new Error('이 명령은 --list 를 하나만 받습니다.');
  return (await resolveLists(list))[0].id;
}

// "none", "없음", "" 이면 마감을 지운다 (null).
function dueValue(input, now) {
  if (['', 'none', '없음', '-'].includes(String(input).trim().toLowerCase())) return null;
  return toDue(parseDate(input, now));
}

// ---------- 출력 ----------

/**
 * 하위 할 일을 부모 바로 아래에 둔 순서로 펼친다: [{ task, depth }]
 * 부모가 목록에 없으면 (필터로 빠졌으면) 맨 위로 올린다.
 * byDue면 맨 위 할 일은 마감일 순 (마감 없는 일은 뒤), 아니면 Google의 "내 순서" (position).
 */
export function orderTasks(tasks, { byDue = false } = {}) {
  const ids = new Set(tasks.map((t) => t.id));
  const pos = (a, b) => (a.position ?? '').localeCompare(b.position ?? '');
  const due = (a, b) => (fromDue(a.due) ?? '9999').localeCompare(fromDue(b.due) ?? '9999') || pos(a, b);
  const children = new Map();
  const top = [];
  for (const t of tasks) {
    if (t.parent && ids.has(t.parent)) {
      if (!children.has(t.parent)) children.set(t.parent, []);
      children.get(t.parent).push(t);
    } else {
      top.push(t);
    }
  }
  const rows = [];
  const walk = (t, depth) => {
    rows.push({ task: t, depth });
    for (const c of (children.get(t.id) ?? []).sort(pos)) walk(c, depth + 1);
  };
  for (const t of top.sort(byDue ? due : pos)) walk(t, 0);
  return rows;
}

// 한 줄 요약: "[ ] 장보기 ~12-24 지남 #id". 토큰을 아끼려고 군더더기를 뺐다.
export function taskLine(t, { showId = false, depth = 0, now = new Date() } = {}) {
  let s = `${'  '.repeat(depth)}[${t.status === 'completed' ? 'x' : ' '}] ${t.title || '(제목 없음)'}`;
  const d = fromDue(t.due);
  if (d) {
    s += ` ~${d.startsWith(`${now.getFullYear()}-`) ? d.slice(5) : d}`;
    if (t.status !== 'completed' && d < ymd(startOfDay(now))) s += ' 지남';
  }
  if (t.notes) s += ' +메모';
  if (showId) s += ` #${t.id}`;
  return s;
}

function printTask(t) {
  out(taskLine(t, { showId: true }));
  if (t.notes) out(t.notes);
  if (t.completed && t.status === 'completed') out(`끝낸 날: ${ymd(new Date(t.completed))}`);
}

// ---------- 명령 ----------

export async function cmdAuth(_pos, opts) {
  const name = currentAccount();
  if (opts.logout) {
    await logout();
    out(`${name} 계정에서 로그아웃했습니다.`);
    return;
  }
  await login({ credentials: opts.credentials });
  const me = (await listAccounts()).find((a) => a.name === name);
  out(`${name} 계정으로 로그인했습니다${me?.email ? ` (${me.email})` : ''}.`);
}

export async function cmdAccounts(_pos, opts) {
  const accounts = await listAccounts();
  if (opts.json) return json(accounts, opts);
  if (!accounts.length) return out('로그인한 계정 없음. `gtask auth` 로 로그인하세요.');
  for (const a of accounts) {
    const mark = a.name === currentAccount() ? '*' : '';
    out(`${mark}${a.name}${a.email ? ` ${a.email}` : ''}`);
  }
}

export async function cmdLists([sub, ...rest], opts) {
  if (sub === 'add' || sub === 'new') {
    const title = rest.join(' ');
    if (!title) throw new Error('사용법: gtask lists add <이름>');
    const created = await api.insertTaskList(title);
    if (opts.json) return json(created, opts, slimList);
    return out(`만듦: ${created.title} ${created.id}`);
  }
  if (sub) throw new Error(`모르는 하위 명령입니다: lists ${sub} (gtask lists 또는 gtask lists add <이름>)`);
  const [lists, def] = await Promise.all([api.listTaskLists(), api.getTaskList('@default')]);
  if (opts.json) return json(lists, opts, slimList);
  for (const l of lists) out(`${l.id === def.id ? '*' : ''}${l.title} ${l.id}`);
}

export async function cmdList(pos, opts) {
  const filter = dueFilter(pos.join(' ') || undefined);
  const lists = opts.all ? await api.listTaskLists() : await resolveLists(opts.list);
  const q = opts.query?.toLowerCase();
  const results = await Promise.all(
    lists.map(async (l) => {
      const tasks = (await api.listTasks(l.id, { done: opts.done }))
        .filter((t) => !t.deleted && (t.title || t.notes))
        .filter((t) => !filter || filter(fromDue(t.due)))
        .filter((t) => !q || `${t.title ?? ''}\n${t.notes ?? ''}`.toLowerCase().includes(q));
      return { list: l, tasks };
    }),
  );
  if (opts.json) return json(results.flatMap((r) => r.tasks.map((t) => ({ ...t, _list: r.list.title }))), opts, slimTask);
  const many = results.length > 1;
  let shown = 0;
  for (const { list, tasks } of results) {
    if (!tasks.length) continue;
    if (many) out(`[${list.title}]`);
    for (const { task, depth } of orderTasks(tasks, { byDue: Boolean(filter) })) {
      out(taskLine(task, { showId: opts.ids, depth }));
      shown++;
    }
  }
  if (!shown) out('할 일 없음');
}

export async function cmdShow([id], opts) {
  if (!id) throw new Error('사용법: gtask show <id>');
  const t = await api.getTask(await oneList(opts.list), id);
  if (opts.json) return json(t, opts, slimTask);
  printTask(t);
}

export async function cmdAdd(pos, opts) {
  const title = pos.join(' ');
  if (!title) throw new Error('사용법: gtask add <제목> [--due <날짜>] [--notes ..] [--parent <id>]');
  const task = {
    title,
    ...(opts.due && { due: dueValue(opts.due) ?? undefined }),
    ...(opts.notes && { notes: opts.notes }),
  };
  const created = await api.insertTask(await oneList(opts.list), task, { parent: opts.parent });
  if (opts.json) return json(created, opts, slimTask);
  out(`만듦: ${taskLine(created, { showId: true })}`);
}

export async function cmdUpdate([id], opts) {
  if (!id) throw new Error('사용법: gtask update <id> [--title ..] [--due <날짜|none>] [--notes ..]');
  const patch = {};
  if (opts.title !== undefined) patch.title = opts.title;
  if (opts.notes !== undefined) patch.notes = opts.notes;
  if (opts.due !== undefined) patch.due = dueValue(opts.due);
  if (!Object.keys(patch).length) throw new Error('바꿀 내용이 없습니다. --title, --due, --notes 같은 옵션을 주세요.');
  const updated = await api.patchTask(await oneList(opts.list), id, patch);
  if (opts.json) return json(updated, opts, slimTask);
  out(`고침: ${taskLine(updated, { showId: true })}`);
}

async function setStatus(ids, opts, done) {
  if (!ids.length) throw new Error(`사용법: gtask ${done ? 'done' : 'undone'} <id> [<id> ...]`);
  const listId = await oneList(opts.list);
  const patch = done ? { status: 'completed' } : { status: 'needsAction', completed: null };
  const results = [];
  for (const id of ids) results.push(await api.patchTask(listId, id, patch));
  if (opts.json) return json(results, opts, slimTask);
  for (const t of results) out(`${done ? '끝냄' : '되돌림'}: ${t.title || t.id}`);
}

export const cmdDone = (ids, opts) => setStatus(ids, opts, true);
export const cmdUndone = (ids, opts) => setStatus(ids, opts, false);

async function confirm(question) {
  if (!process.stdin.isTTY) throw new Error('터미널이 아니라서 확인을 받을 수 없습니다. 진행하려면 --yes 를 붙이세요.');
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await rl.question(question)).trim().toLowerCase();
  rl.close();
  return answer === 'y' || answer === 'yes';
}

export async function cmdDelete([id], opts) {
  if (!id) throw new Error('사용법: gtask delete <id> [--yes]');
  const listId = await oneList(opts.list);
  const t = await api.getTask(listId, id);
  if (!opts.yes) {
    printTask(t);
    if (!(await confirm('\n이 할 일을 지울까요? 하위 할 일도 함께 지워집니다. [y/N] '))) return out('취소');
  }
  await api.deleteTask(listId, id);
  out(`지움: ${t.title || id}`);
}

export async function cmdClear(_pos, opts) {
  if (opts.list?.length > 1) throw new Error('이 명령은 --list 를 하나만 받습니다.');
  const [list] = await resolveLists(opts.list);
  const name = list.id === '@default' ? '기본' : list.title;
  if (!opts.yes && !(await confirm(`${name} 목록에서 끝낸 일을 모두 숨길까요? [y/N] `))) return out('취소');
  await api.clearTasks(list.id);
  out('끝낸 일을 숨겼습니다.');
}
