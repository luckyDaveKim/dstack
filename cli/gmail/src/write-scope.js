// 쓰기 명령의 권한 검사. 0.4.0 전에 로그인한 토큰은 gmail.readonly 라 읽기만 된다.
import { accountScopes, authHint, resolveAccount, scopeNames } from './auth.js';
import { MODIFY_SCOPE } from './scopes.js';

// 쓰기 명령에 쓰는 안내.
export async function writeScopeMessage() {
  const name = await resolveAccount();
  return `쓰기 권한이 없습니다. \`gmail auth --logout --account ${name}\` 뒤 \`${authHint(name)}\` 로 다시 로그인하세요. ` +
    `권한 화면에서 ${scopeNames([MODIFY_SCOPE])} 체크박스를 켜세요.`;
}

// 쓰기 명령 전에 부른다. 받은 권한이 적혀 있고 gmail.modify 가 없으면 API를 부르지 않고 알린다.
// 받은 권한을 모르는 토큰은 막지 않는다 (API가 403을 주면 그때 같은 안내를 한다).
export async function requireWriteScope() {
  const scopes = await accountScopes(await resolveAccount());
  if (scopes && !scopes.includes(MODIFY_SCOPE)) throw new Error(await writeScopeMessage());
}
