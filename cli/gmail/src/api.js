import { getAccessToken, insufficientScopeMessage } from './auth.js';
import { requireWriteScope, writeScopeMessage } from './write-scope.js';

// 로그인 때 권한 화면에서 체크박스를 끄면 API가 이렇게 403을 준다.
export const isInsufficientScope = (status, data) =>
  status === 403 &&
  (data?.error?.details?.some?.((d) => d?.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT') ||
    /insufficient authentication scopes/i.test(data?.error?.message ?? ''));

const BASE = 'https://gmail.googleapis.com/gmail/v1/users/me';

// write 면 부르기 전에 쓰기 권한을 확인하고, 권한 부족 403 을 쓰기 권한 안내로 바꾼다.
async function request(method, path, { query = {}, body, write = false } = {}) {
  if (write) await requireWriteScope();
  const url = new URL(BASE + path);
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined) continue;
    for (const one of [v].flat()) url.searchParams.append(k, String(one));
  }
  const send = async (token) => fetch(url, {
    method,
    headers: {
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  let res = await send(await getAccessToken());
  if (res.status === 401) res = await send(await getAccessToken({ force: true }));
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const msg = data?.error?.message || res.statusText;
    let message = `Gmail API ${res.status}: ${msg}`;
    if (isInsufficientScope(res.status, data)) message = write ? await writeScopeMessage() : await insufficientScopeMessage();
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return data;
}

const get = (path, query) => request('GET', path, { query });
const post = (path, body) => request('POST', path, { body, write: true });

const enc = encodeURIComponent;

export const listLabels = async () => (await get('/labels')).labels ?? [];

// 검색어(와 라벨)에 맞는 메일 id를 최신순으로 max개까지: [{ id, threadId }]
export async function listMessageIds({ q, labelIds, max }) {
  const ids = [];
  let pageToken;
  do {
    const r = await get('/messages', {
      q: q || undefined,
      labelIds,
      maxResults: Math.min(500, max - ids.length),
      pageToken,
    });
    ids.push(...(r.messages ?? []));
    pageToken = r.nextPageToken;
  } while (pageToken && ids.length < max);
  return ids.slice(0, max);
}

export const LIST_HEADERS = ['From', 'Subject', 'Date'];

// 목록용: 헤더 몇 개와 snippet만 받는다.
export const getMessageMeta = (id) =>
  get(`/messages/${enc(id)}`, { format: 'metadata', metadataHeaders: LIST_HEADERS });

export const getMessage = (id) => get(`/messages/${enc(id)}`, { format: 'full' });

// 큰 본문은 body.data 대신 attachmentId로만 온다.
export const getAttachment = (messageId, attachmentId) =>
  get(`/messages/${enc(messageId)}/attachments/${enc(attachmentId)}`);

export const getDraft = (id) => get(`/drafts/${enc(id)}`, { format: 'full' });

// ---------- 쓰기 (gmail.modify) ----------

// 라벨 붙이기, 떼기. 읽음 표시(UNREAD), 보관(INBOX)도 라벨이다.
export const modifyLabels = (id, { add = [], remove = [] }) =>
  post(`/messages/${enc(id)}/modify`, { addLabelIds: add, removeLabelIds: remove });

export const trashMessage = (id) => post(`/messages/${enc(id)}/trash`);

// raw 는 RFC 2822 메일 전체를 base64url 로 바꾼 값.
export const createDraft = (raw) => post('/drafts', { message: { raw } });

export const sendDraft = (id) => post('/drafts/send', { id });

export const sendMessage = (raw) => post('/messages/send', { raw });

// 한꺼번에 너무 많이 부르지 않도록 n개씩 나눠 부른다.
export async function mapLimit(items, n, fn) {
  const results = new Array(items.length);
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, run));
  return results;
}
