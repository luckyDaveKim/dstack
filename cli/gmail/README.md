# gmail

Gmail 메일을 터미널에서 읽고, 보내고, 라벨과 읽음 표시를 바꾸는 CLI. 메일을 영구 삭제하지는 못합니다 (휴지통으로 옮기기까지). Node 20 이상만 있으면 되고 외부 패키지는 쓰지 않습니다.

## 설치

```sh
npm install -g @dstack-cli/gmail
```

소스에서 바로 쓰려면 `cli/gmail`에서 `npm link`를 실행합니다.

## 처음 설정

Google API를 부르려면 내 OAuth 클라이언트가 하나 필요합니다. 한 번만 하면 됩니다.

### gcal을 이미 쓰고 있다면

gcal과 같은 OAuth 클라이언트를 쓸 수 있습니다.

1. [Google Cloud Console](https://console.cloud.google.com/)에서 gcal 클라이언트를 만든 프로젝트를 고른다.
2. **API 및 서비스 > 라이브러리**에서 `Gmail API`를 사용 설정한다.
3. 로그인한다.

```sh
gmail auth --credentials ~/.config/gcal/credentials.json
```

### 처음부터

1. [Google Cloud Console](https://console.cloud.google.com/)에서 프로젝트를 하나 만들거나 고른다.
2. **API 및 서비스 > 라이브러리**에서 `Gmail API`를 사용 설정한다.
3. **OAuth 동의 화면**을 만든다. 사용자 유형은 `외부`, 테스트 사용자에 내 Google 계정을 넣는다.
4. **사용자 인증 정보 > 사용자 인증 정보 만들기 > OAuth 클라이언트 ID**에서 애플리케이션 유형을 `데스크톱 앱`으로 만들고 JSON을 내려받는다.
5. 로그인한다.

```sh
gmail auth --credentials ~/Downloads/client_secret_XXXX.json
```

브라우저가 열리고, 로그인을 마치면 토큰이 `~/.config/gmail/token.<이름>.json`에 저장됩니다 (권한 600). 이름은 로그인한 계정 email의 `@` 앞부분이고, 처음 로그인한 계정이 기본 계정입니다 ([여러 계정](#여러-계정)). 이후로는 자동으로 갱신됩니다.

권한은 `gmail.modify`(메일 읽기, 라벨, 읽음 표시, 보관, 휴지통, 임시 보관함, 보내기. 영구 삭제는 못 함)만 받습니다. Google이 "제한된 범위"로 분류하는 권한이라 로그인할 때 "Google에서 확인하지 않은 앱" 경고가 뜹니다. 내가 만든 클라이언트라면 **고급 > (앱 이름)(으)로 이동**을 눌러 진행합니다.

권한 화면에서는 권한마다 체크박스가 나옵니다. `'Gmail 이메일 읽기, 작성, 보내기'(gmail.modify)` 체크박스를 꼭 켜세요. 끄고 로그인하면 `gmail auth`는 토큰을 저장하지 않고 아래처럼 알린 뒤 1로 끝납니다. 그 계정에 전에 저장한 토큰이 있으면 그대로 둡니다.

```
gmail: 'Gmail 이메일 읽기, 작성, 보내기'(gmail.modify) 권한을 받지 않아 로그인 토큰을 저장하지 않았습니다.
권한 화면에서 'Gmail 이메일 읽기, 작성, 보내기'(gmail.modify) 체크박스를 켜고 `gmail auth --account work` 로 다시 로그인하세요.
```

0.4.0 전에 로그인한 계정은 `gmail.readonly`만 받아서 읽기만 됩니다. `list`, `show`, `labels`는 그대로 돌고, 쓰기 명령은 아래처럼 알린 뒤 1로 끝납니다. 받은 권한이 토큰에 적혀 있으면 API를 부르기 전에, 적혀 있지 않으면 API가 권한 부족(403)을 줄 때 알립니다.

```
gmail: 쓰기 권한이 없습니다. `gmail auth --logout --account work` 뒤 `gmail auth --account work` 로 다시 로그인하세요. 권한 화면에서 'Gmail 이메일 읽기, 작성, 보내기'(gmail.modify) 체크박스를 켜세요.
```

받은 권한은 토큰 파일에 함께 적어 두고 `gmail accounts`로 볼 수 있습니다 ([여러 계정](#여러-계정)).

동의 화면이 "테스트" 상태면 refresh token이 7일 뒤 만료됩니다. 그때는 `gmail auth`를 다시 실행하세요.

## 사용법

```sh
gmail list                              # 최신 메일 20통 (스팸, 휴지통 제외)
gmail list -n 50                        # 50통
gmail list is:unread                    # 안 읽은 메일
gmail list "from:boss@example.com subject:보고"
gmail list -q "after:2026/12/01 has:attachment"
gmail list in:inbox --ids               # 본문을 볼 메일의 id 찾기
gmail list -l INBOX                     # 받은편지함 라벨의 메일만
gmail list -l 프로젝트                  # 내가 만든 라벨 (이름이나 id)
gmail list --since 7d                   # 최근 7일 동안 받은 메일
gmail list --since 2026-12-01 --body    # 12월 1일 0시 이후, 본문까지

gmail show <id>                         # 메일 한 통 본문
gmail labels                            # 라벨 목록 (시스템 라벨과 내가 만든 라벨)
```

### 쓰기

```sh
# 보내기. --yes 가 없으면 미리 보기만 하고 보내지 않습니다
echo "내일 회의는 10시입니다." | gmail send --to '홍길동 <hong@example.com>' --subject 회의 --yes
gmail send --to a@example.com --cc b@example.com --subject 보고 --yes < 본문.txt

# 임시 보관함
gmail draft create --to a@example.com --subject 초안 < 본문.txt   # 임시 보관함에 넣고 초안 id를 찍음
gmail draft send <초안 id>              # 미리 보기만
gmail draft send <초안 id> --yes        # 보내기

gmail label add <id> 프로젝트           # 라벨 붙이기 (이름이나 id, 이미 있는 라벨만)
gmail label remove <id> 프로젝트        # 라벨 떼기
gmail read <id>                         # 읽음으로 표시
gmail unread <id>                       # 안 읽음으로 표시
gmail archive <id>                      # 보관 (받은편지함에서 빼기)
gmail trash <id>                        # 휴지통으로 옮기기 (영구 삭제 아님)
```

| 옵션 | 뜻 |
| --- | --- |
| `--to <주소>`, `--cc <주소>` | 받는 사람, 참조. 여러 번 주거나 쉼표로 나눕니다. 이름을 붙이려면 `'홍길동 <hong@example.com>'` |
| `-s, --subject <제목>` | 제목 |
| `-y, --yes` | 정말 보내기 (`send`, `draft send`) |
| `--dry-run` | 보내거나 바꾸지 않고 할 일만 찍습니다. 모든 쓰기 명령에 쓸 수 있습니다. `--yes`와 함께 줘도 보내지 않습니다 |

- 본문은 표준 입력으로만 받습니다. 긴 인자를 받으면 죽는 환경이 있어서입니다. 표준 입력이 터미널이면 기다리지 않고 오류로 끝나니, 본문이 없으면 `< /dev/null`을 붙이세요.
- 제목, 본문, 한글 이름은 UTF-8로 보냅니다 (머리글은 RFC 2047, 본문은 `text/plain; charset=UTF-8`). 보내는 사람(`From`)은 로그인한 계정입니다.
- `<id>`는 `gmail list --ids`의 `#id`입니다. 앞의 `#`은 붙여도 됩니다. `draft send`의 id는 `draft create`가 찍은 초안 id입니다.
- 0.3.0까지 `gmail read <id>`는 `show`와 같았습니다. 0.4.0부터는 읽음 표시입니다.
- `--json`을 붙이면 결과를 JSON 한 줄로 찍습니다. `send`, `draft send`는 `sent`, `id`, `threadId`, `draft create`는 `created`, `draftId`, `id`, `threadId`, 라벨을 바꾸는 명령은 `changed`, `id`, `labels`, `trash`는 `trashed`, `id`, `labels`. 미리 보기와 `--dry-run`은 `sent: false`(또는 `created`, `changed`, `trashed`가 `false`)와 `dryRun`, 보낼 내용을 줍니다.

검색어는 Gmail 검색창에 쓰는 것과 같습니다 (`is:unread`, `in:inbox`, `from:`, `to:`, `subject:`, `after:2026/12/01`, `before:`, `newer_than:7d`, `has:attachment`, `label:` 등). 위치 인자와 `-q`를 함께 주면 둘을 이어 붙여 검색합니다.

### list 옵션

| 옵션 | 뜻 |
| --- | --- |
| `-n, --max <개수>` | 최대 몇 통 (기본 20) |
| `-i, --ids` | 줄 끝에 `#id` 붙이기 |
| `-l, --label <라벨>` | 이 라벨의 메일만. 라벨 이름이나 id (`INBOX`, `SENT`, 내가 만든 라벨). 안 주거나 `all`이면 라벨로 거르지 않습니다 (스팸, 휴지통을 뺀 전부) |
| `--since <시각>` | 이 시각 이후에 받은 메일만 |
| `--body` | 본문까지 함께. 글자 출력은 줄마다 아래에 본문을 찍습니다 |

`-l`을 주지 않으면 0.1.0과 같이 스팸과 휴지통만 뺀 전부를 보여 줍니다. 기본값을 `INBOX`로 하면 `gmail list`의 결과가 줄고 `gmail list in:sent`가 비어서, 지금 쓰는 사람의 사용법이 바뀌지 않게 이렇게 정했습니다.

`-l`에 줄 라벨 이름은 `gmail labels`로 봅니다.

`--since`가 받는 모양:

| 모양 | 뜻 |
| --- | --- |
| `2026-12-01` | 그 날 0시 (로컬) |
| `2026-12-01T09:00` | 로컬 시각. 시간대를 붙이면(`+09:00`, `Z`) 그 시간대 |
| `2026-12-01T00:00:00Z` | 시간대가 붙은 ISO 시각 |
| `1764547200000` | Unix 밀리초 |
| `30m`, `12h`, `7d` | 지금부터 30분, 12시간, 7일 전 |

`--since`는 검색어에 `after:<초>`를 붙여 찾고, 받아 온 뒤 받은 시각(`internalDate`)으로 한 번 더 거릅니다. `-n`보다 많이 받지는 않으니 많이 모을 때는 `-n`을 크게 주세요.

### labels

시스템 라벨(`INBOX`, `SENT` 등)과 내가 만든 라벨을 모두 보여 줍니다. 글자 출력은 두 줄이고 이름만 찍습니다. 이름은 `list -l`, `label add`에 그대로 씁니다.

```
시스템: CATEGORY_PERSONAL, DRAFT, IMPORTANT, INBOX, SENT, SPAM, STARRED, TRASH, UNREAD
내 라벨: 가족, 회사/보고
```

`--json`을 붙이면 라벨마다 아래 칸을 JSON 배열 한 줄로 줍니다. 시스템 라벨이 먼저, 내가 만든 라벨이 뒤에 오고, 각각 이름순입니다. `--raw`는 API 응답의 라벨을 그대로 줍니다.

| 칸 | 뜻 |
| --- | --- |
| `id` | 라벨 id. 시스템 라벨은 `INBOX`처럼 이름과 같고, 내가 만든 라벨은 `Label_7` 같은 값 |
| `name` | 라벨 이름. 하위 라벨은 `회사/보고`처럼 `/`로 이어진 이름 |
| `type` | `system` 또는 `user`(내가 만든 라벨) |

```sh
gmail labels --json
gmail -a work labels --json     # work 계정의 라벨
```

라벨 목록은 읽기 권한(`gmail.readonly`)만으로 받습니다. 0.4.0 전에 로그인한 계정도 됩니다.

### 출력

토큰을 아끼려고 한 줄에 메일 하나만 짧게 찍습니다. 최신 메일이 위에 옵니다. `list`는 기본으로 id를 숨기고, `--ids`를 주면 줄 끝에 `#id`를 붙입니다.

```
12-02 09:12 홍길동: 회의 안건 안읽음
12-01 18:40 GitHub: [dstack] PR #12 merged
2025-12-30 10:00 noreply@example.com: 연말 안내
```

- 앞의 날짜와 시각은 메일을 받은 때입니다. 올해가 아니면 연도까지 찍습니다.
- 보낸 사람은 이름이 있으면 이름, 없으면 이메일입니다.
- `안읽음`은 안 읽은 메일입니다. `show`로 열어도 읽음으로 바뀌지 않습니다. 읽음으로 바꾸려면 `gmail read <id>`.

`show`는 머리글 몇 줄과 빈 줄 뒤에 본문을 찍습니다. 본문은 일반 글자(text/plain) 파트를 쓰고, 없으면 HTML 파트를 글자로 바꿔 찍습니다. 첨부 파일은 이름과 크기만 보여 줍니다.

```
회의 안건
보낸 사람: "홍길동" <hong@example.com>
받는 사람: me@example.com
날짜: 12-02 09:12 안읽음
첨부: 안건.pdf (120KB)
#18c2f0a1b2c3d4e5

내일 회의 안건 보내 드립니다.
```

`--json`을 붙이면 JSON 한 줄로 찍습니다.

- `list`: `id`, `threadId`, `date`, `from`, `subject`, `snippet`, `unread`
- `list --body`: 위 필드에 `to`, `cc`, `text`(본문)
- `show`: `list` 필드(`snippet` 빼고)에 `to`, `cc`, `labels`, `attachments`(`filename`, `mimeType`, `size`), `body`, `text`. `body`와 `text`는 같은 본문입니다 (`body`는 0.1.0부터 있던 칸)

`date`는 받은 시각을 로컬 시간대 RFC3339 문자열로 찍습니다. `from`, `to`, `cc`는 메일 머리글 그대로입니다. `unread`는 안 읽은 메일에만 `true`로 붙습니다.

본문(`text`)은 text/plain 파트를 먼저 쓰고, 없으면 HTML 파트를 글자로 바꿉니다.

### 다른 프로그램이 메일을 모을 때

```sh
gmail list --since <시각> --body --json -n 500
```

메일마다 바뀌지 않는 `id`, 받은 시각 `date`, 보낸 사람 `from`, 받는 사람 `to`, 제목 `subject`, 본문 `text`를 JSON 배열 한 줄로 줍니다. 마지막으로 모은 시각을 `--since`에 넣으면 그 뒤에 받은 메일만 옵니다. `-l`을 주지 않으면 받은편지함 밖의 메일(보낸 메일 등)도 옵니다. 받은편지함만 원하면 `-l INBOX`를 더합니다. `gmail show <id> --json`도 같은 칸을 줍니다.

`--raw`를 붙이면 API 응답을 그대로 찍습니다. `list`는 머리글만 받은 응답(`format=metadata`, `--body`면 `format=full`), `show`는 본문이 base64로 든 전체 응답(`format=full`)입니다. 다른 필드가 꼭 필요할 때만 쓰세요.

### 여러 계정

Google 계정을 여러 개 등록해 두고 골라 쓸 수 있습니다.

```sh
gmail auth                      # 계정 추가 (로그인). 이름은 email의 @ 앞부분
gmail accounts                  # 로그인한 계정 목록 (* 표시가 기본 계정)
gmail accounts --set-default work  # 기본 계정 바꾸기
gmail -a work list is:unread    # work 계정의 안 읽은 메일
gmail -a work auth --logout     # work 계정만 로그아웃
export GMAIL_ACCOUNT=work       # 이 셸에서 -a 없이 쓸 계정
```

- 계정 이름은 로그인한 Google 계정 email의 `@` 앞부분입니다. `1k2m3g4@gmail.com`이면 `1k2m3g4`입니다. 소문자로 쓰고, 영문, 숫자, `_ . -`가 아닌 글자는 `-`로 바꿉니다.
- 기본 계정은 `~/.config/gmail/config.json`의 `default` 칸에 둡니다. 처음 로그인한 계정이 기본 계정이 됩니다.
- `--account`(`-a`)는 명령 앞뒤 어디에 와도 됩니다. 주지 않으면 기본 계정을 씁니다. `-a default`와 `GMAIL_ACCOUNT=default`도 기본 계정입니다. `default`는 계정 이름으로 쓸 수 없습니다.
- 같은 email로 다시 로그인하면 그 계정의 토큰을 고칩니다. 0.6.0 전에 `auth --account work`처럼 지은 이름도 그대로 씁니다.
- 그 이름을 다른 계정이 이미 쓰면(예: `me@gmail.com`이 `me`인데 `me@company.com`으로 로그인) 토큰을 저장하지 않고 알립니다. 그때는 `gmail auth --name me-company`처럼 이름을 직접 줍니다. 그 계정의 토큰을 덮어쓰려면 `--replace`를 줍니다. 저장하지 않을 때의 종료 코드는 3입니다 (0.7.0부터).
- `gmail auth --account <이름>`은 그 계정에 다시 로그인할 때 씁니다. 브라우저에서 다른 계정을 고르면 토큰을 저장하지 않습니다.
- 기본 계정에서 로그아웃하면 기본 표시도 지웁니다. 그 뒤에는 `-a`를 주거나 `gmail accounts --set-default <이름>`으로 기본 계정을 고릅니다.

0.6.0 전에 로그인한 기본 계정의 토큰은 `token.json`입니다. 0.6.0부터는 처음 쓸 때 토큰에 적힌 email로 이름을 정해 `token.<이름>.json`으로 옮기고 그 계정을 기본 계정으로 둡니다. 다시 로그인하지 않아도 됩니다. 토큰에 email이 없으면 API로 한 번 묻습니다. email을 알아내지 못하거나 그 이름을 다른 계정이 쓰면 `token.json`을 그대로 두고 계정 이름 `default`로 씁니다.

`gmail accounts`는 꼭 필요한 권한을 받지 않은 계정의 줄 끝에 `권한 부족: 'Gmail 이메일 읽기, 작성, 보내기'(gmail.modify)`를 붙입니다. 0.4.0 전에 `gmail.readonly`로 로그인한 계정도 이렇게 나옵니다 (읽기 명령은 돕니다). `gmail accounts --json`은 계정마다 아래 칸을 줍니다.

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

토큰은 브라우저가 없는 서버에 두고, Google 로그인 화면만 다른 기계(노트북)의 브라우저로 엽니다 (0.7.0부터). Google이 로그인 끝에 브라우저를 보내는 `http://127.0.0.1:<포트>`를 `ssh -L`로 서버에 잇습니다.

```sh
# 노트북: 노트북의 8765 포트를 서버의 127.0.0.1:8765 로 잇는다
ssh -N -o ControlPath=none -L 8765:127.0.0.1:8765 <서버>
# 서버
gmail auth --no-browser --port 8765
```

서버의 `gmail`가 stdout에 찍은 `AUTH_URL` 주소를 노트북 브라우저에서 열고 동의를 마치면, 토큰을 서버의 `~/.config/gmail/`에 저장합니다. `ssh`에 ControlMaster를 쓰면 `-L` 포트를 master 프로세스가 열어 `ssh`를 끝내도 남습니다. `-o ControlPath=none`은 이것을 막습니다.

| 옵션 | 뜻 |
| --- | --- |
| `--no-browser` | 브라우저를 열지 않습니다. stdout에는 아래 두 줄만 쓰고 안내와 오류는 stderr로 보냅니다 |
| `--port <n>` | `127.0.0.1:<n>`에서 리디렉트를 기다립니다. 그 포트를 다른 프로그램이 쓰면 `AUTH_URL` 없이 바로 실패합니다. 주지 않으면 빈 포트를 고릅니다 |
| `-a, --account <이름>` | `--no-browser`와 함께 주면 저장할 계정 이름입니다 (`--name`과 같습니다). 주지 않으면 email의 `@` 앞부분입니다 |
| `--replace` | 그 이름을 다른 email의 계정이 쓰고 있어도 덮어씁니다. 같은 email이면 주지 않아도 덮어씁니다 |
| `--credentials <file>` | 처음 설정과 같습니다. OAuth 클라이언트 파일을 서버의 `~/.config/gmail/`에 복사합니다 |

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

gmail은 하루에 한 번 npm에서 새 버전을 확인합니다. 확인은 백그라운드에서 하므로 명령이 느려지지 않습니다.

| `GMAIL_AUTO_UPDATE` | 동작 |
| --- | --- |
| `1` | 새 버전을 백그라운드에서 설치하고, 다음 실행 때 알려 줍니다 |
| 설정 안 함, `0` | 새 버전이 있다고 알리기만 합니다 |

```sh
export GMAIL_AUTO_UPDATE=1
```

메이저 버전이 바뀌는 업데이트(예: 1.x에서 2.x)는 사용법이 달라질 수 있어서 `1`이어도 알리기만 합니다. `npm link`로 소스에서 실행할 때는 확인하지 않습니다. 알림은 터미널에서 실행할 때만 stderr로 찍히므로 스크립트 출력에는 섞이지 않습니다. `gmail --version`으로 지금 버전을 볼 수 있습니다.

## 파일

| 경로 | 내용 |
| --- | --- |
| `~/.config/gmail/credentials.json` | OAuth 클라이언트 (`gmail auth --credentials`가 복사) |
| `~/.config/gmail/token.<이름>.json` | 계정마다 access token, refresh token, 이메일, 받은 권한(`scopes`) |
| `~/.config/gmail/config.json` | 기본 계정 이름 (`default` 칸) |
| `~/.config/gmail/token.json` | 0.6.0 전의 기본 계정 토큰. 처음 쓸 때 `token.<이름>.json`으로 옮깁니다 |
| `~/.config/gmail/update.json` | 마지막 업데이트 확인 시각과 최신 버전 |

`XDG_CONFIG_HOME`이 있으면 그 아래 `gmail/`을 씁니다. `gmail auth --logout`은 그 계정의 토큰만 지웁니다.

## 개인정보

받는 권한과 데이터 처리는 [개인정보처리방침](../../PRIVACY.md)에 있습니다.

## 개발

```sh
npm test
```

```
bin/gmail.js      인자 해석, 명령 분기
src/commands.js   명령 구현, 출력
src/since.js      --since 값 해석 (cli/shared 복사본)
src/mail.js       머리글, 주소, 본문 파트, HTML을 글자로, 첨부 해석
src/mime.js       보낼 메일 만들기 (UTF-8, RFC 2047 머리글)
src/terminal.js   출력 전에 터미널 제어 문자 거르기 (cli/shared 복사본)
src/scopes.js     받는 권한
src/auth.js       OAuth (루프백 + PKCE), 토큰 저장과 갱신, 받은 권한 확인 (cli/shared/google-auth.js 의 복사본)
src/account.js    예전 토큰의 계정 email 묻기
src/write-scope.js 쓰기 명령 전 쓰기 권한 확인
src/api.js        Gmail API v1 호출
src/update.js     새 버전 확인과 자동 업데이트 (cli/shared 복사본)
```
