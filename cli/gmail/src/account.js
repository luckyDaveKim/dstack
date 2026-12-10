// gmail 의 예전 token.json 에 email 이 적혀 있지 않을 때 계정 이름을 정하려고 email 을 묻는다 (auth.js 가 부른다).
// 예전 토큰은 openid email 권한이 없을 수 있어 Gmail API 로 묻는다. 모르면 undefined.
export async function fetchEmail(accessToken) {
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile', { headers: { authorization: `Bearer ${accessToken}` } });
  return res.ok ? (await res.json()).emailAddress : undefined;
}
