# gcal

Google Calendar를 터미널에서 읽고 쓰는 CLI. Node 20 이상만 있으면 되고 외부 패키지는 쓰지 않습니다.

## 설치

```sh
npm install -g @dstack-cli/gcal
```

소스에서 바로 쓰려면 `cli/gcal`에서 `npm link`를 실행합니다.

## 처음 설정

Google API를 부르려면 내 OAuth 클라이언트가 하나 필요합니다. 한 번만 하면 됩니다.

1. [Google Cloud Console](https://console.cloud.google.com/)에서 프로젝트를 하나 만들거나 고른다.
2. **API 및 서비스 > 라이브러리**에서 `Google Calendar API`를 사용 설정한다.
3. **OAuth 동의 화면**을 만든다. 사용자 유형은 `외부`, 테스트 사용자에 내 Google 계정을 넣는다.
4. **사용자 인증 정보 > 사용자 인증 정보 만들기 > OAuth 클라이언트 ID**에서 애플리케이션 유형을 `데스크톱 앱`으로 만들고 JSON을 내려받는다.
5. 로그인한다.

```sh
gcal auth --credentials ~/Downloads/client_secret_XXXX.json
```

브라우저가 열리고, 로그인을 마치면 토큰이 `~/.config/gcal/token.<이름>.json`에 저장됩니다 (권한 600). 이름은 로그인한 계정 email의 `@` 앞부분이고, 처음 로그인한 계정이 기본 계정입니다 ([여러 계정](#여러-계정)). 이후로는 자동으로 갱신됩니다.

권한은 `https://www.googleapis.com/auth/calendar`(캘린더 읽고 쓰기)와, 계정 목록에 이메일을 보여 주려고 `openid email`을 받습니다. 권한 화면에서는 권한마다 체크박스가 나옵니다. `'Google Calendar를 사용하여 액세스할 수 있는 모든 캘린더 보기, 수정, 공유, 영구 삭제'(calendar)` 체크박스를 꼭 켜세요. 끄고 로그인하면 `gcal auth`는 토큰을 저장하지 않고 아래처럼 알린 뒤 1로 끝납니다. 그 계정에 전에 저장한 토큰이 있으면 그대로 둡니다.

```
gcal: 'Google Calendar를 사용하여 액세스할 수 있는 모든 캘린더 보기, 수정, 공유, 영구 삭제'(calendar) 권한을 받지 않아 로그인 토큰을 저장하지 않았습니다.
권한 화면에서 'Google Calendar를 사용하여 액세스할 수 있는 모든 캘린더 보기, 수정, 공유, 영구 삭제'(calendar) 체크박스를 켜고 `gcal auth --account work` 로 다시 로그인하세요.
```

0.5.0 전에 체크박스를 끄고 로그인한 계정은 명령이 아래처럼 알려 줍니다.

```
gcal: 이 계정은 'Google Calendar를 사용하여 액세스할 수 있는 모든 캘린더 보기, 수정, 공유, 영구 삭제'(calendar) 권한을 받지 않았습니다. `gcal auth --logout --account work` 뒤 `gcal auth --account work` 로 다시 로그인해 권한 화면에서 체크박스를 켜세요.
```

받은 권한은 토큰 파일에 함께 적어 두고 `gcal accounts`로 볼 수 있습니다 ([여러 계정](#여러-계정)).

동의 화면이 "테스트" 상태면 refresh token이 7일 뒤 만료됩니다. 그때는 `gcal auth`를 다시 실행하거나, 동의 화면을 "프로덕션"으로 올리세요 (개인용이면 검수 없이 경고 화면만 뜹니다).

## 사용법

```sh
gcal calendars                         # 캘린더 목록 (* 표시가 기본 캘린더)

gcal list                              # 오늘
gcal list tomorrow                     # 내일
gcal list week                         # 오늘부터 7일
gcal list 2026-12-24 --days 3          # 12/24부터 3일
gcal list --from 12-01 --to 12-31 -q 회의
gcal list week --all                   # 보이는 캘린더 전부
gcal list --cal 업무 --cal 개인         # 이름이나 id로 여러 캘린더
gcal list week -q 회의 --ids           # 고치거나 지울 일정의 id 찾기

gcal add "팀 회의" --start "내일 14:00" --duration 30m --location 3층
gcal add "점심" --start 12:00 --end 13:00
gcal add "휴가" --start 2026-12-24 --end 2026-12-26   # 종일, 26일 포함

gcal show <id>
gcal update <id> --start "모레 15:00"    # 길이는 그대로 두고 옮긴다
gcal update <id> --title "주간 회의" --desc "안건: ..."
gcal delete <id>                        # 확인 후 지움. --yes 로 건너뜀
```

### 출력

토큰을 아끼려고 한 줄에 일정 하나만 짧게 찍습니다. `list`는 기본으로 id를 숨기고, `--ids`를 주면 줄 끝에 `#id`를 붙입니다.

```
2026-12-24 목
14:00-15:00 팀 회의 @3층
종일 ~12-26 휴가
```

`add`, `update`는 `만듦: 2026-12-24 14:00-15:00 팀 회의 @3층 #<id>` 한 줄을 찍습니다.

`--json`을 붙이면 API 응답을 JSON 한 줄로 찍습니다. 칸은 0.3.1과 같습니다. `list`는 일정마다 캘린더 이름 `_cal`과 캘린더 id `_calId`를 더합니다. 일정 하나에 수백 토큰이 들 만큼 크니 스크립트나 `jq`와 엮을 때만 쓰세요.

`--raw`를 붙이면 `--json`과 같은 내용을 들여쓰기 해서 찍습니다.

### 시각 표현

| 입력 | 뜻 |
| --- | --- |
| `2026-12-24 14:00`, `2026-12-24T14:00` | 그 날 그 시각 |
| `12-24 14:00` | 올해 12/24 |
| `14:00` | 오늘 |
| `today`, `tomorrow`, `yesterday`, `오늘`, `내일`, `모레`, `어제` (+ 시각) | 상대 날짜 |
| `+3 10:00` | 3일 뒤 |
| 날짜만 (`2026-12-24`) | 종일 일정 |

길이는 `30m`, `1h`, `1h30m`, `2d`.

`--end`에 시각만 주면 시작한 날 기준으로 읽습니다. 끝을 안 주면 시각 일정은 1시간, 종일 일정은 하루입니다.

### 기본 캘린더

`--cal`을 안 주면 `primary`를 씁니다. 바꾸려면 환경변수를 둡니다.

```sh
export GCAL_CALENDAR=업무
```

### 여러 계정

Google 계정을 여러 개 등록해 두고 골라 쓸 수 있습니다.

```sh
gcal auth                       # 계정 추가 (로그인). 이름은 email의 @ 앞부분
gcal accounts                   # 로그인한 계정 목록 (* 표시가 기본 계정)
gcal accounts --set-default work  # 기본 계정 바꾸기
gcal -a work list week          # work 계정의 일정
gcal -a work auth --logout      # work 계정만 로그아웃
export GCAL_ACCOUNT=work        # 이 셸에서 -a 없이 쓸 계정
```

- 계정 이름은 로그인한 Google 계정 email의 `@` 앞부분입니다. `1k2m3g4@gmail.com`이면 `1k2m3g4`입니다. 소문자로 쓰고, 영문, 숫자, `_ . -`가 아닌 글자는 `-`로 바꿉니다.
- 기본 계정은 `~/.config/gcal/config.json`의 `default` 칸에 둡니다. 처음 로그인한 계정이 기본 계정이 됩니다.
- `--account`(`-a`)는 명령 앞뒤 어디에 와도 됩니다. 주지 않으면 기본 계정을 씁니다. `-a default`와 `GCAL_ACCOUNT=default`도 기본 계정입니다. `default`는 계정 이름으로 쓸 수 없습니다.
- 같은 email로 다시 로그인하면 그 계정의 토큰을 고칩니다. 0.6.0 전에 `auth --account work`처럼 지은 이름도 그대로 씁니다.
- 그 이름을 다른 계정이 이미 쓰면(예: `me@gmail.com`이 `me`인데 `me@company.com`으로 로그인) 토큰을 저장하지 않고 알립니다. 그때는 `gcal auth --name me-company`처럼 이름을 직접 줍니다. 그 계정의 토큰을 덮어쓰려면 `--replace`를 줍니다. 저장하지 않을 때의 종료 코드는 3입니다 (0.7.0부터).
- `gcal auth --account <이름>`은 그 계정에 다시 로그인할 때 씁니다. 브라우저에서 다른 계정을 고르면 토큰을 저장하지 않습니다.
- 기본 계정에서 로그아웃하면 기본 표시도 지웁니다. 그 뒤에는 `-a`를 주거나 `gcal accounts --set-default <이름>`으로 기본 계정을 고릅니다.

0.6.0 전에 로그인한 기본 계정의 토큰은 `token.json`입니다. 0.6.0부터는 처음 쓸 때 토큰에 적힌 email로 이름을 정해 `token.<이름>.json`으로 옮기고 그 계정을 기본 계정으로 둡니다. 다시 로그인하지 않아도 됩니다. 토큰에 email이 없으면 API로 한 번 묻습니다. email을 알아내지 못하거나 그 이름을 다른 계정이 쓰면 `token.json`을 그대로 두고 계정 이름 `default`로 씁니다.

`gcal accounts`는 꼭 필요한 권한을 받지 않은 계정의 줄 끝에 `권한 부족: '…'(calendar)`를 붙입니다. `gcal accounts --json`은 계정마다 아래 칸을 줍니다.

| 칸 | 뜻 |
| --- | --- |
| `name` | 계정 이름 |
| `email` | 계정 이메일 |
| `default` | 기본 계정이면 `true` |
| `scopes` | 받은 권한 목록 (Google 토큰 응답의 `scope`) |
| `missing` | 받은 권한에서 빠진 꼭 필요한 권한. 다 받았으면 `[]` |

0.5.0 전에 로그인한 토큰에는 받은 권한이 적혀 있지 않아 `scopes`, `missing`이 없습니다. 토큰을 다음에 갱신할 때 Google이 받은 권한을 알려 주면 그때 채웁니다.

#### 계정을 추가하기 전에: 테스트 사용자 등록

OAuth 클라이언트(`credentials.json`)는 모든 계정이 함께 씁니다. 동의 화면이 "테스트" 상태면 테스트 사용자로 등록된 계정만 로그인할 수 있으므로, 새 계정을 추가하기 전에 먼저 등록합니다. 등록하지 않으면 로그인할 때 `access_denied` (액세스 차단됨) 가 뜹니다.

1. [Google Cloud Console](https://console.cloud.google.com/)에서 OAuth 클라이언트를 만든 프로젝트를 고른다.
2. **Google 인증 플랫폼 > 대상**으로 간다.
3. **테스트 사용자 > Add users**에 추가할 Google 계정 이메일을 넣고 저장한다.
4. `gcal auth`로 로그인한다. 브라우저에서 방금 등록한 계정을 고른다.

테스트 사용자는 프로젝트마다 100명까지 등록할 수 있습니다. 테스트 상태에서는 계정마다 7일 뒤 로그인이 풀리므로 그때 `gcal auth --account <이름>`을 다시 실행합니다.

`access_denied`가 계속 뜨면 `credentials.json`이 테스트 사용자를 등록한 프로젝트의 클라이언트인지 확인하세요. 다른 프로젝트의 클라이언트라면 `gcal auth --credentials <그 프로젝트의 client_secret.json> --account <이름>`으로 다시 로그인합니다.

### 브라우저 없는 기계에서 로그인

토큰은 브라우저가 없는 서버에 두고, Google 로그인 화면만 다른 기계(노트북)의 브라우저로 엽니다 (0.7.0부터). Google이 로그인 끝에 브라우저를 보내는 `http://127.0.0.1:<포트>`를 `ssh -L`로 서버에 잇습니다.

```sh
# 노트북: 노트북의 8765 포트를 서버의 127.0.0.1:8765 로 잇는다
ssh -N -o ControlPath=none -L 8765:127.0.0.1:8765 <서버>
# 서버
gcal auth --no-browser --port 8765
```

서버의 `gcal`가 stdout에 찍은 `AUTH_URL` 주소를 노트북 브라우저에서 열고 동의를 마치면, 토큰을 서버의 `~/.config/gcal/`에 저장합니다. `ssh`에 ControlMaster를 쓰면 `-L` 포트를 master 프로세스가 열어 `ssh`를 끝내도 남습니다. `-o ControlPath=none`은 이것을 막습니다.

| 옵션 | 뜻 |
| --- | --- |
| `--no-browser` | 브라우저를 열지 않습니다. stdout에는 아래 두 줄만 쓰고 안내와 오류는 stderr로 보냅니다 |
| `--port <n>` | `127.0.0.1:<n>`에서 리디렉트를 기다립니다. 그 포트를 다른 프로그램이 쓰면 `AUTH_URL` 없이 바로 실패합니다. 주지 않으면 빈 포트를 고릅니다 |
| `-a, --account <이름>` | `--no-browser`와 함께 주면 저장할 계정 이름입니다 (`--name`과 같습니다). 주지 않으면 email의 `@` 앞부분입니다 |
| `--replace` | 그 이름을 다른 email의 계정이 쓰고 있어도 덮어씁니다. 같은 email이면 주지 않아도 덮어씁니다 |
| `--credentials <file>` | 처음 설정과 같습니다. OAuth 클라이언트 파일을 서버의 `~/.config/gcal/`에 복사합니다 |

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

gcal은 하루에 한 번 npm에서 새 버전을 확인합니다. 확인은 백그라운드에서 하므로 명령이 느려지지 않습니다.

| `GCAL_AUTO_UPDATE` | 동작 |
| --- | --- |
| `1` | 새 버전을 백그라운드에서 설치하고, 다음 실행 때 알려 줍니다 |
| 설정 안 함, `0` | 새 버전이 있다고 알리기만 합니다 |

```sh
export GCAL_AUTO_UPDATE=1
```

메이저 버전이 바뀌는 업데이트(예: 1.x에서 2.x)는 사용법이 달라질 수 있어서 `1`이어도 알리기만 합니다. `npm link`로 소스에서 실행할 때는 확인하지 않습니다. 알림은 터미널에서 실행할 때만 stderr로 찍히므로 스크립트 출력에는 섞이지 않습니다. `gcal --version`으로 지금 버전을 볼 수 있습니다.

## 파일

| 경로 | 내용 |
| --- | --- |
| `~/.config/gcal/credentials.json` | OAuth 클라이언트 (`gcal auth --credentials`가 복사) |
| `~/.config/gcal/token.<이름>.json` | 계정마다 access token, refresh token, 이메일, 받은 권한(`scopes`) |
| `~/.config/gcal/config.json` | 기본 계정 이름 (`default` 칸) |
| `~/.config/gcal/token.json` | 0.6.0 전의 기본 계정 토큰. 처음 쓸 때 `token.<이름>.json`으로 옮깁니다 |
| `~/.config/gcal/update.json` | 마지막 업데이트 확인 시각과 최신 버전 |

`XDG_CONFIG_HOME`이 있으면 그 아래 `gcal/`을 씁니다. `gcal auth --logout`은 그 계정의 토큰만 지웁니다.

## 개인정보

받는 권한과 데이터 처리는 [개인정보처리방침](../../PRIVACY.md)에 있습니다.

## 개발

```sh
npm test
```

```
bin/gcal.js       인자 해석, 명령 분기
src/commands.js   명령 구현, 출력, 시작/끝 계산
src/time.js       시각, 길이, 조회 범위 해석
src/scopes.js     받는 권한
src/auth.js       OAuth (루프백 + PKCE), 토큰 저장과 갱신, 받은 권한 확인 (cli/shared/google-auth.js 의 복사본)
src/account.js    예전 토큰의 계정 email 묻기
src/api.js        Calendar API v3 호출
src/update.js     새 버전 확인과 자동 업데이트 (cli/shared 복사본)
```
