import { getAccessToken, insufficientScopeMessage } from './auth.js';

// 로그인 때 권한 화면에서 체크박스를 끄면 API가 이렇게 403을 준다.
export const isInsufficientScope = (status, data) =>
  status === 403 &&
  (data?.error?.details?.some?.((d) => d?.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT') ||
    /insufficient authentication scopes/i.test(data?.error?.message ?? ''));

const BASE = 'https://tasks.googleapis.com/tasks/v1';

async function request(method, path, { query, body } = {}) {
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }
  const send = async (token) =>
    fetch(url, {
      method,
      headers: {
        authorization: `Bearer ${token}`,
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });

  let res = await send(await getAccessToken());
  if (res.status === 401) res = await send(await getAccessToken({ force: true }));
  if (res.status === 204) return null;
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const msg = data?.error?.message || res.statusText;
    const err = new Error(isInsufficientScope(res.status, data)
      ? await insufficientScopeMessage()
      : `Tasks API ${res.status}: ${msg}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

const enc = encodeURIComponent;

async function paged(path, query) {
  const items = [];
  let pageToken;
  do {
    const r = await request('GET', path, { query: { ...query, pageToken } });
    items.push(...(r.items ?? []));
    pageToken = r.nextPageToken;
  } while (pageToken);
  return items;
}

export const listTaskLists = () => paged('/users/@me/lists', { maxResults: 100 });

export const getTaskList = (id) => request('GET', `/users/@me/lists/${enc(id)}`);

export const insertTaskList = (title) => request('POST', '/users/@me/lists', { body: { title } });

// 끝낸 일은 Google 앱에서 지우면 hidden이 된다. 끝낸 일까지 볼 때는 hidden도 함께 받아야 다 보인다.
export const listTasks = (listId, { done = false } = {}) =>
  paged(`/lists/${enc(listId)}/tasks`, {
    maxResults: 100,
    showCompleted: done,
    showHidden: done,
  });

export const getTask = (listId, id) => request('GET', `/lists/${enc(listId)}/tasks/${enc(id)}`);

export const insertTask = (listId, task, { parent } = {}) =>
  request('POST', `/lists/${enc(listId)}/tasks`, { query: { parent }, body: task });

export const patchTask = (listId, id, patch) =>
  request('PATCH', `/lists/${enc(listId)}/tasks/${enc(id)}`, { body: patch });

export const deleteTask = (listId, id) => request('DELETE', `/lists/${enc(listId)}/tasks/${enc(id)}`);

// 끝낸 일을 목록에서 숨긴다 (지우지는 않는다).
export const clearTasks = (listId) => request('POST', `/lists/${enc(listId)}/clear`);
