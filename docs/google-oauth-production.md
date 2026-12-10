# Google CLI OAuth 앱을 테스트에서 벗어나게 하기

gcal, gtask, gmail, gsheet, gdoc, gdrive 가 쓰는 Google Cloud OAuth 앱은 지금 사용자 유형 `외부`(External), 게시 상태 `테스트`(Testing)로 만들도록 안내하고 있습니다([gcal README 처음 설정](../cli/gcal/README.md#처음-설정)). 이 상태에서는 7일마다 로그인이 풀립니다. 이 문서는 혼자 쓰는 개인용 앱에서 이를 없애는 길과, 콘솔에서 할 일을 정리합니다.

조사 기준일은 2026-12-04 입니다. **확인 못함** 이라고 적은 것은 Google 공식 문서에서 그 문장을 찾지 못한 것입니다. 추측으로 채우지 않았습니다.

## 1. 코드가 받는 scope

받는 scope 는 각 CLI 의 `src/scopes.js` 에 있습니다. `openid`, `email` 은 모든 Google CLI 가 함께 받습니다(`cli/shared/google-auth.js`).

| scope | 받는 CLI | 쓰는 곳 | 등급 | 근거 |
| --- | --- | --- | --- | --- |
| `gmail.modify` | gmail | 메일 읽기, 보내기, 임시 보관함, 라벨, 읽음 표시, 보관, 휴지통 | restricted | [Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes) |
| `drive` | gdrive | 파일 찾기, 정보, 내려받기, 올리기, 폴더 만들기 | restricted | [Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) |
| `drive.metadata.readonly` | gsheet, gdoc | 스프레드시트, 문서 목록을 Drive API 로 찾기 | restricted | [Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth) |
| `spreadsheets` | gsheet | 셀 읽기, 행 더하기, 값 쓰기 | sensitive | [Sheets scopes](https://developers.google.com/workspace/sheets/api/scopes) |
| `documents` | gdoc | 본문 읽기, 새 문서, 끝에 붙이기 | sensitive | [Docs scopes](https://developers.google.com/workspace/docs/api/auth) |
| `calendar` | gcal | 일정 읽고 쓰기 | **확인 못함** (scope 페이지에 등급 표기가 없음) | |
| `tasks` | gtask | 할 일 읽고 쓰기 | **확인 못함** (scope 페이지에 등급 표기가 없음) | |
| `openid`, `email` | gcal, gtask, gmail, gsheet, gdoc, gdrive | 계정 이름(email의 `@` 앞부분) 정하기, 계정 목록에 이메일 보여 주기 | non-sensitive 라벨은 **확인 못함**. 7일 만료의 예외가 되는 기본 identity 범위(name, email, profile)에 듭니다 | [OAuth 2.0](https://developers.google.com/identity/protocols/oauth2) |

restricted scope 가 세 개 있으므로, 검증을 받으려면 restricted scope 검증(아래 길 C)이 필요합니다.

## 2. 지금 상태: 외부 + 테스트

- 요청 scope 가 name, email, profile 의 부분집합이 아니면 refresh token 이 7일 뒤 만료됩니다. 위 CLI 는 모두 이 예외 밖입니다. ([OAuth 2.0, Refresh token expiration](https://developers.google.com/identity/protocols/oauth2))
- 테스트 사용자는 100명까지 등록할 수 있습니다. ([Manage app audience](https://support.google.com/cloud/answer/15549945))
- 만료되면 CLI 는 토큰 갱신에 실패하고 `로그인이 만료되었을 수 있습니다. \`<이름> auth\` 를 다시 실행하세요.` 라고 알립니다.

## 3. 고를 수 있는 길

| | A. Personal mode | B. 프로덕션, 검증 없음 | C. 검증 신청 | D. 내부(Internal) | E. 테스트 그대로 |
| --- | --- | --- | --- | --- | --- |
| 7일 풀림 | 없어짐 (공식 문구) | Testing 에만 걸리는 규칙이라는 것만 확인. "프로덕션이면 없다" 는 문장은 **확인 못함** | B 와 같음 | **확인 못함** | 그대로 |
| 경고 화면 | 안 뜸 | 로그인마다 "확인되지 않은 앱" 화면, 클릭해 넘김 | 안 뜸 | | 테스트 사용자는 넘김 |
| 비용 | 없음 | 없음 | CASA 보안 평가 비용. Gmail, Drive 기준 금액은 **확인 못함** | | 없음 |
| 시간 | 콘솔 작업 몇십 분 | 콘솔 작업 몇 분 | sensitive 최대 10일, restricted 는 더해서 몇 주, 12개월마다 갱신 | | 7일마다 다시 로그인 |
| 쓸 수 있나 | @gmail.com 계정 가능 여부, restricted scope 허용 여부 **확인 못함** | 됨 | 됨 | 개인 @gmail.com 은 Organization 이 없어 안 되는 것으로 보임 (명시 문장 **확인 못함**) | 됨 |

### A. Personal mode (새 사용자 유형)

[Personal mode 안내](https://support.google.com/cloud/answer/15544987)의 문구입니다.

- "restricted exclusively to the creator's Google Account": 프로젝트를 만든 Google 계정 하나만 로그인할 수 있습니다.
- "do not require OAuth app verification", "do not display the unverified app screen"
- "not subject to the OAuth user cap or 7-day test user token expiration"
- 설정 주소: <https://console.cloud.google.com/auth/overview/personal>

조건과 주의:

- "one-time selection" 입니다. 지금의 외부 프로젝트를 Personal 로 바꿀 수 없습니다. **새 프로젝트와 새 OAuth 클라이언트**가 필요합니다.
- 새 클라이언트의 client secret 은 한 번만 보입니다. 만들자마자 JSON 을 내려받습니다.
- 만든 계정이 아닌 계정으로 로그인하면 `client_user_mismatch` 오류가 납니다.
- CLI 는 `--account` 로 계정을 여럿 둘 수 있지만, `credentials.json` 은 한 CLI 의 모든 계정이 함께 씁니다. Personal 클라이언트로 바꾸면 만든 계정 말고는 그 CLI 에서 로그인할 수 없습니다. 두 번째 Google 계정도 쓴다면 그 계정은 B 를 쓰거나, 그 계정으로 Personal 프로젝트를 따로 만들고 다른 `XDG_CONFIG_HOME` 으로 나눠야 합니다.
- @gmail.com 계정이 이 유형을 고를 수 있는지, `gmail.modify`, `drive` 같은 restricted scope 를 허용하는지는 **확인 못함**. 콘솔에서 가장 먼저 확인합니다(4장 1단계).

### B. 프로덕션으로 바꾸고 검증 없이 쓰기

- 미검증 sensitive, restricted scope 가 있으면 "확인되지 않은 앱" 경고 화면이 뜹니다. ([Unverified apps](https://support.google.com/cloud/answer/7454865))
- 혼자 쓰거나 직접 아는 몇 사람만 쓰면 이 화면을 넘어가 쓸 수 있습니다: "if you are the only user of your app or if your app is used by only a few users, all of whom are known personally to you". ([Sensitive scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification)) 100명 미만 앱은 경고를 클릭해 넘길 수 있습니다. ([When is verification not needed](https://support.google.com/cloud/answer/13464323))
- 새 사용자 한도: "100 new users in total", "cannot be reset or changed". 혼자 쓰면 닿지 않습니다. ([Manage app audience](https://support.google.com/cloud/answer/15549945), [Unverified apps](https://support.google.com/cloud/answer/7454865))
- 프로젝트와 클라이언트를 그대로 쓰므로 `credentials.json` 을 바꾸지 않아도 됩니다.
- 프로덕션으로 바꿀 때 콘솔이 개인정보처리방침이나 홈페이지를 요구하는지는 **확인 못함**. 요구하면 [부록](#부록-콘솔이-요구할-때만-쓰는-초안)의 초안을 씁니다.

### C. 검증 신청

- sensitive scope 검증: 앱과 같은 도메인의 개인정보처리방침, 공개 홈페이지, Search Console 도메인 소유 확인, YouTube 일부 공개(Unlisted) 데모 영상, scope 마다 쓰는 이유. 최대 10일. ([Sensitive scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/sensitive-scope-verification))
- restricted scope 검증: 위에 더해 CASA 보안 평가가 필요하고, 최소 12개월마다 다시 받습니다. 몇 주 걸립니다. ([Restricted scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification))
- 이 앱은 restricted scope 가 셋이라 CASA 를 피할 수 없습니다. 도메인도 새로 있어야 합니다.

### D. 내부(Internal)

Google Cloud Organization 에 속한 프로젝트만 고를 수 있습니다. ([Manage app audience](https://support.google.com/cloud/answer/15549945)) 개인 @gmail.com 계정에는 Organization 이 없습니다.

### E. 테스트 그대로

바꿀 것이 없고, 7일마다 CLI 마다 `<이름> auth` 를 다시 합니다.

### 추천

**A(Personal mode)를 먼저 확인하고, 안 되면 B.**

- A 는 공식 문서가 7일 만료, 경고 화면, 검증이 모두 없다고 적은 유일한 길입니다. 비용이 없고, 쓰는 사람이 본인 하나라는 제한이 이 앱의 쓰임과 같습니다.
- B 는 지금 프로젝트를 그대로 두고 버튼 하나로 끝납니다. 7일 만료가 Testing 에만 걸린다는 규칙에 기대며, 로그인마다 경고 화면을 넘겨야 합니다.
- C 는 개인용에 맞지 않습니다. CASA 비용과 매년 갱신, 도메인과 영상 준비가 듭니다.

## 4. 콘솔 체크리스트

### A. Personal mode

1. [ ] <https://console.cloud.google.com/auth/overview/personal> 을 CLI 에 로그인할 Google 계정으로 연다. Personal 을 고를 수 있는지, 고를 때 restricted scope(`gmail.modify`, `drive`, `drive.metadata.readonly`)에 대한 제한 안내가 있는지 본다. 고를 수 없거나 restricted scope 를 막으면 B 로 간다.
2. [ ] 새 프로젝트를 만든다. 사용자 유형은 Personal 로 고른다 (다시 바꿀 수 없음).
3. [ ] **API 및 서비스 > 라이브러리**에서 아래 API 를 켠다: Google Calendar API, Google Tasks API, Gmail API, Google Sheets API, Google Docs API, Google Drive API.
4. [ ] **Google 인증 플랫폼 > 클라이언트**에서 OAuth 클라이언트를 애플리케이션 유형 `데스크톱 앱`으로 만들고, 바로 JSON 을 내려받는다 (secret 은 한 번만 보임).
5. [ ] CLI 마다 새 클라이언트로 다시 로그인한다. 아래 "다시 로그인" 참고.
6. [ ] 7일 넘게 지난 뒤 아무 명령(`gcal list`)이 로그인 없이 도는지 본다.
7. [ ] 모든 CLI 가 잘 되면 옛 프로젝트의 OAuth 클라이언트를 지울지 정한다. 다른 계정이 옛 클라이언트를 쓰고 있으면 남긴다.

### B. 프로덕션, 검증 없음

1. [ ] [Google Cloud Console](https://console.cloud.google.com/)에서 CLI 클라이언트를 만든 프로젝트를 고른다. CLI 마다 다른 프로젝트의 클라이언트를 썼다면 프로젝트마다 아래를 한다.
2. [ ] **Google 인증 플랫폼 > 대상**에서 게시 상태가 `테스트`인지 본다.
3. [ ] **앱 게시**(Publish app)를 누르고 확인한다. 개인정보처리방침이나 홈페이지를 물으면 [부록](#부록-콘솔이-요구할-때만-쓰는-초안)을 쓴다.
4. [ ] 게시 상태가 `프로덕션 단계`(In production)로 바뀐 것을 본다. 검증 신청 버튼은 누르지 않는다.
5. [ ] CLI 마다 다시 로그인한다. 아래 "다시 로그인" 참고. 권한 화면 앞에 "Google에서 확인하지 않은 앱" 화면이 뜨면 **고급 > (안전하지 않음)으로 이동**을 눌러 넘긴다.
6. [ ] 7일 넘게 지난 뒤 아무 명령(`gcal list`)이 로그인 없이 도는지 본다.

### 다시 로그인

테스트 때 받은 refresh token 이 상태를 바꾼 뒤 7일 제한에서 풀리는지는 **확인 못함**. 그래서 바꾼 뒤 계정마다 다시 로그인합니다.

```sh
# A: 새 클라이언트 JSON 으로 (CLI 마다)
gcal   auth --credentials ~/Downloads/client_secret_XXXX.json
gtask  auth --credentials ~/Downloads/client_secret_XXXX.json
gmail  auth --credentials ~/Downloads/client_secret_XXXX.json
gsheet auth --credentials ~/Downloads/client_secret_XXXX.json
gdoc   auth --credentials ~/Downloads/client_secret_XXXX.json
gdrive auth --credentials ~/Downloads/client_secret_XXXX.json

# B: 클라이언트는 그대로 (CLI 마다, 계정마다)
gcal auth --logout --account <계정>
gcal auth --account <계정>
```

- 권한 화면에서 체크박스를 모두 켭니다 ([cli README 권한 표](../cli/README.md#google-cli-권한-gcal-gtask-gmail-gsheet-gdoc-gdrive)).
- 로그인 뒤 `<이름> accounts` 로 `권한 부족` 표시가 없는지 봅니다.
- 한 클라이언트, 한 계정에 refresh token 은 100개까지이고, 넘으면 오래된 것부터 무효가 됩니다. ([OAuth 2.0](https://developers.google.com/identity/protocols/oauth2)) 여섯 CLI 가 같은 클라이언트를 쓰고 `auth` 를 할 때마다 새 토큰이 생기므로, 로그인을 아주 여러 번 되풀이하면 다른 CLI 의 토큰이 풀릴 수 있습니다.

## 5. 준비물

- A: 검증이 없어 개인정보처리방침, 홈페이지, scope 사유, 데모 영상이 필요 없습니다.
- B: 검증 신청을 하지 않으므로 scope 사유와 데모 영상은 필요 없습니다. 개인정보처리방침과 홈페이지는 콘솔이 요구할 때만 부록을 씁니다.
- C 를 고르게 되면 scope 사유는 1장 표의 "쓰는 곳" 칸에서 시작합니다. 데모 영상 대본은 C 를 고를 때 만듭니다.

## 6. 코드에서 바꾸면 좋은 것 (제안, 고치지 않음)

1. **처음 설정 안내 고치기.** 아래 곳이 "사용자 유형 `외부`, 테스트 사용자 등록" 과 7일 만료를 안내합니다. 길을 정하고 나면 Personal mode 나 프로덕션 안내로 바꾸고 이 문서를 걸면 좋습니다. `git grep -e "테스트 사용자" -e '"테스트" 상태'` 기준 18개 파일입니다.
   - README: `cli/{gcal,gtask,gmail,gsheet,gdoc,gdrive}/README.md`
   - 도움말: `cli/*/bin/*.js` 의 `Google 인증 플랫폼 > 대상 > 테스트 사용자` 줄
   - 로그인 실패 안내: `cli/shared/google-auth.js` 의 `access_denied` 안내
2. **`client_user_mismatch` 안내.** A 를 고르면 만든 계정이 아닌 계정으로 로그인할 때 이 오류가 납니다. `auth.js` 가 `access_denied` 처럼 이 오류를 알아보고 "Personal mode 클라이언트는 만든 계정만 쓸 수 있다" 고 알리면 좋습니다.
3. **토큰 만료 안내.** refresh 실패 때 `로그인이 만료되었을 수 있습니다` 뒤에, `invalid_grant` 이면 "동의 화면이 테스트 상태면 7일마다 풀린다. docs/google-oauth-production.md" 를 붙이면 원인을 바로 압니다.
4. **gsheet, gdoc 의 `drive.metadata.readonly`.** 목록 찾기에만 쓰는데 restricted 입니다. C 를 고를 때만 의미가 있습니다: 목록 명령을 빼거나 따로 켜게 하면 두 CLI 는 sensitive scope 만 남습니다. A, B 에서는 바꿀 필요가 없습니다.
5. **`gmail.modify`, `drive`.** 지금 명령(보내기, 라벨, 휴지통, 올리기)에 필요한 넓이입니다. 더 좁은 scope 로 같은 명령을 할 수 있는지, 좁힌 scope 가 restricted 를 벗어나는지는 확인하지 않았습니다. C 를 고를 때 함께 봅니다.

## 부록: 콘솔이 요구할 때만 쓰는 초안

B 에서 콘솔이 칸을 비워 둘 수 없게 할 때만 씁니다.

### 홈페이지

저장소 주소를 씁니다: `https://github.com/luckyDaveKim/dstack`

### 개인정보처리방침

저장소에 아래 내용을 `PRIVACY.md` 로 두고 그 주소를 넣습니다.

```markdown
# 개인정보처리방침 (dstack Google CLI)

dstack Google CLI(gcal, gtask, gmail, gsheet, gdoc, gdrive)는 개발자 본인이 자기 컴퓨터에서 쓰는 명령줄 도구입니다.

- 받는 정보: 사용자가 로그인한 Google 계정의 이메일 주소와, 사용자가 명령으로 요청한 Gmail, Calendar, Tasks, Sheets, Docs, Drive 데이터.
- 쓰는 곳: 사용자가 실행한 명령의 결과를 그 컴퓨터의 터미널에 보여 주거나, 사용자가 요청한 변경을 Google API 로 보내는 데만 씁니다.
- 저장: OAuth 토큰과 이메일 주소는 사용자 컴퓨터의 `~/.config/<CLI 이름>/` 에 권한 600 으로 저장합니다. 그 밖의 데이터는 저장하지 않습니다.
- 공유: 어떤 데이터도 개발자나 제3자의 서버로 보내지 않습니다. 데이터는 사용자 컴퓨터와 Google API 사이에서만 오갑니다.
- 지우기: `<CLI 이름> auth --logout` 으로 토큰을 지우고, https://myaccount.google.com/permissions 에서 앱 접근 권한을 거둘 수 있습니다.
- 문의: 저장소 이슈 https://github.com/luckyDaveKim/dstack/issues
```
