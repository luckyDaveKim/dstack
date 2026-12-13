# dstack CLI

dstack의 CLI는 모두 npm `@dstack-cli` 스코프로 배포합니다. 설치, 업데이트, 설정 위치를 같은 방식으로 맞춰서 하나를 써 봤다면 나머지도 똑같이 쓸 수 있게 합니다.

## 목록

| CLI | 패키지 | 설명 |
| --- | --- | --- |
| [gcal](gcal/) | `@dstack-cli/gcal` | Google Calendar를 터미널에서 읽고 쓰기 |
| [gtask](gtask/) | `@dstack-cli/gtask` | Google Tasks를 터미널에서 읽고 쓰기 |
| [gmail](gmail/) | `@dstack-cli/gmail` | Gmail 메일을 터미널에서 읽고 보내기, 라벨과 읽음 표시 바꾸기 |
| [gsheet](gsheet/) | `@dstack-cli/gsheet` | Google Sheets 스프레드시트를 터미널에서 읽고, 행 더하기와 값 쓰기 |
| [gdoc](gdoc/) | `@dstack-cli/gdoc` | Google Docs 문서를 Markdown이나 글자로 읽고, 새 문서 만들기와 끝에 붙이기 |
| [gdrive](gdrive/) | `@dstack-cli/gdrive` | Google Drive 파일을 찾고, 내려받고, 올리기와 폴더 만들기 |
| [naver-mail](naver-mail/) | `@dstack-cli/naver-mail` | 네이버 메일을 터미널에서 읽기 (IMAP, 읽기 전용) |
| [icloud](icloud/) | `@dstack-cli/icloud` | iCloud Drive를 터미널에서 읽고 폴더를 로컬로 미러링(Obsidian 볼트 등), 미리 알림 읽기 (읽기 전용) |

Google CLI(gcal, gtask, gmail, gsheet, gdoc, gdrive)가 요청하는 권한과 데이터 처리는 [개인정보처리방침](../PRIVACY.md)에 있습니다.

## 계정 이름과 기본 계정

모든 CLI가 계정을 여럿 둘 수 있고 같은 규칙을 씁니다 (Google CLI는 gtask 0.4.0, gcal 0.6.0, gmail 0.6.0, gsheet, gdoc, gdrive 0.2.0부터, naver-mail은 0.4.0부터, icloud는 0.1.0부터). `--replace`와 `--no-browser`, `--port`는 Google CLI만 받습니다 (gtask 0.5.0, gcal 0.7.0, gmail 0.7.0, gsheet, gdoc, gdrive 0.3.0부터).

| 할 일 | 명령 |
| --- | --- |
| 계정 더하기 | `<이름> auth`. 계정 이름은 로그인한 계정 id다. Google은 email의 `@` 앞부분(`1k2m3g4@gmail.com`이면 `1k2m3g4`), naver-mail은 네이버 아이디, icloud는 Apple ID의 `@` 앞부분 |
| 이름을 직접 주기 | `<이름> auth --name <계정 이름>`. 그 이름을 다른 계정이 이미 쓰면 `auth`는 저장하지 않고 이것을 쓰라고 알린다 |
| 덮어쓰기 | `<이름> auth --replace`. 그 이름을 다른 email의 계정이 쓰면 `auth`는 저장하지 않고 종료 코드 3으로 끝난다. 이것을 주면 그 토큰을 덮어쓴다 |
| 브라우저 없는 기계에서 로그인 | `<이름> auth --no-browser --port <n> [--account <계정 이름>] [--replace]`. 브라우저를 열지 않고 stdout에 `AUTH_URL <주소>`를 찍은 뒤 `127.0.0.1:<n>`에서 리디렉트를 기다린다. 저장하면 `SAVED <계정 이름> <email>`을 찍는다. `--account`는 저장할 이름이다. 다른 기계의 브라우저는 `ssh -L <n>:127.0.0.1:<n>`으로 잇는다 (각 README의 "브라우저 없는 기계에서 로그인") |
| 계정 목록 | `<이름> accounts`. `*`가 기본 계정이다. `--json`은 계정마다 `name`, `default`(기본이면 `true`)와 email(naver-mail은 `user`, icloud는 `appleId`)을 준다 |
| 기본 계정 바꾸기 | `<이름> accounts --set-default <계정 이름>`. 처음 로그인한 계정이 기본 계정이 된다 |
| 계정 골라 쓰기 | `-a <계정 이름>` 또는 `<이름 대문자>_ACCOUNT`. 주지 않거나 `default`를 주면 기본 계정이다 |

