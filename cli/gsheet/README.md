# gsheet

Google Sheets 스프레드시트를 터미널에서 읽고 쓰는 CLI. 행을 더하고 범위에 값을 쓸 수 있습니다. 스프레드시트나 탭을 지우거나 공유를 바꾸는 명령은 없습니다. Node 20 이상만 있으면 되고 외부 패키지는 쓰지 않습니다.

## 설치

```sh
npm install -g @dstack-cli/gsheet
```

소스에서 바로 쓰려면 `cli/gsheet`에서 `npm link`를 실행합니다.

## 처음 설정

Google API를 부르려면 내 OAuth 클라이언트가 하나 필요합니다. 한 번만 하면 됩니다.

gsheet는 API 두 개를 씁니다. 둘 다 켜야 합니다.

| API | 쓰는 곳 |
| --- | --- |
| `Google Sheets API` | `show`, `read`, `append`, `write` |
| `Google Drive API` | `list` (스프레드시트 찾기) |

### gcal을 이미 쓰고 있다면

gcal과 같은 OAuth 클라이언트를 쓸 수 있습니다.

1. [Google Cloud Console](https://console.cloud.google.com/)에서 gcal 클라이언트를 만든 프로젝트를 고른다.
2. **API 및 서비스 > 라이브러리**에서 `Google Sheets API`와 `Google Drive API`를 사용 설정한다.
3. 로그인한다.

```sh
gsheet auth --credentials ~/.config/gcal/credentials.json
```

### 처음부터

1. [Google Cloud Console](https://console.cloud.google.com/)에서 프로젝트를 하나 만들거나 고른다.
2. **API 및 서비스 > 라이브러리**에서 `Google Sheets API`와 `Google Drive API`를 사용 설정한다.
3. **OAuth 동의 화면**을 만든다. 사용자 유형은 `외부`, 테스트 사용자에 내 Google 계정을 넣는다.
4. **사용자 인증 정보 > 사용자 인증 정보 만들기 > OAuth 클라이언트 ID**에서 애플리케이션 유형을 `데스크톱 앱`으로 만들고 JSON을 내려받는다.
5. 로그인한다.

```sh
gsheet auth --credentials ~/Downloads/client_secret_XXXX.json
```

브라우저가 열리고, 로그인을 마치면 토큰이 `~/.config/gsheet/token.<이름>.json`에 저장됩니다 (권한 600). 이름은 로그인한 계정 email의 `@` 앞부분이고, 처음 로그인한 계정이 기본 계정입니다 ([여러 계정](#여러-계정)). 이후로는 자동으로 갱신됩니다.

API를 켜지 않았으면 명령이 `Sheets API 403: Google Sheets API has not been used in project …`처럼 알립니다. 2번을 하고 몇 분 뒤 다시 실행하세요.

### 권한

아래 권한을 받습니다. 받는 권한은 `src/scopes.js` 한 곳에서 정합니다.

| scope | 권한 화면 문구 | 쓰는 곳 |
| --- | --- | --- |
| `spreadsheets` | Google Sheets 스프레드시트 모두 보기, 수정, 생성, 삭제 | `show`, `read`, `append`, `write` |
| `drive.metadata.readonly` | Google Drive 파일의 정보 보기 | `list` |
| `openid email` | (기본 정보) | 계정 목록에 이메일 보이기 |

권한 화면에서는 권한마다 체크박스가 나옵니다. 화면 문구는 짐작이라 scope 이름을 함께 적습니다. 위 두 체크박스를 꼭 켜세요. 하나라도 끄고 로그인하면 `gsheet auth`는 토큰을 저장하지 않고 아래처럼 알린 뒤 1로 끝납니다. 그 계정에 전에 저장한 토큰이 있으면 그대로 둡니다.

```
gsheet: 'Google Sheets 스프레드시트 모두 보기, 수정, 생성, 삭제'(spreadsheets) 권한을 받지 않아 로그인 토큰을 저장하지 않았습니다.
권한 화면에서 'Google Sheets 스프레드시트 모두 보기, 수정, 생성, 삭제'(spreadsheets) 체크박스를 켜고 `gsheet auth --account work` 로 다시 로그인하세요.
```

API가 권한 부족(403 insufficient authentication scopes)을 주면 원문 대신 아래처럼 알립니다.

```
gsheet: 이 계정은 'Google Sheets 스프레드시트 모두 보기, 수정, 생성, 삭제'(spreadsheets) 권한을 받지 않았습니다. `gsheet auth --logout --account work` 뒤 `gsheet auth --account work` 로 다시 로그인해 권한 화면에서 체크박스를 켜세요.
```

### 위험: 넓은 권한

`spreadsheets` 권한은 내가 볼 수 있는 모든 스프레드시트를 읽고, 고치고, 지울 수 있는 권한입니다. gsheet에는 지우는 명령이 없지만, 토큰 파일(`~/.config/gsheet/token*.json`)이 새면 그 토큰으로 무엇이든 할 수 있습니다.

- 토큰 파일을 다른 곳에 올리거나 남에게 보내지 마세요. 권한 600으로 저장합니다.
- 다 쓴 계정은 `gsheet auth --logout --account <계정>`으로 토큰을 지우고, [Google 계정의 서드 파티 연결](https://myaccount.google.com/connections)에서 앱 권한도 끊으세요.
- 쓰기 명령은 먼저 `--dry-run`으로 무엇이 바뀔지 보고 실행하세요. `write`는 있던 값을 덮어씁니다. 되돌리려면 Sheets의 **버전 기록**을 씁니다.

받은 권한은 토큰 파일에 함께 적어 두고 `gsheet accounts`로 볼 수 있습니다 ([여러 계정](#여러-계정)).

동의 화면이 "테스트" 상태면 refresh token이 7일 뒤 만료됩니다. 그때는 `gsheet auth`를 다시 실행하세요.

## 사용법

```sh
gsheet list                              # 스프레드시트 20개, 바뀐 때 최신순
gsheet list 예산 -n 50                   # 이름에 "예산"이 든 것 50개까지

gsheet show <id>                         # 탭 목록과 크기
gsheet read <id>                         # 첫 탭 전체
gsheet read <id> --sheet 요약             # 그 탭 전체
gsheet read <id> --sheet 요약 --range A1:D20
gsheet read <id> --range "'요약'!B:B"     # 탭 이름을 범위에 넣어도 됩니다
gsheet read <id> --csv > 요약.csv

gsheet append <id> --sheet 요약 < rows.csv            # 표 끝에 행 더하기
gsheet write <id> --sheet 요약 --range A1:C3 --dry-run < values.csv   # 무엇이 바뀔지 보기
gsheet write <id> --sheet 요약 --range A1:C3 < values.csv   # 범위에 쓰기 (덮어씀)
```

`<id>`는 스프레드시트 id 또는 주소입니다. 주소 `https://docs.google.com/spreadsheets/d/<id>/edit`를 그대로 붙여 넣어도 됩니다.

`list`는 내가 볼 수 있는 스프레드시트를 모두 찾습니다. 공유받은 것과 공유 드라이브에 있는 것도 들어가고, 휴지통에 있는 것은 뺍니다. 검색어는 이름에 그 글자가 든 것만 찾습니다.

### 쓰기 (append, write)

값은 인자가 아니라 표준 입력으로 받습니다. 긴 값을 인자로 주면 프로세스가 죽을 수 있어서입니다.

- 입력이 `[`나 `{`로 시작하면 JSON, 아니면 CSV로 읽습니다.
  - JSON: 행 배열 `[["서버", 1000], ["합계", "=SUM(B1:B1)"]]` 또는 `{"values": [...]}`. 칸에는 글자, 숫자, `true`/`false`, `null`(빈 칸)만 씁니다.
  - CSV: RFC 4180. 따옴표 안의 쉼표와 줄바꿈을 그대로 둡니다.
- 값은 손으로 친 것처럼 들어갑니다. `1,000`은 숫자, `2026-12-03`은 날짜, `=SUM(A1:A3)`은 수식이 됩니다. `--literal`을 주면 모두 글자 그대로 넣습니다.
- `append`는 그 탭에서 값이 이어진 표를 찾아 바로 아래에 새 행을 끼워 넣습니다. `--sheet`를 안 주면 첫 탭에 더합니다.
- `write`는 `--range` 범위의 값을 덮어씁니다. 입력이 범위보다 작으면 남는 칸은 그대로 두고, 크면 API가 오류를 줍니다.
- `--dry-run`은 무엇이 바뀔지 보여 주기만 하고 바꾸지 않습니다. `write --dry-run`은 지금 값과 바꿀 값을 함께 보여 줍니다.

```
$ gsheet write <id> --sheet 요약 --range A1:B2 --dry-run < values.csv
'요약'!A1:B2 에 2행 2열을 씁니다. --dry-run 이라 바꾸지 않았습니다.
지금 값:
항목	금액
바꿀 값:
항목	금액
서버	1000

$ gsheet write <id> --sheet 요약 --range A1:B2 < values.csv
씀: '요약'!A1:B2 (2행 2열, 4칸)

$ gsheet append <id> < rows.csv
더함: '요약'!A4:B5 (2행)
```

### 출력

```
$ gsheet list
12-01 14:00 예산 2027 #1AbC…
2025-11-03 회의록 #1XyZ…

$ gsheet show 1AbC…
예산 2027
https://docs.google.com/spreadsheets/d/1AbC…/edit
탭 3개
  요약  1000행 26열
  차트  (차트)
  팀별  50행 4열 (숨김)
#1AbC…
```

- `list`의 시각은 바뀐 때입니다. 올해면 `월-일 시:분`, 아니면 `연-월-일`.
- `show`의 크기는 탭의 격자 크기입니다. 값이 든 칸만 센 것이 아닙니다.
- `read`는 셀에 보이는 값(서식을 입힌 값)을 한 행에 한 줄로, 칸은 탭 문자로 나눠 찍습니다. 칸 안의 줄바꿈과 탭은 공백으로 바꿉니다. 읽을 값이 없으면 `(빈 범위)`를 찍습니다.
- `read --csv`는 RFC 4180 CSV를 찍습니다. Sheets API는 행 끝의 빈 칸을 빼고 주므로 가장 긴 행에 맞춰 빈 칸을 채웁니다.

`--json`을 붙이면 API 응답을 JSON 한 줄로 찍습니다. 칸을 빼지 않습니다.

| 명령 | `--json` 내용 |
| --- | --- |
| `list` | Drive API `files.list`의 `files` 배열. 파일마다 `id`, `name`, `mimeType`, `modifiedTime`, `createdTime`, `webViewLink`, `owners`, `lastModifyingUser` 등 |
| `show` | Sheets API `spreadsheets.get` 응답 (`spreadsheetId`, `properties`, `sheets`, `spreadsheetUrl` 등) |
| `read` | Sheets API `values.get` 응답 (`range`, `majorDimension`, `values`) |
| `append` | Sheets API `values.append` 응답 (`tableRange`, `updates`) |
| `write` | Sheets API `values.update` 응답 (`updatedRange`, `updatedRows`, `updatedColumns`, `updatedCells`) |
| `append`, `write`에 `--dry-run` | `dryRun: true`, `range`, `valueInputOption`, `values`. `write`는 지금 값 `current`도 |
| `accounts` | 계정마다 `name`, `email`, `scopes`, `missing` |

`--raw`를 붙이면 `--json`과 같은 내용을 들여쓰기 해서 찍습니다.

### 여러 계정

Google 계정을 여러 개 등록해 두고 골라 쓸 수 있습니다.

```sh
gsheet auth                      # 계정 추가 (로그인). 이름은 email의 @ 앞부분
gsheet accounts                  # 로그인한 계정 목록 (* 표시가 기본 계정)
gsheet accounts --set-default work  # 기본 계정 바꾸기
gsheet -a work list              # work 계정의 스프레드시트
gsheet -a work auth --logout     # work 계정만 로그아웃
export GSHEET_ACCOUNT=work       # 이 셸에서 -a 없이 쓸 계정
```

- 계정 이름은 로그인한 Google 계정 email의 `@` 앞부분입니다. `1k2m3g4@gmail.com`이면 `1k2m3g4`입니다. 소문자로 쓰고, 영문, 숫자, `_ . -`가 아닌 글자는 `-`로 바꿉니다.
- 기본 계정은 `~/.config/gsheet/config.json`의 `default` 칸에 둡니다. 처음 로그인한 계정이 기본 계정이 됩니다.
- `--account`(`-a`)는 명령 앞뒤 어디에 와도 됩니다. 주지 않으면 기본 계정을 씁니다. `-a default`와 `GSHEET_ACCOUNT=default`도 기본 계정입니다. `default`는 계정 이름으로 쓸 수 없습니다.
- 같은 email로 다시 로그인하면 그 계정의 토큰을 고칩니다. 0.2.0 전에 `auth --account work`처럼 지은 이름도 그대로 씁니다.
- 그 이름을 다른 계정이 이미 쓰면(예: `me@gmail.com`이 `me`인데 `me@company.com`으로 로그인) 토큰을 저장하지 않고 알립니다. 그때는 `gsheet auth --name me-company`처럼 이름을 직접 줍니다. 그 계정의 토큰을 덮어쓰려면 `--replace`를 줍니다. 저장하지 않을 때의 종료 코드는 3입니다 (0.3.0부터).
- `gsheet auth --account <이름>`은 그 계정에 다시 로그인할 때 씁니다. 브라우저에서 다른 계정을 고르면 토큰을 저장하지 않습니다.
- 기본 계정에서 로그아웃하면 기본 표시도 지웁니다. 그 뒤에는 `-a`를 주거나 `gsheet accounts --set-default <이름>`으로 기본 계정을 고릅니다.

0.2.0 전에 로그인한 기본 계정의 토큰은 `token.json`입니다. 0.2.0부터는 처음 쓸 때 토큰에 적힌 email로 이름을 정해 `token.<이름>.json`으로 옮기고 그 계정을 기본 계정으로 둡니다. 다시 로그인하지 않아도 됩니다. 토큰에 email이 없으면 API로 한 번 묻습니다. email을 알아내지 못하거나 그 이름을 다른 계정이 쓰면 `token.json`을 그대로 두고 계정 이름 `default`로 씁니다.

`gsheet accounts`는 꼭 필요한 권한을 받지 않은 계정의 줄 끝에 `권한 부족: …`을 붙입니다. `gsheet accounts --json`은 계정마다 아래 칸을 줍니다.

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
gsheet auth --no-browser --port 8765
```

서버의 `gsheet`가 stdout에 찍은 `AUTH_URL` 주소를 노트북 브라우저에서 열고 동의를 마치면, 토큰을 서버의 `~/.config/gsheet/`에 저장합니다. `ssh`에 ControlMaster를 쓰면 `-L` 포트를 master 프로세스가 열어 `ssh`를 끝내도 남습니다. `-o ControlPath=none`은 이것을 막습니다.

| 옵션 | 뜻 |
| --- | --- |
| `--no-browser` | 브라우저를 열지 않습니다. stdout에는 아래 두 줄만 쓰고 안내와 오류는 stderr로 보냅니다 |
| `--port <n>` | `127.0.0.1:<n>`에서 리디렉트를 기다립니다. 그 포트를 다른 프로그램이 쓰면 `AUTH_URL` 없이 바로 실패합니다. 주지 않으면 빈 포트를 고릅니다 |
| `-a, --account <이름>` | `--no-browser`와 함께 주면 저장할 계정 이름입니다 (`--name`과 같습니다). 주지 않으면 email의 `@` 앞부분입니다 |
| `--replace` | 그 이름을 다른 email의 계정이 쓰고 있어도 덮어씁니다. 같은 email이면 주지 않아도 덮어씁니다 |
| `--credentials <file>` | 처음 설정과 같습니다. OAuth 클라이언트 파일을 서버의 `~/.config/gsheet/`에 복사합니다 |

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

gsheet는 하루에 한 번 npm에서 새 버전을 확인합니다. 확인은 백그라운드에서 하므로 명령이 느려지지 않습니다.

| `GSHEET_AUTO_UPDATE` | 동작 |
| --- | --- |
| `1` | 새 버전을 백그라운드에서 설치하고, 다음 실행 때 알려 줍니다 |
| 설정 안 함, `0` | 새 버전이 있다고 알리기만 합니다 |

```sh
export GSHEET_AUTO_UPDATE=1
```

메이저 버전이 바뀌는 업데이트(예: 1.x에서 2.x)는 사용법이 달라질 수 있어서 `1`이어도 알리기만 합니다. `npm link`로 소스에서 실행할 때는 확인하지 않습니다. 알림은 터미널에서 실행할 때만 stderr로 찍히므로 스크립트 출력에는 섞이지 않습니다. `gsheet --version`으로 지금 버전을 볼 수 있습니다.

직접 업데이트하려면:

```sh
npm install -g @dstack-cli/gsheet@latest
```

## 파일

| 경로 | 내용 |
| --- | --- |
| `~/.config/gsheet/credentials.json` | OAuth 클라이언트 (`gsheet auth --credentials`가 복사) |
| `~/.config/gsheet/token.<이름>.json` | 계정마다 access token, refresh token, 이메일, 받은 권한(`scopes`) |
| `~/.config/gsheet/config.json` | 기본 계정 이름 (`default` 칸) |
| `~/.config/gsheet/token.json` | 0.2.0 전의 기본 계정 토큰. 처음 쓸 때 `token.<이름>.json`으로 옮깁니다 |
| `~/.config/gsheet/update.json` | 마지막 업데이트 확인 시각과 최신 버전 |

`XDG_CONFIG_HOME`이 있으면 그 아래 `gsheet/`를 씁니다. `gsheet auth --logout`은 그 계정의 토큰만 지웁니다.

## 개인정보

받는 권한과 데이터 처리는 [개인정보처리방침](../../PRIVACY.md)에 있습니다.

## 개발

```sh
npm test
```

테스트는 가짜 fetch만 쓰고 Google에 붙지 않습니다.

```
bin/gsheet.js     인자 해석, 명령 분기
src/commands.js   명령 구현, 출력 (TSV, CSV)
src/input.js      표준 입력 읽기, CSV와 JSON 해석
src/drive.js      Drive API로 파일 찾기 (cli/shared 복사본)
src/scopes.js     받는 권한
src/auth.js       OAuth (루프백 + PKCE), 토큰 저장과 갱신, 받은 권한 확인 (cli/shared/google-auth.js 의 복사본)
src/account.js    예전 토큰의 계정 email 묻기
src/api.js        API 호출 (읽기는 GET, 쓰기는 POST, PUT)
src/update.js     새 버전 확인과 자동 업데이트 (cli/shared 복사본)
```
