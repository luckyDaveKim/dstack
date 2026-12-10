# gdoc

Google Docs 문서를 터미널에서 읽고 쓰는 CLI. 문서를 Markdown이나 글자로 읽고, 새 문서를 만들고, 문서 끝에 붙일 수 있습니다. 문서를 지우거나 공유를 바꾸는 명령은 없습니다. Node 20 이상만 있으면 되고 외부 패키지는 쓰지 않습니다.

## 설치

```sh
npm install -g @dstack-cli/gdoc
```

소스에서 바로 쓰려면 `cli/gdoc`에서 `npm link`를 실행합니다.

## 처음 설정

Google API를 부르려면 내 OAuth 클라이언트가 하나 필요합니다. 한 번만 하면 됩니다.

gdoc은 API 두 개를 씁니다. 둘 다 켜야 합니다.

| API | 쓰는 곳 |
| --- | --- |
| `Google Docs API` | `read`, `create`, `append` |
| `Google Drive API` | `list`, `show` |

### gcal을 이미 쓰고 있다면

gcal과 같은 OAuth 클라이언트를 쓸 수 있습니다.

1. [Google Cloud Console](https://console.cloud.google.com/)에서 gcal 클라이언트를 만든 프로젝트를 고른다.
2. **API 및 서비스 > 라이브러리**에서 `Google Docs API`와 `Google Drive API`를 사용 설정한다.
3. 로그인한다.

```sh
gdoc auth --credentials ~/.config/gcal/credentials.json
```

### 처음부터

1. [Google Cloud Console](https://console.cloud.google.com/)에서 프로젝트를 하나 만들거나 고른다.
2. **API 및 서비스 > 라이브러리**에서 `Google Docs API`와 `Google Drive API`를 사용 설정한다.
3. **OAuth 동의 화면**을 만든다. 사용자 유형은 `외부`, 테스트 사용자에 내 Google 계정을 넣는다.
4. **사용자 인증 정보 > 사용자 인증 정보 만들기 > OAuth 클라이언트 ID**에서 애플리케이션 유형을 `데스크톱 앱`으로 만들고 JSON을 내려받는다.
5. 로그인한다.

```sh
gdoc auth --credentials ~/Downloads/client_secret_XXXX.json
```

브라우저가 열리고, 로그인을 마치면 토큰이 `~/.config/gdoc/token.<이름>.json`에 저장됩니다 (권한 600). 이름은 로그인한 계정 email의 `@` 앞부분이고, 처음 로그인한 계정이 기본 계정입니다 ([여러 계정](#여러-계정)). 이후로는 자동으로 갱신됩니다.

API를 켜지 않았으면 명령이 `Docs API 403: Google Docs API has not been used in project …`처럼 알립니다. 2번을 하고 몇 분 뒤 다시 실행하세요.

### 권한

아래 권한을 받습니다. 받는 권한은 `src/scopes.js` 한 곳에서 정합니다.

| scope | 권한 화면 문구 | 쓰는 곳 |
| --- | --- | --- |
| `documents` | Google Docs 문서 모두 보기, 수정, 생성, 삭제 | `read`, `create`, `append` |
| `drive.metadata.readonly` | Google Drive 파일의 정보 보기 | `list`, `show` |
| `openid email` | (기본 정보) | 계정 목록에 이메일 보이기 |

권한 화면에서는 권한마다 체크박스가 나옵니다. 화면 문구는 짐작이라 scope 이름을 함께 적습니다. 위 두 체크박스를 꼭 켜세요. 하나라도 끄고 로그인하면 `gdoc auth`는 토큰을 저장하지 않고 아래처럼 알린 뒤 1로 끝납니다. 그 계정에 전에 저장한 토큰이 있으면 그대로 둡니다.

```
gdoc: 'Google Docs 문서 모두 보기, 수정, 생성, 삭제'(documents) 권한을 받지 않아 로그인 토큰을 저장하지 않았습니다.
권한 화면에서 'Google Docs 문서 모두 보기, 수정, 생성, 삭제'(documents) 체크박스를 켜고 `gdoc auth --account work` 로 다시 로그인하세요.
```

API가 권한 부족(403 insufficient authentication scopes)을 주면 원문 대신 아래처럼 알립니다.

```
gdoc: 이 계정은 'Google Docs 문서 모두 보기, 수정, 생성, 삭제'(documents) 권한을 받지 않았습니다. `gdoc auth --logout --account work` 뒤 `gdoc auth --account work` 로 다시 로그인해 권한 화면에서 체크박스를 켜세요.
```

받은 권한은 토큰 파일에 함께 적어 두고 `gdoc accounts`로 볼 수 있습니다 ([여러 계정](#여러-계정)).

동의 화면이 "테스트" 상태면 refresh token이 7일 뒤 만료됩니다. 그때는 `gdoc auth`를 다시 실행하세요.

### 위험: 넓은 권한

`documents` 권한은 내가 볼 수 있는 모든 Google 문서를 읽고, 고치고, 지울 수 있는 권한입니다. gdoc에는 지우는 명령이 없지만, 토큰 파일(`~/.config/gdoc/token*.json`)이 새면 그 토큰으로 무엇이든 할 수 있습니다.

- 토큰 파일을 다른 곳에 올리거나 남에게 보내지 마세요. 권한 600으로 저장합니다.
- 다 쓴 계정은 `gdoc auth --logout --account <계정>`으로 토큰을 지우고, [Google 계정의 서드 파티 연결](https://myaccount.google.com/connections)에서 앱 권한도 끊으세요.
- 쓰기 명령은 먼저 `--dry-run`으로 무엇이 바뀔지 보고 실행하세요. 붙인 내용을 되돌리려면 Docs의 **버전 기록**을 씁니다.

## 사용법

```sh
gdoc list                              # 문서 20개, 바뀐 때 최신순
gdoc list 회의록 -n 50                  # 이름에 "회의록"이 든 것 50개까지

gdoc show <id>                         # 제목, 바뀐 때, 고친 사람, 주인
gdoc read <id>                         # 본문을 Markdown으로
gdoc read <id> --text                  # 글자만
gdoc read <id> --json                  # Docs API 응답 그대로

gdoc create "주간 회의" < note.md       # 새 문서 (본문은 Markdown)
gdoc create "빈 문서"                   # 표준 입력을 안 주면 빈 문서
gdoc append <id> --dry-run < more.md   # 무엇을 붙일지 보기
gdoc append <id> < more.md             # 첫 탭 끝에 붙이기
gdoc append <id> --text < log.txt      # 글자 그대로, 한 줄이 한 문단
```

`<id>`는 문서 id 또는 주소입니다. 주소 `https://docs.google.com/document/d/<id>/edit`를 그대로 붙여 넣어도 됩니다.

`list`는 내가 볼 수 있는 Google 문서를 모두 찾습니다. 공유받은 것과 공유 드라이브에 있는 것도 들어가고, 휴지통에 있는 것은 뺍니다. 검색어는 이름에 그 글자가 든 것만 찾습니다.

### 읽기 (read)

기본은 Markdown입니다.

| 문서 | Markdown |
| --- | --- |
| 제목, 제목 1 ~ 6 | `#` ~ `######` (제목은 `#`) |
| 굵게, 기울임, 취소선, 링크 | `**굵게**`, `*기울임*`, `~~취소선~~`, `[글](주소)`. 제목 안의 굵게는 뺍니다 |
| 글머리 목록, 번호 목록 | `- `, `1. `, 단계마다 두 칸 들여쓰기 |
| 표 | Markdown 표. 첫 행을 머리글로. 칸 안 줄바꿈은 `<br>` |
| 사람 칩, 링크 칩 | 이름, `[제목](주소)` |
| 그림 | `[그림]` |
| 빈 문단 | 뺍니다 |

- 탭이 여러 개인 문서는 탭을 모두 읽습니다. 탭마다 탭 이름을 제목(`#`, 하위 탭은 `##`)으로 달고, 탭 안의 제목은 그만큼 한 단계씩 내립니다.
- `--text`는 꾸밈 없이 한 문단을 한 줄로 찍습니다. 빈 문단도 빈 줄로 둡니다. 목록은 `- `, `1. `를 붙이고, 표는 칸을 탭 문자로 나눕니다.
- `--json`은 Docs API `documents.get` 응답(`includeTabsContent=true`)을 그대로 줍니다. 본문은 `tabs[].documentTab.body`에 있습니다.

### 쓰기 (create, append)

본문은 인자가 아니라 표준 입력으로 받습니다. 긴 값을 인자로 주면 프로세스가 죽을 수 있어서입니다.

- 기본은 Markdown으로 읽어 Docs 서식으로 바꿉니다.

  | Markdown | 문서 |
  | --- | --- |
  | `#` ~ `######` | 제목 1 ~ 6 |
  | `- `, `* `, `+ `, `1. `, `1) ` | 글머리 목록, 번호 목록. 들여쓰기로 단계 |
  | `**굵게**`, `__굵게__`, `*기울임*`, `_기울임_`, `~~취소선~~` | 그 꾸밈 |
  | `` `코드` ``, ```` ``` ```` 코드 블록 | Courier New 글꼴 |
  | `[글](주소)`, `![설명](주소)` | 링크 (그림은 넣지 않고 링크로) |
  | `> 인용` | `>`를 뗀 문단 |
  | 표 | 행마다 한 문단, 칸은 ` \| `로 이음 |
  | `---` 가로줄 | 넣지 않음 |

  이어진 줄은 한 문단으로 붙이고, 빈 줄에서 문단을 나눕니다.
- `--text`를 주면 Markdown으로 읽지 않고 한 줄을 한 문단으로 그대로 넣습니다.
- `create`는 표준 입력을 안 주면(터미널에서 그냥 실행하면) 빈 문서를 만듭니다. 새 문서는 내 드라이브 맨 위에 생깁니다.
- `append`는 첫 탭 본문 끝에 붙입니다. 마지막 문단에 글자가 있으면 줄을 바꾼 뒤 붙입니다. 붙인 문단은 앞 문단의 서식을 물려받지 않습니다.
- `--dry-run`은 무엇이 바뀔지 보여 주기만 하고 바꾸지 않습니다.

```
$ gdoc append <id> --dry-run < more.md
"회의록" 첫 탭 끝(위치 812)에 붙입니다. 문단 3개 (제목 1, 목록 2), 24자. --dry-run 이라 바꾸지 않았습니다.
다음 할 일
보고서 쓰기
  자료 모으기

$ gdoc append <id> < more.md
붙임: 회의록 (문단 3개 (제목 1, 목록 2), 24자) #1AbC…

$ gdoc create "주간 회의" < note.md
만듦: 주간 회의 https://docs.google.com/document/d/1XyZ…/edit #1XyZ…
```

### 출력

```
$ gdoc list
12-01 14:00 회의록 #1AbC…
2025-11-03 기획서 #1XyZ…

$ gdoc show 1AbC…
회의록
바뀐 때: 2026-12-01 14:00 (홍길동 <h@example.com>)
만든 때: 2026-11-01 09:00
주인: 나 <me@example.com>
https://docs.google.com/document/d/1AbC…/edit
#1AbC…
```

`list`의 시각은 바뀐 때입니다. 올해면 `월-일 시:분`, 아니면 `연-월-일`.

`--json`을 붙이면 API 응답을 JSON 한 줄로 찍습니다. 칸을 빼지 않습니다.

| 명령 | `--json` 내용 |
| --- | --- |
| `list` | Drive API `files.list`의 `files` 배열. 파일마다 `id`, `name`, `mimeType`, `modifiedTime`, `createdTime`, `webViewLink`, `owners`, `lastModifyingUser` 등 |
| `show` | Drive API `files.get` 응답 (`list`와 같은 칸) |
| `read` | Docs API `documents.get` 응답 |
| `create` | Docs API `documents.create` 응답 (`documentId`, `title` 등) |
| `append` | Docs API `documents.batchUpdate` 응답 |
| `create`, `append`에 `--dry-run` | `dryRun: true`와 보낼 `requests` (`create`는 `title`, `append`는 `documentId`도) |
| `accounts` | 계정마다 `name`, `email`, `scopes`, `missing` |

`--raw`를 붙이면 `--json`과 같은 내용을 들여쓰기 해서 찍습니다.

### 여러 계정

Google 계정을 여러 개 등록해 두고 골라 쓸 수 있습니다.

```sh
gdoc auth                      # 계정 추가 (로그인). 이름은 email의 @ 앞부분
gdoc accounts                  # 로그인한 계정 목록 (* 표시가 기본 계정)
gdoc accounts --set-default work  # 기본 계정 바꾸기
gdoc -a work list              # work 계정의 문서
gdoc -a work auth --logout     # work 계정만 로그아웃
export GDOC_ACCOUNT=work       # 이 셸에서 -a 없이 쓸 계정
```

- 계정 이름은 로그인한 Google 계정 email의 `@` 앞부분입니다. `1k2m3g4@gmail.com`이면 `1k2m3g4`입니다. 소문자로 쓰고, 영문, 숫자, `_ . -`가 아닌 글자는 `-`로 바꿉니다.
- 기본 계정은 `~/.config/gdoc/config.json`의 `default` 칸에 둡니다. 처음 로그인한 계정이 기본 계정이 됩니다.
- `--account`(`-a`)는 명령 앞뒤 어디에 와도 됩니다. 주지 않으면 기본 계정을 씁니다. `-a default`와 `GDOC_ACCOUNT=default`도 기본 계정입니다. `default`는 계정 이름으로 쓸 수 없습니다.
- 같은 email로 다시 로그인하면 그 계정의 토큰을 고칩니다. 0.2.0 전에 `auth --account work`처럼 지은 이름도 그대로 씁니다.
- 그 이름을 다른 계정이 이미 쓰면(예: `me@gmail.com`이 `me`인데 `me@company.com`으로 로그인) 토큰을 저장하지 않고 알립니다. 그때는 `gdoc auth --name me-company`처럼 이름을 직접 줍니다. 그 계정의 토큰을 덮어쓰려면 `--replace`를 줍니다. 저장하지 않을 때의 종료 코드는 3입니다 (0.3.0부터).
- `gdoc auth --account <이름>`은 그 계정에 다시 로그인할 때 씁니다. 브라우저에서 다른 계정을 고르면 토큰을 저장하지 않습니다.
- 기본 계정에서 로그아웃하면 기본 표시도 지웁니다. 그 뒤에는 `-a`를 주거나 `gdoc accounts --set-default <이름>`으로 기본 계정을 고릅니다.

0.2.0 전에 로그인한 기본 계정의 토큰은 `token.json`입니다. 0.2.0부터는 처음 쓸 때 토큰에 적힌 email로 이름을 정해 `token.<이름>.json`으로 옮기고 그 계정을 기본 계정으로 둡니다. 다시 로그인하지 않아도 됩니다. 토큰에 email이 없으면 API로 한 번 묻습니다. email을 알아내지 못하거나 그 이름을 다른 계정이 쓰면 `token.json`을 그대로 두고 계정 이름 `default`로 씁니다.

`gdoc accounts`는 꼭 필요한 권한을 받지 않은 계정의 줄 끝에 `권한 부족: …`을 붙입니다. `gdoc accounts --json`은 계정마다 아래 칸을 줍니다.

| 칸 | 뜻 |
| --- | --- |
| `name` | 계정 이름 |
| `email` | 계정 이메일 |
| `default` | 기본 계정이면 `true` |
| `scopes` | 받은 권한 목록 (Google 토큰 응답의 `scope`) |
| `missing` | 받은 권한에서 빠진 꼭 필요한 권한. 다 받았으면 `[]` |

토큰 응답에 받은 권한이 없었으면 `scopes`, `missing`이 없습니다. 토큰을 다음에 갱신할 때 Google이 받은 권한을 알려 주면 그때 채웁니다.

동의 화면이 "테스트" 상태면 테스트 사용자로 등록된 계정만 로그인할 수 있습니다. 새 계정을 추가하기 전에 Google Cloud Console의 **Google 인증 플랫폼 > 대상 > 테스트 사용자**에 그 계정을 먼저 등록하세요. 등록하지 않으면 `access_denied`가 뜹니다. 자세한 순서는 [gcal README](../gcal/README.md#계정을-추가하기-전에-테스트-사용자-등록)와 같습니다.

### 브라우저 없는 기계에서 로그인

토큰은 브라우저가 없는 서버에 두고, Google 로그인 화면만 다른 기계(노트북)의 브라우저로 엽니다 (0.3.0부터). Google이 로그인 끝에 브라우저를 보내는 `http://127.0.0.1:<포트>`를 `ssh -L`로 서버에 잇습니다.

```sh
# 노트북: 노트북의 8765 포트를 서버의 127.0.0.1:8765 로 잇는다
ssh -N -o ControlPath=none -L 8765:127.0.0.1:8765 <서버>
# 서버
gdoc auth --no-browser --port 8765
```

서버의 `gdoc`가 stdout에 찍은 `AUTH_URL` 주소를 노트북 브라우저에서 열고 동의를 마치면, 토큰을 서버의 `~/.config/gdoc/`에 저장합니다. `ssh`에 ControlMaster를 쓰면 `-L` 포트를 master 프로세스가 열어 `ssh`를 끝내도 남습니다. `-o ControlPath=none`은 이것을 막습니다.

| 옵션 | 뜻 |
| --- | --- |
| `--no-browser` | 브라우저를 열지 않습니다. stdout에는 아래 두 줄만 쓰고 안내와 오류는 stderr로 보냅니다 |
| `--port <n>` | `127.0.0.1:<n>`에서 리디렉트를 기다립니다. 그 포트를 다른 프로그램이 쓰면 `AUTH_URL` 없이 바로 실패합니다. 주지 않으면 빈 포트를 고릅니다 |
| `-a, --account <이름>` | `--no-browser`와 함께 주면 저장할 계정 이름입니다 (`--name`과 같습니다). 주지 않으면 email의 `@` 앞부분입니다 |
| `--replace` | 그 이름을 다른 email의 계정이 쓰고 있어도 덮어씁니다. 같은 email이면 주지 않아도 덮어씁니다 |
| `--credentials <file>` | 처음 설정과 같습니다. OAuth 클라이언트 파일을 서버의 `~/.config/gdoc/`에 복사합니다 |

| stdout 줄 | 언제 |
| --- | --- |
| `AUTH_URL <주소>` | 포트를 열고 리디렉트를 기다리기 시작할 때 |
| `SAVED <계정 이름> <email>` | 토큰을 저장했을 때. email을 알아내지 못했으면 email 자리에 `-` |

| 종료 코드 | 뜻 |
| --- | --- |
| 0 | 저장했습니다 |
| 3 | 그 이름을 다른 email의 계정이 써서 저장하지 않았습니다. `--replace`로 다시 로그인하면 덮어씁니다 |
| 1 | 그 밖의 실패. 포트를 쓰는 중, 5분 안에 로그인이 끝나지 않음, 동의 화면에서 취소, 그 email이 다른 이름으로 이미 저장됨 등. 까닭은 stderr에 씁니다 |

기다리는 중에 그만두려면 프로세스를 끝냅니다 (Ctrl-C, SIGTERM). 토큰은 저장하지 않습니다.

## 업데이트

gdoc은 하루에 한 번 npm에서 새 버전을 확인합니다. 확인은 백그라운드에서 하므로 명령이 느려지지 않습니다.

| `GDOC_AUTO_UPDATE` | 동작 |
| --- | --- |
| `1` | 새 버전을 백그라운드에서 설치하고, 다음 실행 때 알려 줍니다 |
| 설정 안 함, `0` | 새 버전이 있다고 알리기만 합니다 |

```sh
export GDOC_AUTO_UPDATE=1
```

메이저 버전이 바뀌는 업데이트(예: 1.x에서 2.x)는 사용법이 달라질 수 있어서 `1`이어도 알리기만 합니다. `npm link`로 소스에서 실행할 때는 확인하지 않습니다. 알림은 터미널에서 실행할 때만 stderr로 찍히므로 스크립트 출력에는 섞이지 않습니다. `gdoc --version`으로 지금 버전을 볼 수 있습니다.

직접 업데이트하려면:

```sh
npm install -g @dstack-cli/gdoc@latest
```

## 파일

| 경로 | 내용 |
| --- | --- |
| `~/.config/gdoc/credentials.json` | OAuth 클라이언트 (`gdoc auth --credentials`가 복사) |
| `~/.config/gdoc/token.<이름>.json` | 계정마다 access token, refresh token, 이메일, 받은 권한(`scopes`) |
| `~/.config/gdoc/config.json` | 기본 계정 이름 (`default` 칸) |
| `~/.config/gdoc/token.json` | 0.2.0 전의 기본 계정 토큰. 처음 쓸 때 `token.<이름>.json`으로 옮깁니다 |
| `~/.config/gdoc/update.json` | 마지막 업데이트 확인 시각과 최신 버전 |

`XDG_CONFIG_HOME`이 있으면 그 아래 `gdoc/`를 씁니다. `gdoc auth --logout`은 그 계정의 토큰만 지웁니다.

## 개인정보

받는 권한과 데이터 처리는 [개인정보처리방침](../../PRIVACY.md)에 있습니다.

## 개발

```sh
npm test
```

테스트는 가짜 fetch만 쓰고 Google에 붙지 않습니다.

```
bin/gdoc.js       인자 해석, 명령 분기
src/commands.js   명령 구현, 출력
src/doc.js        문서를 Markdown, 글자로 (read)
src/markdown.js   Markdown, 글자를 batchUpdate 요청으로 (create, append)
src/input.js      표준 입력 읽기
src/drive.js      Drive API로 파일 찾기 (cli/shared 복사본)
src/scopes.js     받는 권한
src/auth.js       OAuth (루프백 + PKCE), 토큰 저장과 갱신, 받은 권한 확인 (cli/shared/google-auth.js 의 복사본)
src/account.js    예전 토큰의 계정 email 묻기
src/api.js        API 호출 (읽기는 GET, 쓰기는 POST)
src/update.js     새 버전 확인과 자동 업데이트 (cli/shared 복사본)
```