- `default`는 계정 이름이 아니라 기본 계정을 가리키는 말입니다. 예전 스크립트의 `-a default`, `GTASK_ACCOUNT=default`는 그대로 돕니다.
- 기본 계정은 `~/.config/<이름>/config.json`의 `default` 칸에 둡니다.
- 예전 기본 계정 파일(`token.json`, naver-mail은 `account.json`)은 처음 쓸 때 계정 id 이름의 파일로 옮기고 그 계정을 기본 계정으로 둡니다. 다시 로그인하지 않아도 됩니다. id를 알아내지 못하면 그대로 두고 계정 이름 `default`로 씁니다.
- 예전에 `auth --account work`처럼 지은 이름은 그대로 씁니다.

## 메일 CLI (gmail, naver-mail)

두 CLI의 `list`는 같은 옵션을 더 받습니다 (0.2.0부터).

| 옵션 | 뜻 |
| --- | --- |
| `--since <시각>` | 이 시각 이후에 받은 메일만. `2026-12-01`, `2026-12-01T09:00`(시간대가 없으면 로컬), `2026-12-01T00:00:00Z`, Unix 밀리초, `30m`, `12h`, `7d` |
| `--body` | 본문까지 함께 |
| `-l, --label <라벨>` | gmail만. 이 라벨의 메일만. 안 주거나 `all`이면 라벨로 거르지 않습니다 (스팸, 휴지통을 뺀 전부) |
| `-m, --mailbox <메일함>` | naver-mail만. 이 메일함의 메일만. 안 주면 `INBOX`. `all`이면 gmail의 `-l all`처럼 스팸, 휴지통을 뺀 모든 메일함이고, 메일마다 `box`에 메일이 있는 메일함을 줍니다 |

gmail `-l`을 주지 않을 때 `INBOX`로 거르지 않는 것은 0.1.0의 `gmail list`(스팸, 휴지통을 뺀 전부)가 바뀌지 않게 하려는 것입니다. 받은편지함만 원하면 `-l INBOX`를 줍니다.

`-l`에 줄 수 있는 라벨은 `gmail labels`로 봅니다. `gmail labels --json`은 라벨마다 `id`, `name`, `type`(`system` 또는 `user`)을 줍니다.

