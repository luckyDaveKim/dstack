import { getAccessToken, insufficientScopeMessage } from './auth.js';

// 로그인 때 권한 화면에서 체크박스를 끄면 API가 이렇게 403을 준다.
export const isInsufficientScope = (status, data) =>
  status === 403 &&
  (data?.error?.details?.some?.((d) => d?.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT') ||
    /insufficient authentication scopes/i.test(data?.error?.message ?? ''));

const BASE = 'https://www.googleapis.com/calendar/v3';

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
      : `Calendar API ${res.status}: ${msg}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

const enc = encodeURIComponent;

export async function listCalendars() {
  const items = [];
  let pageToken;
  do {
    const r = await request('GET', '/users/me/calendarList', { query: { pageToken, maxResults: 250 } });
    items.push(...r.items);
    pageToken = r.nextPageToken;
  } while (pageToken);
  return items;
}

export async function listEvents(calendarId, { timeMin, timeMax, q }) {
  const items = [];
  let pageToken;
  do {
    const r = await request('GET', `/calendars/${enc(calendarId)}/events`, {
      query: { timeMin, timeMax, q, singleEvents: true, orderBy: 'startTime', maxResults: 2500, pageToken },
    });
    items.push(...r.items);
    pageToken = r.nextPageToken;
  } while (pageToken);
  return items;
}

export const getEvent = (calendarId, id) =>
  request('GET', `/calendars/${enc(calendarId)}/events/${enc(id)}`);

export const insertEvent = (calendarId, event) =>
  request('POST', `/calendars/${enc(calendarId)}/events`, { body: event });

export const patchEvent = (calendarId, id, patch) =>
  request('PATCH', `/calendars/${enc(calendarId)}/events/${enc(id)}`, { body: patch });

export const deleteEvent = (calendarId, id) =>
  request('DELETE', `/calendars/${enc(calendarId)}/events/${enc(id)}`);
