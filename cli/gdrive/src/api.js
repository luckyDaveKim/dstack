// Google API 호출. 읽기 명령은 GET, 쓰기 명령(upload, mkdir)만 POST, PUT 을 쓴다. 지우는 요청(DELETE)은 쓰지 않는다.
import { getAccessToken, insufficientScopeMessage } from './auth.js';

// 로그인 때 권한 화면에서 체크박스를 끄면 API가 이렇게 403을 준다.
export const isInsufficientScope = (status, data) =>
  status === 403 &&
  (data?.error?.details?.some?.((d) => d?.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT') ||
    /insufficient authentication scopes/i.test(data?.error?.message ?? ''));

export const DRIVE = 'https://www.googleapis.com/drive/v3/files';
export const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

// 요청 한 번. body 는 JSON 으로, data 는 그대로(파일 내용) 보낸다.
// raw 면 성공한 응답의 본문을 읽지 않고 Response 를 그대로 돌려준다 (내려받기, 올리기 시작).
export async function request(method, base, { query = {}, body, data, headers = {}, raw = false } = {}) {
  const url = new URL(base);
  for (const [k, v] of Object.entries(query)) {
    if (v !== undefined) url.searchParams.set(k, String(v));
  }
  const send = async (token) => fetch(url, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json; charset=UTF-8' } : {}), ...headers },
    body: body ? JSON.stringify(body) : data,
  });

  let res = await send(await getAccessToken());
  if (res.status === 401) res = await send(await getAccessToken({ force: true }));
  if (res.ok && raw) return res;
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    if (res.ok) throw new Error('Drive API 응답을 읽지 못했습니다.');
  }
  if (!res.ok) {
    const msg = json?.error?.message || res.statusText;
    const err = new Error(isInsufficientScope(res.status, json)
      ? await insufficientScopeMessage()
      : `Drive API ${res.status}: ${msg}`);
    err.status = res.status;
    throw err;
  }
  return json;
}

export const get = (base, query, opts) => request('GET', base, { ...opts, query });

export const enc = encodeURIComponent;