naver-mail은 `naver-mail attachment <uid|id>`로 첨부 목록(이름, 크기, MIME 타입)을 보고, `--name <파일명> [-o <폴더>]`로 그 첨부 하나를 저장해 절대 경로를 찍습니다. 파일 이름의 경로 조각은 버리고, 같은 이름의 파일은 덮어쓰지 않습니다. 자세한 뜻은 [naver-mail README](naver-mail/README.md#첨부-내려받기-attachment)를 보세요.

### 다른 프로그램이 메일을 모을 때

```sh
gmail list --since <시각> --body --json -n 500
naver-mail list --since <시각> --body --json -n 500
```

메일마다 바뀌지 않는 `id`, 받은 시각 `date`, 보낸 사람 `from`, 받는 사람 `to`, 제목 `subject`, 본문 `text`(text/plain을 먼저, 없으면 HTML을 글자로)를 JSON 배열 한 줄로 줍니다. `show <id> --json`도 같은 칸을 줍니다. naver-mail은 메일함 이름 `box`도 주고, `id`는 `<UIDVALIDITY>-<UID>`입니다. 0.1.0에 있던 칸은 그대로 남아 있습니다. 칸마다 자세한 뜻은 [gmail](gmail/README.md), [naver-mail](naver-mail/README.md) README를 보세요.

### 제어 문자

제목, 보낸 사람, 본문, 첨부 이름은 보낸 사람이 정하므로 ESC 같은 터미널 제어 문자가 들어 있을 수 있습니다. 그대로 찍으면 화면을 지우거나 글자를 숨기고, 터미널에 따라 클립보드도 씁니다. 그래서 두 CLI는 이렇게 찍습니다.

- 글자 출력과 오류: 탭과 줄바꿈을 뺀 제어 문자(C0, DEL, C1)를 `\x1b`처럼 보이는 표기로 바꿉니다. CRLF는 줄바꿈 하나로 찍습니다.
- `--json`, `--raw`: 값은 바꾸지 않습니다. JSON이 원래 `\u001b`로 쓰는 C0에 더해 DEL, C1도 `\u007f`, `\u009b`처럼 씁니다. 읽는 프로그램이 받는 값은 원래 메일 그대로이고, 출력을 터미널에 띄워도 제어 문자가 닿지 않습니다.

## Google CLI 권한 (gcal, gtask, gmail, gsheet, gdoc, gdrive)

Google 권한 화면에서는 권한마다 체크박스가 나옵니다. 아래 권한의 체크박스를 끄고 로그인하면 명령이 돌지 않습니다. 화면 문구는 짐작이라 scope 이름을 함께 적습니다.

| CLI | 꼭 필요한 권한 | 권한 화면 문구 | 켜야 할 API |
| --- | --- | --- | --- |
| gcal (0.5.0부터) | `calendar` | Google Calendar를 사용하여 액세스할 수 있는 모든 캘린더 보기, 수정, 공유, 영구 삭제 | Google Calendar API |
| gtask (0.3.0부터) | `tasks` | 모든 할 일 만들기, 수정, 정리, 삭제 | Google Tasks API |
| gmail (0.4.0부터) | `gmail.modify` | Gmail 이메일 읽기, 작성, 보내기 | Gmail API |
| gsheet (0.1.0부터) | `spreadsheets`, `drive.metadata.readonly` | Google Sheets 스프레드시트 모두 보기, 수정, 생성, 삭제 / Google Drive 파일의 정보 보기 | Google Sheets API, Google Drive API |
| gdoc (0.1.0부터) | `documents`, `drive.metadata.readonly` | Google Docs 문서 모두 보기, 수정, 생성, 삭제 / Google Drive 파일의 정보 보기 | Google Docs API, Google Drive API |
| gdrive (0.1.0부터) | `drive` | Google Drive 파일 모두 보기, 수정, 생성, 삭제 | Google Drive API |

- API는 OAuth 클라이언트를 만든 Google Cloud 프로젝트의 **API 및 서비스 > 라이브러리**에서 켭니다. 같은 클라이언트를 여러 CLI가 같이 쓸 수 있습니다.
- gsheet, gdoc, gdrive는 목록을 Drive API로 찾아서 `drive.metadata.readonly`(gdrive는 `drive`)도 받습니다. 받는 권한은 각 CLI의 `src/scopes.js` 한 곳에서 정합니다.
- 모든 Google CLI는 로그인한 계정의 이메일을 알려고 `openid email`도 받습니다. 이것은 꺼도 명령이 돕니다.
- gsheet, gdoc, gdrive의 권한은 읽기와 쓰기를 함께 주는 넓은 권한입니다. 토큰 파일이 새면 그 토큰으로 파일을 지우거나 고칠 수 있습니다. 쓰기 명령은 `--dry-run`으로 무엇이 바뀔지 먼저 볼 수 있습니다. 자세한 것은 각 README의 "위험: 넓은 권한"을 보세요.

- `<이름> auth`는 이 권한을 받지 못하면 토큰을 저장하지 않고, 켤 체크박스를 알린 뒤 1로 끝납니다. 그 계정에 전에 저장한 토큰은 그대로 둡니다.
- 받은 권한은 토큰 파일에 `scopes`로 적습니다. `<이름> accounts --json`은 계정마다 `scopes`(받은 권한)와 `missing`(빠진 꼭 필요한 권한, 다 받았으면 `[]`)을 주고, 글자 출력은 권한이 빠진 계정 줄 끝에 `권한 부족: …`을 붙입니다. 위 버전 전에 로그인한 토큰은 받은 권한을 몰라 두 칸이 없고, 토큰을 갱신할 때 Google이 알려 주면 채웁니다.
- gmail 0.4.0 전에 로그인한 계정은 `gmail.readonly`만 받아 읽기(`list`, `show`, `labels`)만 됩니다. `accounts`에 `권한 부족`이 붙고, 쓰기 명령은 `gmail auth --logout --account <계정>` 뒤 다시 로그인하라고 알립니다.
- API가 권한 부족(403 insufficient authentication scopes)을 주면 원문 대신 `<이름> auth --logout --account <계정>` 뒤 다시 로그인해 체크박스를 켜라고 알립니다.

## 설치

Node 20 이상이 필요합니다.

```sh
npm install -g @dstack-cli/<이름>

# 예
npm install -g @dstack-cli/gcal
```

설치하면 `<이름>` 명령이 생깁니다 (`@dstack-cli/gcal`이면 `gcal`).

소스에서 바로 쓰려면 `cli/<이름>`에서 `npm link`를 실행합니다.

## 버전 확인

```sh
<이름> --version
```

## 업데이트

### 직접 업데이트

```sh
npm install -g @dstack-cli/<이름>@latest
```

### 업데이트 알림과 자동 업데이트

각 CLI는 하루에 한 번 npm에서 새 버전을 확인합니다. 확인은 백그라운드에서 하므로 명령이 느려지지 않습니다. 동작은 `<이름 대문자>_AUTO_UPDATE` 환경변수로 정합니다.

| `<이름 대문자>_AUTO_UPDATE` | 동작 |
| --- | --- |
| 설정 안 함, `0` | 새 버전이 있다고 알리기만 합니다 (기본) |
| `1` | 새 버전을 백그라운드에서 설치하고, 다음 실행 때 알려 줍니다 |

```sh
# 예: gcal 자동 업데이트 켜기 (~/.zshrc 등에 넣어 둡니다)
export GCAL_AUTO_UPDATE=1
```

- 메이저 버전이 바뀌는 업데이트(예: 1.x에서 2.x)는 사용법이 달라질 수 있어서 `1`이어도 알리기만 합니다. 이때는 변경 내용을 확인한 뒤 직접 업데이트하세요.
- `npm link`로 소스에서 실행할 때는 확인하지 않습니다. 작업 중인 코드를 덮어쓰지 않기 위해서입니다.
- 알림은 터미널에서 실행할 때만 stderr로 찍히므로 스크립트나 파이프 출력에는 섞이지 않습니다.

## 삭제

```sh
npm uninstall -g @dstack-cli/<이름>
```

설정과 토큰은 남아 있으니 완전히 지우려면 설정 폴더도 지웁니다.

## 설정 파일 위치

설정, 토큰, 업데이트 확인 기록은 `~/.config/<이름>/` 아래에 둡니다. `XDG_CONFIG_HOME`이 있으면 `$XDG_CONFIG_HOME/<이름>/`을 씁니다.

| 파일 | 내용 |
| --- | --- |
| `update.json` | 마지막 업데이트 확인 시각과 최신 버전 |
| `config.json` | 기본 계정 이름 (`default` 칸) |

그 밖의 파일은 각 CLI의 README를 보세요.

## 새 CLI를 만들 때

위 사용법이 모든 CLI에서 똑같이 통하도록 아래를 맞춥니다.

- 폴더는 `cli/<이름>`, 패키지 이름은 `@dstack-cli/<이름>`, 실행 명령은 `<이름>`.
- `package.json`에 `"publishConfig": { "access": "public" }`, `"engines": { "node": ">=20" }`를 둔다.
- `<이름> --version`(`-v`)으로 버전을 찍는다.
- 업데이트 확인은 `cli/shared/update.js`를 복사해 쓴다([공용 파일](#공용-파일-clishared)): 하루 한 번, 백그라운드, `<이름 대문자>_AUTO_UPDATE`, 메이저 버전은 알리기만, `npm link` 실행 시 건너뜀.
- 설정은 `~/.config/<이름>/`(`XDG_CONFIG_HOME` 존중)에 두고, 토큰처럼 민감한 파일은 권한 600으로 저장한다.
- 계정은 [계정 이름과 기본 계정](#계정-이름과-기본-계정)대로 둔다: 이름은 로그인한 계정 id, 기본 계정은 `config.json`의 `default`, `-a default`는 기본 계정.
- 출력은 stdout, 알림과 오류는 stderr로 나눈다.
- 각 CLI의 README에 설치, 처음 설정, 사용법, 업데이트, 파일, 개발 순서로 쓴다.
- 이 문서의 [목록](#목록)에 한 줄 추가한다.
- 첫 버전을 올리고 npmjs.com에 Trusted Publisher를 등록한다([배포](#배포)).

## 공용 파일 (cli/shared)

여러 CLI가 같이 쓰는 코드는 `cli/shared/`에 원본을 하나 두고 각 CLI의 `src/`에 복사해 둡니다. CLI는 폴더마다 따로 npm에 올리고 패키지에는 그 폴더의 `bin/`, `src/`만 들어가서, 공용 코드도 각 폴더 안에 있어야 합니다.

| 원본 | 복사본 | 쓰는 CLI |
| --- | --- | --- |
| `google-auth.js` | `src/auth.js` | gcal, gtask, gmail, gsheet, gdoc, gdrive |
| `update.js` | `src/update.js` | 모두 |
| `since.js` | `src/since.js` | gmail, naver-mail, gdrive |
| `terminal.js` | `src/terminal.js` | gmail, naver-mail, icloud |
| `drive.js` | `src/drive.js` | gsheet, gdoc, gdrive |

- 고칠 때는 원본을 고치고 `node cli/shared/sync.mjs`로 복사한 뒤 복사본까지 함께 커밋합니다. 복사본을 바로 고치면 안 됩니다.
- 복사본이 원본과 다르면 `node --test cli/shared/sync.test.mjs`가 실패합니다. [publish](../.github/workflows/publish.yml)가 배포 전에 이 테스트를 돌려서, 다르면 아무 패키지도 올리지 않습니다.
- CLI 이름은 복사본이 `package.json`의 패키지 이름(`@dstack-cli/<이름>`)에서 읽습니다. Google CLI마다 다른 것은 그 CLI의 `src/scopes.js`(받는 권한)와 `src/account.js`(예전 `token.json`에 email이 없을 때 그 CLI의 API로 email 묻기)에 둡니다.

## 배포

`cli/<이름>/package.json`의 `version`을 올려 커밋하고(`chore: <이름> x.y.z`) main에 올리면 GitHub Actions의 [publish](../.github/workflows/publish.yml)가 배포합니다. `cli/` 아래 폴더마다 그 버전이 npm에 없으면 테스트를 돌리고 올립니다. provenance는 trusted publishing이 자동으로 붙입니다. 한 패키지가 실패해도 나머지는 올리고, 실패한 패키지는 끝에 run 실패로 알립니다. Actions 화면에서 publish를 손으로 다시 돌릴 수도 있습니다.

npm 토큰 대신 trusted publishing(OIDC)을 쓰므로 패키지마다 한 번 npmjs.com에서 등록합니다. 패키지 페이지의 Settings > Trusted Publisher에서 GitHub Actions를 고르고 아래처럼 채웁니다.

| 칸 | 값 |
| --- | --- |
| Organization or user | `luckyDaveKim` |
| Repository | `dstack` |
| Workflow filename | `publish.yml` |
| Environment name | 비워 둡니다 |
| Allowed actions | `npm publish`를 켭니다. 기본은 `npm stage publish`만 허용이라 켜지 않으면 배포가 실패합니다 |

등록은 npm에 이미 있는 패키지에만 할 수 있습니다. 새 CLI는 첫 버전만 그 폴더에서 `npm publish`로 올리고 바로 등록합니다. 등록 전에는 publish가 그 패키지에서 실패합니다.

어떤 폴더를 올릴지는 `.github/scripts/unpublished.mjs`가 고릅니다. 로컬에서 `node .github/scripts/unpublished.mjs`로 목록을, `node --test .github/scripts/unpublished.test.mjs`로 테스트를 돌릴 수 있습니다.

사용법이 바뀌는 변경은 메이저 버전을 올립니다. 자동 업데이트가 메이저 버전은 설치하지 않으므로 사용자가 모르는 사이에 사용법이 바뀌지 않습니다.
