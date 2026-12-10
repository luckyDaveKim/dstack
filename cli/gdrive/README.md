# gdrive

Google Drive 파일을 터미널에서 찾고, 받고, 올리는 CLI. 파일을 올리고 폴더를 만들 수 있습니다. 파일을 지우거나 옮기거나 공유를 바꾸는 명령은 없습니다. Node 20 이상만 있으면 되고 외부 패키지는 쓰지 않습니다.

## 설치

```sh
npm install -g @dstack-cli/gdrive
```

소스에서 바로 쓰려면 `cli/gdrive`에서 `npm link`를 실행합니다.

## 처음 설정

Google API를 부르려면 내 OAuth 클라이언트가 하나 필요합니다. 한 번만 하면 됩니다. gdrive는 `Google Drive API` 하나를 씁니다.

### gcal을 이미 쓰고 있다면

gcal과 같은 OAuth 클라이언트를 쓸 수 있습니다.

1. [Google Cloud Console](https://console.cloud.google.com/)에서 gcal 클라이언트를 만든 프로젝트를 고른다.
2. **API 및 서비스 > 라이브러리**에서 `Google Drive API`를 사용 설정한다.
3. 로그인한다.

```sh
gdrive auth --credentials ~/.config/gcal/credentials.json
```

### 처음부터

1. [Google Cloud Console](https://console.cloud.google.com/)에서 프로젝트를 하나 만들거나 고른다.
2. **API 및 서비스 > 라이브러리**에서 `Google Drive API`를 사용 설정한다.
3. **OAuth 동의 화면**을 만든다. 사용자 유형은 `외부`, 테스트 사용자에 내 Google 계정을 넣는다.
4. **사용자 인증 정보 > 사용자 인증 정보 만들기 > OAuth 클라이언트 ID**에서 애플리케이션 유형을 `데스크톱 앱`으로 만들고 JSON을 내려받는다.
5. 로그인한다.

```sh
gdrive auth --credentials ~/Downloads/client_secret_XXXX.json
```

브라우저가 열리고, 로그인을 마치면 토큰이 `~/.config/gdrive/token.<이름>.json`에 저장됩니다 (권한 600). 이름은 로그인한 계정 email의 `@` 앞부분이고, 처음 로그인한 계정이 기본 계정입니다 ([여러 계정](#여러-계정)). 이후로는 자동으로 갱신됩니다.

API를 켜지 않았으면 명령이 `Drive API 403: Google Drive API has not been used in project …`처럼 알립니다. 2번을 하고 몇 분 뒤 다시 실행하세요.

### 권한

아래 권한을 받습니다. 받는 권한은 `src/scopes.js` 한 곳에서 정합니다.

| scope | 권한 화면 문구 | 쓰는 곳 |
| --- | --- | --- |
| `drive` | Google Drive 파일 모두 보기, 수정, 생성, 삭제 | 모든 명령 |
| `openid email` | (기본 정보) | 계정 목록에 이메일 보이기 |

`drive`는 Google이 "제한된 범위"로 분류하는 권한이라 로그인할 때 "Google에서 확인하지 않은 앱" 경고가 뜹니다. 내가 만든 클라이언트라면 **고급 > (앱 이름)(으)로 이동**을 눌러 진행합니다.

권한 화면에서는 권한마다 체크박스가 나옵니다. 화면 문구는 짐작이라 scope 이름을 함께 적습니다. `drive` 체크박스를 꼭 켜세요. 끄고 로그인하면 `gdrive auth`는 토큰을 저장하지 않고 아래처럼 알린 뒤 1로 끝납니다. 그 계정에 전에 저장한 토큰이 있으면 그대로 둡니다.

```
gdrive: 'Google Drive 파일 모두 보기, 수정, 생성, 삭제'(drive) 권한을 받지 않아 로그인 토큰을 저장하지 않았습니다.
권한 화면에서 'Google Drive 파일 모두 보기, 수정, 생성, 삭제'(drive) 체크박스를 켜고 `gdrive auth --account work` 로 다시 로그인하세요.
```

API가 권한 부족(403 insufficient authentication scopes)을 주면 원문 대신 아래처럼 알립니다.

```
gdrive: 이 계정은 'Google Drive 파일 모두 보기, 수정, 생성, 삭제'(drive) 권한을 받지 않았습니다. `gdrive auth --logout --account work` 뒤 `gdrive auth --account work` 로 다시 로그인해 권한 화면에서 체크박스를 켜세요.
```

받은 권한은 토큰 파일에 함께 적어 두고 `gdrive accounts`로 볼 수 있습니다 ([여러 계정](#여러-계정)).

동의 화면이 "테스트" 상태면 refresh token이 7일 뒤 만료됩니다. 그때는 `gdrive auth`를 다시 실행하세요.

### 위험: 넓은 권한

`drive` 권한은 내 Drive의 모든 파일(문서, 시트, 슬라이드 포함)을 읽고, 고치고, 지우고, 공유를 바꿀 수 있는 권한입니다. 셋 중 가장 넓습니다. gdrive에는 지우거나 공유를 바꾸는 명령이 없지만, 토큰 파일(`~/.config/gdrive/token*.json`)이 새면 그 토큰으로 무엇이든 할 수 있습니다.

- 토큰 파일을 다른 곳에 올리거나 남에게 보내지 마세요. 권한 600으로 저장합니다.
- 다 쓴 계정은 `gdrive auth --logout --account <계정>`으로 토큰을 지우고, [Google 계정의 서드 파티 연결](https://myaccount.google.com/connections)에서 앱 권한도 끊으세요.
- 쓰기 명령은 먼저 `--dry-run`으로 무엇이 바뀔지 보고 실행하세요.

## 사용법

```sh
gdrive list                               # 파일 20개, 바뀐 때 최신순
gdrive list 보고서 -n 50                   # 이름에 "보고서"가 든 것 50개까지
gdrive list --type sheet                  # 시트만
gdrive list --folder <폴더 id>             # 그 폴더 바로 안
gdrive list --since 7d                    # 최근 7일 동안 바뀐 파일

gdrive show <id>                          # 파일 정보
gdrive download <id>                      # 지금 폴더에. Google 문서 종류는 PDF로
gdrive download <id> --text               # 문서, 슬라이드는 .txt, 시트는 첫 탭 .csv
gdrive download <id> -o ~/Downloads/      # 그 폴더에
gdrive download <id> -o 보고서.pdf         # 그 이름으로
gdrive download <id> -o - | less          # 표준 출력으로

gdrive upload ./보고서.pdf --folder <폴더 id> --dry-run   # 무엇을 어디에 올릴지 보기
gdrive upload ./보고서.pdf --folder <폴더 id> --name "12월 보고서.pdf"
gdrive mkdir 2026-12 --folder <폴더 id>
```

`<id>`는 파일 id 또는 주소입니다. `https://drive.google.com/file/d/<id>/view`, `https://drive.google.com/drive/folders/<id>`, `https://docs.google.com/…/d/<id>/edit`를 그대로 붙여 넣어도 됩니다. `--folder`도 같습니다.

### 찾기 (list)

내가 볼 수 있는 파일을 모두 찾습니다. 공유받은 것과 공유 드라이브에 있는 것도 들어가고, 휴지통에 있는 것은 뺍니다. 옵션을 여러 개 주면 모두 맞는 파일만 찾습니다.

| 옵션 | 뜻 |
| --- | --- |
| `<검색어>`, `-q <검색어>` | 이름에 이 글자가 든 파일만 |
| `-n, --max <개수>` | 최대 몇 개 (기본 20) |
| `--folder <id>` | 그 폴더 바로 안의 파일만 (하위 폴더 안은 빼고) |
| `-t, --type <종류>` | `folder`, `doc`, `sheet`, `slide`, `form`, `drawing`, `shortcut`, `pdf`, `image`, `video`, `audio`, `text`, 또는 mimeType (`application/zip`) |
| `--since <시각>` | 이 시각 뒤에 바뀐 파일만. `2026-12-01`, `2026-12-01T09:00`(시간대가 없으면 로컬), `2026-12-01T00:00:00Z`, Unix 밀리초, `30m`, `12h`, `7d` |

### 다른 프로그램이 바뀐 파일을 모을 때

```sh
gdrive list --since <시각> --json -n 1000
```

바뀐 때 최신순으로 JSON 배열 한 줄을 줍니다. 파일마다 아래 칸이 있습니다 (Drive API `files.list` 응답 그대로).

| 칸 | 뜻 |
| --- | --- |
| `id` | 파일 id. 이름을 바꾸거나 옮겨도 바뀌지 않습니다 |
| `name` | 파일 이름 |
| `mimeType` | 종류. Google 문서는 `application/vnd.google-apps.document` 등 |
| `modifiedTime` | 바뀐 때 (RFC 3339, UTC) |
| `webViewLink` | 브라우저에서 여는 링크 |
| `createdTime`, `size`, `parents`, `owners`, `lastModifyingUser` | 만든 때, 크기(Google 문서 종류는 없음), 폴더 id, 주인, 마지막으로 고친 사람 |

`-n`보다 많이 바뀌었으면 최신 것부터 `-n`개만 줍니다. 다음에 모을 때 `--since`에는 지난번에 받은 가장 늦은 `modifiedTime`을 줍니다.

### 내려받기 (download)

- 일반 파일은 그대로 받습니다.
- Google 문서 종류는 Drive가 바꿔 준 파일을 받습니다. 기본은 PDF이고, `--text`를 주면 글자로 받습니다.

  | 종류 | 기본 | `--text` |
  | --- | --- | --- |
  | 문서 | `.pdf` | `.txt` |
  | 시트 | `.pdf` | `.csv` (첫 탭만) |
  | 슬라이드 | `.pdf` | `.txt` |
  | 그림 | `.pdf` | 안 됨 |
  | 설문, 폴더 등 | 안 됨 | 안 됨 |

  Drive는 10MB가 넘는 문서를 바꿔 주지 않습니다. 이때는 API 오류가 그대로 보입니다.
- 바로가기는 받지 않고 원본 id를 알려 줍니다.
- `-o`가 없으면 지금 폴더에 파일 이름으로, 폴더면 그 안에, 아니면 그 경로로 저장합니다. 이름의 `/`는 `_`로 바꿉니다. 이미 있는 파일은 덮어쓰지 않고 실패합니다. `-o -`는 표준 출력으로 보냅니다.
- 받다가 실패하면 반쯤 받은 파일을 지웁니다.

### 쓰기 (upload, mkdir)

- `upload`는 파일 하나를 올립니다. 크기와 상관없이 한 번에 보냅니다 (resumable 업로드). 종류는 확장자로 정하고, Google 문서로 바꾸지 않습니다.
- `mkdir`은 폴더 하나를 만듭니다.
- `--folder`를 안 주면 내 드라이브 맨 위에 둡니다.
- Drive는 이름이 같아도 덮어쓰지 않고 파일이나 폴더를 하나 더 만듭니다.
- `--dry-run`은 바꾸지 않고, 어디에 무엇을 만들지와 같은 이름이 이미 있는지 보여 줍니다.

```
$ gdrive upload ./a.txt --folder <id> --dry-run
올립니다: ./a.txt (6 B, text/plain) → 자료 / a.txt. --dry-run 이라 바꾸지 않았습니다.
같은 이름이 이미 1개 있습니다 (#1Old…). 덮어쓰지 않고 하나 더 만듭니다.

$ gdrive upload ./a.txt --folder <id>
올림: a.txt https://drive.google.com/file/d/1New…/view #1New…

$ gdrive mkdir 2026-12
만듦: 폴더 2026-12 https://drive.google.com/drive/folders/1Dir… #1Dir…
```

### 출력

```
$ gdrive list
12-01 14:00 [문서] 회의록 #1AbC…
12-01 09:12 [이미지] 사진.png #1Img…
2025-11-03 [폴더] 자료 #1Dir…

$ gdrive show 1AbC…
회의록
종류: 문서 (application/vnd.google-apps.document)
바뀐 때: 2026-12-01 14:00 (홍길동 <h@example.com>)
만든 때: 2026-11-01 09:00
주인: 나 <me@example.com>
폴더: #1Dir…
https://docs.google.com/document/d/1AbC…/edit
#1AbC…

$ gdrive download 1AbC…
받음: 회의록.pdf (52 KB)
```

`--json`을 붙이면 API 응답을 JSON 한 줄로 찍습니다. 칸을 빼지 않습니다.

| 명령 | `--json` 내용 |
| --- | --- |
| `list` | Drive API `files.list`의 `files` 배열 ([위 칸](#다른-프로그램이-바뀐-파일을-모을-때)) |
| `show` | Drive API `files.get` 응답 (모든 칸) |
| `download` | 파일 정보(`id`, `name`, `mimeType`, `size`)에 저장한 경로 `path`와 받은 크기 `bytes`를 더한 것 |
| `upload`, `mkdir` | 만든 파일의 Drive API 응답 (`list`와 같은 칸) |
| `upload`, `mkdir`에 `--dry-run` | `dryRun: true`, 보낼 `metadata`, 같은 이름의 파일 `existing`. `upload`는 `path`, `size`, `mimeType`도 |
| `accounts` | 계정마다 `name`, `email`, `scopes`, `missing` |

`--raw`를 붙이면 `--json`과 같은 내용을 들여쓰기 해서 찍습니다.

### 여러 계정

Google 계정을 여러 개 등록해 두고 골라 쓸 수 있습니다.

```sh
gdrive auth                      # 계정 추가 (로그인). 이름은 email의 @ 앞부분
gdrive accounts                  # 로그인한 계정 목록 (* 표시가 기본 계정)
gdrive accounts --set-default work  # 기본 계정 바꾸기
gdrive -a work list              # work 계정의 파일
gdrive -a work auth --logout     # work 계정만 로그아웃
export GDRIVE_ACCOUNT=work       # 이 셸에서 -a 없이 쓸 계정
```

- 계정 이름은 로그인한 Google 계정 email의 `@` 앞부분입니다. `1k2m3g4@gmail.com`이면 `1k2m3g4`입니다. 소문자로 쓰고, 영문, 숫자, `_ . -`가 아닌 글자는 `-`로 바꿉니다.
- 기본 계정은 `~/.config/gdrive/config.json`의 `default` 칸에 둡니다. 처음 로그인한 계정이 기본 계정이 됩니다.
- `--account`(`-a`)는 명령 앞뒤 어디에 와도 됩니다. 주지 않으면 기본 계정을 씁니다. `-a default`와 `GDRIVE_ACCOUNT=default`도 기본 계정입니다. `default`는 계정 이름으로 쓸 수 없습니다.
- 같은 email로 다시 로그인하면 그 계정의 토큰을 고칩니다. 0.2.0 전에 `auth --account work`처럼 지은 이름도 그대로 씁니다.
- 그 이름을 다른 계정이 이미 쓰면(예: `me@gmail.com`이 `me`인데 `me@company.com`으로 로그인) 토큰을 저장하지 않고 알립니다. 그때는 `gdrive auth --name me-company`처럼 이름을 직접 줍니다. 그 계정의 토큰을 덮어쓰려면 `--replace`를 줍니다. 저장하지 않을 때의 종료 코드는 3입니다 (0.3.0부터).
- `gdrive auth --account <이름>`은 그 계정에 다시 로그인할 때 씁니다. 브라우저에서 다른 계정을 고르면 토큰을 저장하지 않습니다.
- 기본 계정에서 로그아웃하면 기본 표시도 지웁니다. 그 뒤에는 `-a`를 주거나 `gdrive accounts --set-default <이름>`으로 기본 계정을 고릅니다.

0.2.0 전에 로그인한 기본 계정의 토큰은 `token.json`입니다. 0.2.0부터는 처음 쓸 때 토큰에 적힌 email로 이름을 정해 `token.<이름>.json`으로 옮기고 그 계정을 기본 계정으로 둡니다. 다시 로그인하지 않아도 됩니다. 토큰에 email이 없으면 API로 한 번 묻습니다. email을 알아내지 못하거나 그 이름을 다른 계정이 쓰면 `token.json`을 그대로 두고 계정 이름 `default`로 씁니다.

`gdrive accounts`는 꼭 필요한 권한을 받지 않은 계정의 줄 끝에 `권한 부족: …`을 붙입니다. `gdrive accounts --json`은 계정마다 아래 칸을 줍니다.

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
gdrive auth --no-browser --port 8765
```

서버의 `gdrive`가 stdout에 찍은 `AUTH_URL` 주소를 노트북 브라우저에서 열고 동의를 마치면, 토큰을 서버의 `~/.config/gdrive/`에 저장합니다. `ssh`에 ControlMaster를 쓰면 `-L` 포트를 master 프로세스가 열어 `ssh`를 끝내도 남습니다. `-o ControlPath=none`은 이것을 막습니다.

| 옵션 | 뜻 |
| --- | --- |
| `--no-browser` | 브라우저를 열지 않습니다. stdout에는 아래 두 줄만 쓰고 안내와 오류는 stderr로 보냅니다 |
| `--port <n>` | `127.0.0.1:<n>`에서 리디렉트를 기다립니다. 그 포트를 다른 프로그램이 쓰면 `AUTH_URL` 없이 바로 실패합니다. 주지 않으면 빈 포트를 고릅니다 |
| `-a, --account <이름>` | `--no-browser`와 함께 주면 저장할 계정 이름입니다 (`--name`과 같습니다). 주지 않으면 email의 `@` 앞부분입니다 |
| `--replace` | 그 이름을 다른 email의 계정이 쓰고 있어도 덮어씁니다. 같은 email이면 주지 않아도 덮어씁니다 |
| `--credentials <file>` | 처음 설정과 같습니다. OAuth 클라이언트 파일을 서버의 `~/.config/gdrive/`에 복사합니다 |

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

gdrive는 하루에 한 번 npm에서 새 버전을 확인합니다. 확인은 백그라운드에서 하므로 명령이 느려지지 않습니다.

| `GDRIVE_AUTO_UPDATE` | 동작 |
| --- | --- |
| `1` | 새 버전을 백그라운드에서 설치하고, 다음 실행 때 알려 줍니다 |
| 설정 안 함, `0` | 새 버전이 있다고 알리기만 합니다 |

```sh
export GDRIVE_AUTO_UPDATE=1
```

메이저 버전이 바뀌는 업데이트(예: 1.x에서 2.x)는 사용법이 달라질 수 있어서 `1`이어도 알리기만 합니다. `npm link`로 소스에서 실행할 때는 확인하지 않습니다. 알림은 터미널에서 실행할 때만 stderr로 찍히므로 스크립트 출력에는 섞이지 않습니다. `gdrive --version`으로 지금 버전을 볼 수 있습니다.

직접 업데이트하려면:

```sh
npm install -g @dstack-cli/gdrive@latest
```

## 파일

| 경로 | 내용 |
| --- | --- |
| `~/.config/gdrive/credentials.json` | OAuth 클라이언트 (`gdrive auth --credentials`가 복사) |
| `~/.config/gdrive/token.<이름>.json` | 계정마다 access token, refresh token, 이메일, 받은 권한(`scopes`) |
| `~/.config/gdrive/config.json` | 기본 계정 이름 (`default` 칸) |
| `~/.config/gdrive/token.json` | 0.2.0 전의 기본 계정 토큰. 처음 쓸 때 `token.<이름>.json`으로 옮깁니다 |
| `~/.config/gdrive/update.json` | 마지막 업데이트 확인 시각과 최신 버전 |

`XDG_CONFIG_HOME`이 있으면 그 아래 `gdrive/`를 씁니다. `gdrive auth --logout`은 그 계정의 토큰만 지웁니다.

## 개인정보

받는 권한과 데이터 처리는 [개인정보처리방침](../../PRIVACY.md)에 있습니다.

## 개발

```sh
npm test
```

테스트는 가짜 fetch만 쓰고 Google에 붙지 않습니다.

```
bin/gdrive.js     인자 해석, 명령 분기
src/commands.js   명령 구현, 출력, 내려받기와 올리기
src/drive.js      Drive API로 파일 찾기 (cli/shared 복사본)
src/since.js      --since 시각 해석 (cli/shared 복사본)
src/scopes.js     받는 권한
src/auth.js       OAuth (루프백 + PKCE), 토큰 저장과 갱신, 받은 권한 확인 (cli/shared/google-auth.js 의 복사본)
src/account.js    예전 토큰의 계정 email 묻기
src/api.js        API 호출 (읽기는 GET, 쓰기는 POST, PUT)
src/update.js     새 버전 확인과 자동 업데이트 (cli/shared 복사본)
```
