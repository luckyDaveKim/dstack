# gtask

Google Tasks를 터미널에서 읽고 쓰는 CLI. Node 20 이상만 있으면 되고 외부 패키지는 쓰지 않습니다.

## 설치

```sh
npm install -g @dstack-cli/gtask
```

소스에서 바로 쓰려면 `cli/gtask`에서 `npm link`를 실행합니다.

## 처음 설정

Google API를 부르려면 내 OAuth 클라이언트가 하나 필요합니다. 한 번만 하면 됩니다.

### gcal을 이미 쓰고 있다면

gcal과 같은 OAuth 클라이언트를 쓸 수 있습니다.

1. [Google Cloud Console](https://console.cloud.google.com/)에서 gcal 클라이언트를 만든 프로젝트를 고른다.
2. **API 및 서비스 > 라이브러리**에서 `Google Tasks API`를 사용 설정한다.
3. 로그인한다.

```sh
gtask auth --credentials ~/.config/gcal/credentials.json
```

### 처음부터

1. [Google Cloud Console](https://console.cloud.google.com/)에서 프로젝트를 하나 만들거나 고른다.
2. **API 및 서비스 > 라이브러리**에서 `Google Tasks API`를 사용 설정한다.
3. **OAuth 동의 화면**을 만든다. 사용자 유형은 `외부`, 테스트 사용자에 내 Google 계정을 넣는다.
4. **사용자 인증 정보 > 사용자 인증 정보 만들기 > OAuth 클라이언트 ID**에서 애플리케이션 유형을 `데스크톱 앱`으로 만들고 JSON을 내려받는다.
5. 로그인한다.

```sh
gtask auth --credentials ~/Downloads/client_secret_XXXX.json
```

브라우저가 열리고, 로그인을 마치면 토큰이 `~/.config/gtask/token.<이름>.json`에 저장됩니다 (권한 600). 이름은 로그인한 계정 email의 `@` 앞부분이고, 처음 로그인한 계정이 기본 계정입니다 ([여러 계정](#여러-계정)). 이후로는 자동으로 갱신됩니다.

권한은 `https://www.googleapis.com/auth/tasks`(할 일 읽고 쓰기)와, 계정 목록에 이메일을 보여 주려고 `openid email`을 받습니다. 권한 화면에서는 권한마다 체크박스가 나옵니다. `'모든 할 일 만들기, 수정, 정리, 삭제'(tasks)` 체크박스를 꼭 켜세요. 끄고 로그인하면 `gtask auth`는 토큰을 저장하지 않고 아래처럼 알린 뒤 1로 끝납니다. 그 계정에 전에 저장한 토큰이 있으면 그대로 둡니다.

```
gtask: '모든 할 일 만들기, 수정, 정리, 삭제'(tasks) 권한을 받지 않아 로그인 토큰을 저장하지 않았습니다.
권한 화면에서 '모든 할 일 만들기, 수정, 정리, 삭제'(tasks) 체크박스를 켜고 `gtask auth --account work` 로 다시 로그인하세요.
```

0.3.0 전에 체크박스를 끄고 로그인한 계정은 명령이 아래처럼 알려 줍니다.

```
gtask: 이 계정은 '모든 할 일 만들기, 수정, 정리, 삭제'(tasks) 권한을 받지 않았습니다. `gtask auth --logout --account work` 뒤 `gtask auth --account work` 로 다시 로그인해 권한 화면에서 체크박스를 켜세요.
```

받은 권한은 토큰 파일에 함께 적어 두고 `gtask accounts`로 볼 수 있습니다 ([여러 계정](#여러-계정)).

동의 화면이 "테스트" 상태면 refresh token이 7일 뒤 만료됩니다. 그때는 `gtask auth`를 다시 실행하거나, 동의 화면을 "프로덕션"으로 올리세요 (개인용이면 검수 없이 경고 화면만 뜹니다).

## 사용법

```sh
gtask lists                            # 할 일 목록들 (* 표시가 기본 목록)
gtask lists add 장보기                  # 새 목록

gtask list                             # 기본 목록의 안 끝낸 일 전부
gtask list today                       # 오늘까지 마감 (지난 것 포함)
gtask list week                        # 7일 안 마감 (지난 것 포함)
gtask list overdue                     # 마감이 지난 것
gtask list 12-24                       # 12/24 마감
gtask list --done                      # 끝낸 일도 함께
gtask list --all                       # 모든 목록
gtask list --list 업무 --list 개인       # 이름이나 id로 여러 목록
gtask list -q 보고서 --ids              # 끝내거나 고칠 일의 id 찾기

gtask add "보고서 쓰기" --due 금 --notes "3분기 실적"
gtask add "자료 모으기" --parent <id>    # 하위 할 일
gtask add 우유 --list 장보기

gtask show <id>
gtask update <id> --title "보고서 고치기" --notes "4분기 실적"
gtask update <id> --due 내일
gtask update <id> --due none            # 마감 지우기
gtask update <id> --notes ""            # 메모 지우기
gtask done <id> [<id> ...]              # 끝냄
gtask undone <id>                       # 되돌리기
gtask delete <id>                       # 확인 후 지움. --yes 로 건너뜀
gtask clear                             # 끝낸 일을 목록에서 숨김 (지우지는 않음)
```

### 출력

토큰을 아끼려고 한 줄에 할 일 하나만 짧게 찍습니다. 하위 할 일은 부모 아래에 들여 씁니다. `list`는 기본으로 id를 숨기고, `--ids`를 주면 줄 끝에 `#id`를 붙입니다.

```
[ ] 보고서 쓰기 ~12-04 +메모
  [ ] 자료 모으기
[ ] 세금 내기 ~11-30 지남
[x] 우유
```

- `~12-04`는 마감일입니다. 올해가 아니면 연도까지 찍습니다.
- `지남`은 마감이 지난 안 끝낸 일, `+메모`는 메모가 있는 일입니다. 메모는 `show`로 봅니다.
- 필터(`today`, `week` 등)를 주면 마감일 순, 안 주면 Google Tasks의 "내 순서"대로 찍습니다.
- `--all`이나 `--list`를 여러 번 주면 목록마다 `[목록 이름]` 줄을 먼저 찍습니다.

`update`는 준 칸(`--title`, `--notes`, `--due`)만 바꾸고 나머지는 그대로 둡니다. 끝낸 할 일도 고칠 수 있습니다. `-`로 시작하는 제목이나 메모는 `--title=-1차`처럼 `=`로 붙여 씁니다.

`add`는 `만듦: [ ] 보고서 쓰기 ~12-04 #<id>`, `update`는 `고침: [ ] 보고서 고치기 ~12-04 #<id>` 한 줄을 찍습니다. `--json`을 붙이면 만들거나 고친 할 일을 찍습니다.

`--json`을 붙이면 API 응답을 JSON 한 줄로 찍습니다. 칸은 0.1.0과 같습니다. `list`는 할 일마다 목록 이름 `_list`를 더합니다. 스크립트나 `jq`와 엮을 때만 쓰세요.

`--raw`를 붙이면 `--json`과 같은 내용을 들여쓰기 해서 찍습니다.

### 날짜 표현

| 입력 | 뜻 |
| --- | --- |
| `2026-12-24` | 그 날 |
| `12-24`, `12/24` | 올해 그 날 |
| `today`, `tomorrow`, `yesterday`, `오늘`, `내일`, `모레`, `어제` | 상대 날짜 |
| `+3` | 3일 뒤 |
| `fri`, `금`, `금요일` | 다음에 오는 그 요일 (오늘이 금요일이면 다음 주) |

Google Tasks는 마감 시각을 저장하지 않습니다. 시각을 붙여도(`내일 14:00`) 날짜만 씁니다.

### 기본 목록

`--list`(`-l`)를 안 주면 Google Tasks의 기본 목록을 씁니다. 바꾸려면 환경변수를 둡니다.

```sh
export GTASK_LIST=업무
```

### 여러 계정

Google 계정을 여러 개 등록해 두고 골라 쓸 수 있습니다.

```sh
gtask auth                      # 계정 추가 (로그인). 이름은 email의 @ 앞부분
gtask accounts                  # 로그인한 계정 목록 (* 표시가 기본 계정)
gtask accounts --set-default work  # 기본 계정 바꾸기
gtask -a work list today        # work 계정의 할 일
gtask -a work auth --logout     # work 계정만 로그아웃
export GTASK_ACCOUNT=work       # 이 셸에서 -a 없이 쓸 계정
```

- 계정 이름은 로그인한 Google 계정 email의 `@` 앞부분입니다. `1k2m3g4@gmail.com`이면 `1k2m3g4`입니다. 소문자로 쓰고, 영문, 숫자, `_ . -`가 아닌 글자는 `-`로 바꿉니다.
- 기본 계정은 `~/.config/gtask/config.json`의 `default` 칸에 둡니다. 처음 로그인한 계정이 기본 계정이 됩니다.
- `--account`(`-a`)는 명령 앞뒤 어디에 와도 됩니다. 주지 않으면 기본 계정을 씁니다. `-a default`와 `GTASK_ACCOUNT=default`도 기본 계정입니다. `default`는 계정 이름으로 쓸 수 없습니다.
- 같은 email로 다시 로그인하면 그 계정의 토큰을 고칩니다. 0.4.0 전에 `auth --account work`처럼 지은 이름도 그대로 씁니다.
- 그 이름을 다른 계정이 이미 쓰면(예: `me@gmail.com`이 `me`인데 `me@company.com`으로 로그인) 토큰을 저장하지 않고 알립니다. 그때는 `gtask auth --name me-company`처럼 이름을 직접 줍니다. 그 계정의 토큰을 덮어쓰려면 `--replace`를 줍니다. 저장하지 않을 때의 종료 코드는 3입니다 (0.5.0부터).
- `gtask auth --account <이름>`은 그 계정에 다시 로그인할 때 씁니다. 브라우저에서 다른 계정을 고르면 토큰을 저장하지 않습니다.
- 기본 계정에서 로그아웃하면 기본 표시도 지웁니다. 그 뒤에는 `-a`를 주거나 `gtask accounts --set-default <이름>`으로 기본 계정을 고릅니다.

0.4.0 전에 로그인한 기본 계정의 토큰은 `token.json`입니다. 0.4.0부터는 처음 쓸 때 토큰에 적힌 email로 이름을 정해 `token.<이름>.json`으로 옮기고 그 계정을 기본 계정으로 둡니다. 다시 로그인하지 않아도 됩니다. 토큰에 email이 없으면 API로 한 번 묻습니다. email을 알아내지 못하거나 그 이름을 다른 계정이 쓰면 `token.json`을 그대로 두고 계정 이름 `default`로 씁니다.

`gtask accounts`는 꼭 필요한 권한을 받지 않은 계정의 줄 끝에 `권한 부족: '모든 할 일 만들기, 수정, 정리, 삭제'(tasks)`를 붙입니다. `gtask accounts --json`은 계정마다 아래 칸을 줍니다.

| 칸 | 뜻 |
| --- | --- |
| `name` | 계정 이름 |
| `email` | 계정 이메일 |
| `default` | 기본 계정이면 `true` |
| `scopes` | 받은 권한 목록 (Google 토큰 응답의 `scope`) |
| `missing` | 받은 권한에서 빠진 꼭 필요한 권한. 다 받았으면 `[]` |

0.3.0 전에 로그인한 토큰에는 받은 권한이 적혀 있지 않아 `scopes`, `missing`이 없습니다. 토큰을 다음에 갱신할 때 Google이 받은 권한을 알려 주면 그때 채웁니다.

동의 화면이 "테스트" 상태면 테스트 사용자로 등록된 계정만 로그인할 수 있습니다. 새 계정을 추가하기 전에 Google Cloud Console의 **Google 인증 플랫폼 > 대상 > 테스트 사용자**에 그 계정을 먼저 등록하세요. 등록하지 않으면 `access_denied`가 뜹니다. 자세한 순서는 [gcal README](../gcal/README.md#계정을-추가하기-전에-테스트-사용자-등록)와 같습니다.

### 브라우저 없는 기계에서 로그인

토큰은 브라우저가 없는 서버에 두고, Google 로그인 화면만 다른 기계(노트북)의 브라우저로 엽니다 (0.5.0부터). Google이 로그인 끝에 브라우저를 보내는 `http://127.0.0.1:<포트>`를 `ssh -L`로 서버에 잇습니다.

```sh
# 노트북: 노트북의 8765 포트를 서버의 127.0.0.1:8765 로 잇는다
ssh -N -o ControlPath=none -L 8765:127.0.0.1:8765 <서버>
# 서버
gtask auth --no-browser --port 8765
```

서버의 `gtask`가 stdout에 찍은 `AUTH_URL` 주소를 노트북 브라우저에서 열고 동의를 마치면, 토큰을 서버의 `~/.config/gtask/`에 저장합니다. `ssh`에 ControlMaster를 쓰면 `-L` 포트를 master 프로세스가 열어 `ssh`를 끝내도 남습니다. `-o ControlPath=none`은 이것을 막습니다.

| 옵션 | 뜻 |
| --- | --- |
| `--no-browser` | 브라우저를 열지 않습니다. stdout에는 아래 두 줄만 쓰고 안내와 오류는 stderr로 보냅니다 |
| `--port <n>` | `127.0.0.1:<n>`에서 리디렉트를 기다립니다. 그 포트를 다른 프로그램이 쓰면 `AUTH_URL` 없이 바로 실패합니다. 주지 않으면 빈 포트를 고릅니다 |
| `-a, --account <이름>` | `--no-browser`와 함께 주면 저장할 계정 이름입니다 (`--name`과 같습니다). 주지 않으면 email의 `@` 앞부분입니다 |
| `--replace` | 그 이름을 다른 email의 계정이 쓰고 있어도 덮어씁니다. 같은 email이면 주지 않아도 덮어씁니다 |
| `--credentials <file>` | 처음 설정과 같습니다. OAuth 클라이언트 파일을 서버의 `~/.config/gtask/`에 복사합니다 |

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

### 업데이트

gtask는 하루에 한 번 npm에서 새 버전을 확인합니다. 확인은 백그라운드에서 하므로 명령이 느려지지 않습니다.

| `GTASK_AUTO_UPDATE` | 동작 |
| --- | --- |
| `1` | 새 버전을 백그라운드에서 설치하고, 다음 실행 때 알려 줍니다 |
| 설정 안 함, `0` | 새 버전이 있다고 알리기만 합니다 |

```sh
export GTASK_AUTO_UPDATE=1
```

메이저 버전이 바뀌는 업데이트(예: 1.x에서 2.x)는 사용법이 달라질 수 있어서 `1`이어도 알리기만 합니다. `npm link`로 소스에서 실행할 때는 확인하지 않습니다. 알림은 터미널에서 실행할 때만 stderr로 찍히므로 스크립트 출력에는 섞이지 않습니다. `gtask --version`으로 지금 버전을 볼 수 있습니다.

## 파일

| 경로 | 내용 |
| --- | --- |
| `~/.config/gtask/credentials.json` | OAuth 클라이언트 (`gtask auth --credentials`가 복사) |
| `~/.config/gtask/token.<이름>.json` | 계정마다 access token, refresh token, 이메일, 받은 권한(`scopes`) |
| `~/.config/gtask/config.json` | 기본 계정 이름 (`default` 칸) |
| `~/.config/gtask/token.json` | 0.4.0 전의 기본 계정 토큰. 처음 쓸 때 `token.<이름>.json`으로 옮깁니다 |
| `~/.config/gtask/update.json` | 마지막 업데이트 확인 시각과 최신 버전 |

`XDG_CONFIG_HOME`이 있으면 그 아래 `gtask/`를 씁니다. `gtask auth --logout`은 그 계정의 토큰만 지웁니다.

## 개인정보

받는 권한과 데이터 처리는 [개인정보처리방침](../../PRIVACY.md)에 있습니다.

## 개발

```sh
npm test
```

```
bin/gtask.js      인자 해석, 명령 분기
src/commands.js   명령 구현, 출력, 하위 할 일 정렬
src/dates.js      날짜 해석, 마감 필터
src/scopes.js     받는 권한
src/auth.js       OAuth (루프백 + PKCE), 토큰 저장과 갱신, 받은 권한 확인 (cli/shared/google-auth.js 의 복사본)
src/account.js    예전 토큰의 계정 email 묻기
src/api.js        Tasks API v1 호출
src/update.js     새 버전 확인과 자동 업데이트 (cli/shared 복사본)
```
