// Google API 호출. 읽기 명령은 GET, 쓰기 명령만 POST, PUT 을 쓴다. 지우는 요청(DELETE)은 쓰지 않는다.
import { getAccessToken, insufficientScopeMessage } from './auth.js';

// 로그인 때 권한 화면에서 체크박스를 끄면 API가 이렇게 403을 준다.
export const isInsufficientScope = (status, data) =>
  status === 403 &&
  (data?.error?.details?.some?.((d) => d?.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT') ||
    /insufficient authentication scopes/i.test(data?.error?.message ?? ''));

export const SHEETS = 'https://sheets.googleapis.com/v4/spreadsheets';
export const DRIVE = 'https://www.googleapis.com/drive/v3/files';

const apiName = (url) =>
  url.hostname.startsWith('sheets.') ? 'Sheets' : url.hostname.startsWith('docs.') ? 'Docs' : 'Drive';

// 요청 한 번. body 가 있으면 JSON 으로 보낸다. raw 면 본문을 읽지 않고 Response 를 그대로 돌려준다 (내려받기용).
export async function request(method, base, { query = {}, body, raw = false } = {}) {
  const url = new URL(base);
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }
  const send = async (token) => fetch(url, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });

  let res = await send(await getAccessToken());
  if (res.status === 401) res = await send(await getAccessToken({ force: true }));
  if (res.ok && raw) return res;
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    if (res.ok) throw new Error(`${apiName(url)} API 응답을 읽지 못했습니다.`);
  }
  if (!res.ok) {
    const msg = data?.error?.message || res.statusText;
    const err = new Error(isInsufficientScope(res.status, data)
      ? await insufficientScopeMessage()
      : `${apiName(url)} API ${res.status}: ${msg}`);
    err.status = res.status;
    throw err;
  }
  return data;
}

export const get = (base, query, opts) => request('GET', base, { ...opts, query });

export const enc = encodeURIComponent;
