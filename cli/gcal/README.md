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

브라우저가 열리고, 로그인을 마치면 토큰이 `~/.config/gcal/token.json`에 저장됩니다 (권한 600). 이후로는 자동으로 갱신됩니다.

권한은 `https://www.googleapis.com/auth/calendar`(캘린더 읽고 쓰기)만 받습니다. 권한 화면에서는 권한마다 체크박스가 나옵니다. `'Google Calendar를 사용하여 액세스할 수 있는 모든 캘린더 보기, 수정, 공유, 영구 삭제'(calendar)` 체크박스를 꼭 켜세요. 끄고 로그인하면 `gcal auth`는 토큰을 저장하지 않고 아래처럼 알린 뒤 1로 끝납니다. 그 계정에 전에 저장한 토큰이 있으면 그대로 둡니다.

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

Google 계정을 여러 개 등록해 두고 골라 쓸 수 있습니다. 계정 이름은 마음대로 정하면 되고, 처음 `auth`하는 이름이면 새 계정으로 추가됩니다.

```sh
gcal auth --account work        # work 계정으로 로그인 (추가)
gcal accounts                   # 로그인한 계정 목록 (* 표시가 지금 쓰는 계정)
gcal -a work list week          # work 계정의 일정
gcal -a work auth --logout      # work 계정만 로그아웃
export GCAL_ACCOUNT=work        # 기본으로 쓸 계정 바꾸기
```

`--account`(`-a`)는 명령 앞뒤 어디에 와도 됩니다. 아무것도 주지 않으면 `default` 계정을 씁니다.

`gcal accounts`는 꼭 필요한 권한을 받지 않은 계정의 줄 끝에 `권한 부족: '…'(calendar)`를 붙입니다. `gcal accounts --json`은 계정마다 아래 칸을 줍니다.

| 칸 | 뜻 |
| --- | --- |
| `name` | 계정 이름 |
| `email` | 계정 이메일 |
| `scopes` | 받은 권한 목록 (Google 토큰 응답의 `scope`) |
| `missing` | 받은 권한에서 빠진 꼭 필요한 권한. 다 받았으면 `[]` |

0.5.0 전에 로그인한 토큰에는 받은 권한이 적혀 있지 않아 `scopes`, `missing`이 없습니다. 토큰을 다음에 갱신할 때 Google이 받은 권한을 알려 주면 그때 채웁니다.

#### 계정을 추가하기 전에: 테스트 사용자 등록

OAuth 클라이언트(`credentials.json`)는 모든 계정이 함께 씁니다. 동의 화면이 "테스트" 상태면 테스트 사용자로 등록된 계정만 로그인할 수 있으므로, 새 계정을 추가하기 전에 먼저 등록합니다. 등록하지 않으면 로그인할 때 `access_denied` (액세스 차단됨) 가 뜹니다.

1. [Google Cloud Console](https://console.cloud.google.com/)에서 OAuth 클라이언트를 만든 프로젝트를 고른다.
2. **Google 인증 플랫폼 > 대상**으로 간다.
3. **테스트 사용자 > Add users**에 추가할 Google 계정 이메일을 넣고 저장한다.
4. `gcal auth --account <이름>`으로 로그인한다. 브라우저에서 방금 등록한 계정을 고른다.

테스트 사용자는 프로젝트마다 100명까지 등록할 수 있습니다. 테스트 상태에서는 계정마다 7일 뒤 로그인이 풀리므로 그때 `gcal auth --account <이름>`을 다시 실행합니다.

`access_denied`가 계속 뜨면 `credentials.json`이 테스트 사용자를 등록한 프로젝트의 클라이언트인지 확인하세요. 다른 프로젝트의 클라이언트라면 `gcal auth --credentials <그 프로젝트의 client_secret.json> --account <이름>`으로 다시 로그인합니다.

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
| `~/.config/gcal/token.json` | `default` 계정의 access token, refresh token, 이메일, 받은 권한(`scopes`) |
| `~/.config/gcal/token.<이름>.json` | 다른 계정의 토큰 |
| `~/.config/gcal/update.json` | 마지막 업데이트 확인 시각과 최신 버전 |

`XDG_CONFIG_HOME`이 있으면 그 아래 `gcal/`을 씁니다. `gcal auth --logout`은 그 계정의 토큰만 지웁니다.

## 개발

```sh
npm test
```

```
bin/gcal.js       인자 해석, 명령 분기
src/commands.js   명령 구현, 출력, 시작/끝 계산
src/time.js       시각, 길이, 조회 범위 해석
src/auth.js       OAuth (루프백 + PKCE), 토큰 저장과 갱신
src/api.js        Calendar API v3 호출
```
