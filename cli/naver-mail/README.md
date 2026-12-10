# naver-mail

네이버 메일(naver.com)을 터미널에서 읽는 CLI. IMAP(`imap.naver.com:993`, SSL)으로 접속합니다. Node 20 이상만 있으면 되고 외부 패키지는 쓰지 않습니다.

읽기만 합니다. 메일을 보내거나 지우지 않고, 읽음 표시도 바꾸지 않습니다. 메일함은 IMAP `EXAMINE`(읽기 전용)으로 열고 본문은 `BODY.PEEK`로 읽습니다. 그 밖의 IMAP 명령은 보내기 전에 막습니다.

## 설치

```sh
npm install -g @dstack-cli/naver-mail
```

소스에서 바로 쓰려면 `cli/naver-mail`에서 `npm link`를 실행합니다.

## 처음 설정

1. PC에서 네이버 메일을 열고 **환경설정 > POP3/IMAP 설정 > IMAP/SMTP 설정**에서 `IMAP/SMTP 사용`을 `사용함`으로 저장한다.
2. 네이버 2단계 인증을 쓰면 **네이버 내정보 > 보안설정 > 2단계 인증 > 애플리케이션 비밀번호 관리**에서 비밀번호를 하나 만든다. 이 CLI에는 네이버 비밀번호 대신 이것을 넣는다.
3. 아이디와 비밀번호를 저장한다.

```sh
naver-mail auth
```

아이디와 비밀번호를 묻고, 실제로 로그인해 본 뒤 `~/.config/naver-mail/account.<아이디>.json`에 저장합니다 (권한 600). 비밀번호는 화면에 찍히지 않습니다. 계정 이름은 네이버 아이디이고, 처음 저장한 계정이 기본 계정입니다 ([여러 계정](#여러-계정)).

파일에 저장하지 않으려면 환경변수로 줍니다. 환경변수가 있으면 `-a` 없이 쓸 때 저장한 정보보다 먼저 씁니다. 그 계정의 이름은 그 아이디입니다.

```sh
export NAVER_MAIL_USER=내아이디
export NAVER_MAIL_PASSWORD=애플리케이션비밀번호
```

## 사용법

```sh
naver-mail mailboxes                  # 메일함 목록

naver-mail list                       # 받은메일함 최근 20통, 새 메일부터
naver-mail list -n 50                 # 50통
naver-mail list -q 회의               # 제목이나 보낸 사람에 "회의"가 들어 있는 메일
naver-mail list -m "Sent Messages"    # 다른 메일함
naver-mail list -m all                # 스팸, 휴지통을 뺀 모든 메일함
naver-mail list -q 회의 --ids         # show 에 넘길 uid 찾기
naver-mail list --since 7d            # 최근 7일 동안 받은 메일
naver-mail list --since 2026-12-01 --body   # 12월 1일 0시 이후, 본문까지

naver-mail show <uid>                 # 메일 한 통 본문
naver-mail show <uid> -m "Sent Messages"
naver-mail show 1700000000-1234       # --json 의 id 로도 연다
naver-mail show 1700000000-1234 -m all

naver-mail attachment <uid>           # 첨부 목록 (이름, 크기, MIME 타입). 내려받지 않음
naver-mail attachment <uid> --name 견적서.pdf            # 그 첨부를 현재 폴더에 저장
naver-mail attachment <uid> --name 견적서.pdf -o ~/Downloads
```

uid는 메일함마다 따로 매겨집니다. 받은메일함이 아닌 메일은 `show`, `attachment`에도 `list`와 같은 `-m`을 줍니다.

### 모든 메일함 (`-m all`)

`-m all`(대소문자 무시, `NAVER_MAIL_MAILBOX=all`도 같음)은 gmail의 `-l all`처럼 스팸, 휴지통을 뺀 모든 메일함을 읽습니다.

- 읽는 메일함은 `naver-mail mailboxes`에 나오는 메일함에서 스팸, 휴지통을 뺀 것입니다. 서버가 `\Junk`, `\Trash` 표시를 붙인 메일함과, 이름이 `Junk`, `Spam`, `Bulk Mail`, `Trash`, `Deleted Messages`, `Deleted Items`, `스팸메일함`, `휴지통`(대소문자 무시)인 메일함을 뺍니다.
- `list`는 모든 메일함의 메일을 합쳐 서버가 받은 시각(`INTERNALDATE`) 최신순으로 `-n`통까지 줍니다. 글자 출력은 줄마다 `[메일함]`을 붙입니다 (`--ids`면 그 뒤에 `#uid`).
- `--json`의 `mailbox`, `box`는 `all`이 아니라 메일이 있는 메일함 이름입니다.
- `show`, `attachment`는 uid만으로는 메일함을 알 수 없어 `id`(`<UIDVALIDITY>-<UID>`)를 받습니다. UIDVALIDITY가 같은 메일함에서 찾습니다. uid로 열려면 `list`에 나온 메일함을 `-m`으로 줍니다.
- 메일함마다 IMAP으로 한 번씩 열어서 메일함이 많으면 느립니다.
- 이름이 `all`인 메일함은 `-m all`로 열 수 없습니다.

### list 옵션

| 옵션 | 뜻 |
| --- | --- |
| `-q, --query <검색어>` | 제목이나 보낸 사람에 들어 있는 메일 |
| `-n, --limit <개수>` | 최대 몇 통 (기본 20) |
| `-i, --ids` | 줄 끝에 `#uid` 붙이기 |
| `--since <시각>` | 이 시각 이후에 받은 메일만 |
| `--body` | 본문까지 함께. 글자 출력은 줄마다 아래에 본문을 찍습니다 |

`--since`가 받는 모양:

| 모양 | 뜻 |
| --- | --- |
| `2026-12-01` | 그 날 0시 (로컬) |
| `2026-12-01T09:00` | 로컬 시각. 시간대를 붙이면(`+09:00`, `Z`) 그 시간대 |
| `2026-12-01T00:00:00Z` | 시간대가 붙은 ISO 시각 |
| `1764547200000` | Unix 밀리초 |
| `30m`, `12h`, `7d` | 지금부터 30분, 12시간, 7일 전 |

IMAP `SEARCH SINCE`는 날짜 단위라 하루 넉넉히 찾은 뒤, 서버가 받은 시각(`INTERNALDATE`)으로 다시 거릅니다. `-n`보다 많이 받지는 않으니 많이 모을 때는 `-n`을 크게 주세요.

### 첨부 내려받기 (`attachment`)

`naver-mail attachment <uid|id>`는 그 메일의 첨부 목록을 줄마다 `이름 (크기) MIME 타입`으로 찍습니다. 파일은 만들지 않습니다.

```
예약확인서.pdf (120KB) application/pdf
```

`--name <파일명>`을 주면 그 첨부 하나를 `-o <폴더>`(안 주면 현재 폴더)에 저장하고 저장한 절대 경로를 찍습니다. 파일명은 목록에 나온 그대로 줍니다.

| 옵션 | 뜻 |
| --- | --- |
| `--name <파일명>` | 저장할 첨부 |
| `-o, --out <폴더>` | 저장할 폴더. 없으면 만듭니다 |

- 첨부 이름은 보낸 사람이 정한 값이라 그대로 쓰지 않습니다. `/`, `\` 앞의 경로, 제어 문자, 앞의 점(`.`)을 버립니다. 예: `../../a.sh`는 `a.sh`, `/etc/.bashrc`는 `bashrc`. 남는 글자가 없으면 `attachment`입니다. 그래서 `-o` 폴더 밖에는 쓰지 않습니다.
- 같은 이름의 파일(링크 포함)이 있으면 덮어쓰지 않고 오류로 멈춥니다. 다른 `-o`를 주거나 있던 파일을 옮긴 뒤 다시 실행합니다.
- 저장만 합니다. 파일을 열거나 실행하지 않고, 실행 권한도 주지 않습니다.
- 메일은 원문 전체를 `BODY.PEEK[]`로 읽어서 읽음 표시가 바뀌지 않습니다. 크기는 푼 바이트 수라 정확합니다.
- `--json`: 목록은 `[{ name, size, type }]`, 저장은 `{ name, size, type, path }`. `size`는 바이트입니다.

### 메일 id

`uid`는 메일함마다 따로 매기고, 서버가 메일함의 UIDVALIDITY를 바꾸면 처음부터 다시 매깁니다. 그래서 `--json`에는 `id`(`<UIDVALIDITY>-<UID>`, 예: `1700000000-1234`)와 `box`(메일함 이름)를 함께 줍니다. 메일함과 `id`를 같이 저장해 두면 같은 메일을 다른 메일로 헷갈리지 않습니다.

`show`는 `uid`(`1234`, `#1234`)와 `id`(`1700000000-1234`)를 둘 다 받습니다. `id`를 주면 지금 메일함의 UIDVALIDITY와 맞는지 보고, 다르면 오류를 냅니다. `list --ids` 줄 끝은 0.1.0처럼 `#uid`입니다.

### 출력

`list`는 gcal처럼 날짜 줄 아래에 메일을 한 줄씩 찍습니다. 기본으로 uid를 숨기고, `--ids`를 주면 줄 끝에 `#uid`를 붙입니다.

```
2026-12-01 화
14:30 홍길동: 회의 자료 안읽음
09:10 네이버: 새 기기 로그인 알림
2026-11-30 월
18:02 news@example.com: Weekly news
```

- 보낸 사람은 이름이 있으면 이름, 없으면 주소를 찍습니다.
- `안읽음`은 아직 읽지 않은 메일입니다. 이 CLI로 읽어도 읽음으로 바뀌지 않습니다.

`show`는 첫 줄에 날짜와 요약, 그 아래 보낸 사람, 받는 사람, 참조, 첨부, 빈 줄, 본문을 찍습니다. 본문은 `text/plain` 부분이 있으면 그것, 없으면 HTML을 글자로 바꿔 찍습니다. 첨부 파일은 이름과 크기만 보여 줍니다. 내려받으려면 `attachment`를 씁니다.

`show`와 `list --body`는 메일 구조(`BODYSTRUCTURE`)를 먼저 읽고 본문 부분만 받습니다. 첨부는 받지 않으므로, base64로 온 첨부의 크기는 받은 크기에 3/4를 곱한 어림값입니다(실제보다 2~3% 크게 나옵니다). 정확한 크기는 `attachment`가 보여 줍니다.

```
2026-12-01 14:30 홍길동: 회의 자료 안읽음 #1234
보낸 사람: 홍길동 <hong@naver.com>
받는 사람: me@naver.com
첨부: 자료.pdf (120KB)

안녕하세요.
자료 보냅니다.
```

`--json`을 붙이면 JSON 한 줄로 찍습니다.

- `list`: `id`, `uid`, `date`(RFC3339), `from`(`이름 <주소>`), `subject`, `unread`, `mailbox`, `box`
- `list --body`, `show`: 위 필드에 `to`, `cc`, `text`(본문), `attachments`(`name`, `size`). `size`는 어림값일 수 있습니다(위 `show` 설명)
- `mailboxes`: `name`
- `attachment`: [첨부 내려받기](#첨부-내려받기-attachment)
- `unread`는 안 읽은 메일에만 `true`로 붙습니다.
- `id`, `box`는 0.2.0에서 더한 칸입니다. `box`는 `mailbox`와 같은 값입니다.
- `date`는 메일의 `Date` 머리글(보낸 쪽이 적은 시각)이고, 없으면 서버가 받은 시각입니다. `--since`는 서버가 받은 시각으로 거릅니다.

### 다른 프로그램이 메일을 모을 때

```sh
naver-mail list --since <시각> --body --json -n 500
```

메일마다 바뀌지 않는 `id`, 메일함 `box`, `date`, 보낸 사람 `from`, 받는 사람 `to`, 제목 `subject`, 본문 `text`를 JSON 배열 한 줄로 줍니다. 마지막으로 모은 시각을 `--since`에 넣으면 그 뒤에 받은 메일만 옵니다. 다른 메일함은 `-m`을, 스팸, 휴지통을 뺀 모든 메일함은 `-m all`을 줍니다. `naver-mail show <id> --json`도 같은 칸을 줍니다.

`--raw`를 붙이면 해석한 내용을 전부 찍습니다 (모든 헤더, HTML 본문, 플래그 등). 다른 필드가 꼭 필요할 때만 쓰세요.

### 기본 메일함

`-m`(`--mailbox`)을 안 주면 `INBOX`(받은메일함)를 씁니다. 바꾸려면 환경변수를 둡니다. 이름은 `naver-mail mailboxes`에 나온 그대로 쓰거나 `all`을 씁니다.

```sh
export NAVER_MAIL_MAILBOX="Sent Messages"
```

### 여러 계정

네이버 계정을 여러 개 저장해 두고 골라 쓸 수 있습니다.

```sh
naver-mail auth                     # 계정 추가. 이름은 네이버 아이디
naver-mail accounts                 # 저장한 계정 목록 (* 표시가 기본 계정)
naver-mail accounts --set-default sub  # 기본 계정 바꾸기
naver-mail -a sub list              # sub 계정의 메일
naver-mail -a sub auth --logout     # sub 계정만 지우기
export NAVER_MAIL_ACCOUNT=sub       # 이 셸에서 -a 없이 쓸 계정
```

- 계정 이름은 네이버 아이디입니다. `sub`나 `sub@naver.com`을 넣으면 `sub`입니다. 소문자로 씁니다.
- 기본 계정은 `~/.config/naver-mail/config.json`의 `default` 칸에 둡니다. 처음 저장한 계정이 기본 계정이 됩니다.
- `--account`(`-a`)는 명령 앞뒤 어디에 와도 됩니다. 주지 않으면 기본 계정을 씁니다. `-a default`와 `NAVER_MAIL_ACCOUNT=default`도 기본 계정입니다. `default`는 계정 이름으로 쓸 수 없습니다.
- 같은 아이디를 다시 저장하면 그 계정의 파일을 고칩니다. 0.4.0 전에 `auth --account sub`처럼 지은 이름도 그대로 씁니다.
- 그 이름을 다른 아이디가 이미 쓰거나, `-a <이름>`과 넣은 아이디가 다르면 비밀번호를 묻기 전에 멈춥니다. 그때는 `naver-mail auth --name <이름>`으로 이름을 직접 줍니다.
- 환경변수 `NAVER_MAIL_USER`, `NAVER_MAIL_PASSWORD`가 있으면 그 아이디의 계정이 기본 계정입니다. `accounts`에 `(환경변수)`가 붙고 `--json`에는 `env: true`가 붙습니다.
- 기본 계정에서 로그아웃하면 기본 표시도 지웁니다. 그 뒤에는 `-a`를 주거나 `naver-mail accounts --set-default <이름>`으로 기본 계정을 고릅니다.

0.4.0 전에 저장한 기본 계정은 `account.json`입니다. 0.4.0부터는 처음 쓸 때 적힌 아이디로 `account.<아이디>.json`으로 옮기고 그 계정을 기본 계정으로 둡니다. 다시 저장하지 않아도 됩니다. 그 이름을 다른 아이디가 쓰면 `account.json`을 그대로 두고 계정 이름 `default`로 씁니다.

`naver-mail accounts --json`은 계정마다 `name`(계정 이름), `user`(아이디), `default`(기본 계정이면 `true`)를 줍니다. 비밀번호는 주지 않습니다.

### 로그인이 안 될 때

`네이버 메일 로그인 실패`가 뜨면 아래를 확인합니다.

- 네이버 메일 환경설정에서 `IMAP/SMTP 사용`이 `사용함`인지.
- 2단계 인증을 쓰면 네이버 비밀번호가 아니라 애플리케이션 비밀번호를 넣었는지.

### 업데이트

naver-mail은 하루에 한 번 npm에서 새 버전을 확인합니다. 확인은 백그라운드에서 하므로 명령이 느려지지 않습니다.

| `NAVER_MAIL_AUTO_UPDATE` | 동작 |
| --- | --- |
| `1` | 새 버전을 백그라운드에서 설치하고, 다음 실행 때 알려 줍니다 |
| 설정 안 함, `0` | 새 버전이 있다고 알리기만 합니다 |

```sh
export NAVER_MAIL_AUTO_UPDATE=1
```

메이저 버전이 바뀌는 업데이트(예: 1.x에서 2.x)는 사용법이 달라질 수 있어서 `1`이어도 알리기만 합니다. `npm link`로 소스에서 실행할 때는 확인하지 않습니다. 알림은 터미널에서 실행할 때만 stderr로 찍히므로 스크립트 출력에는 섞이지 않습니다. `naver-mail --version`으로 지금 버전을 볼 수 있습니다.

## 파일

| 경로 | 내용 |
| --- | --- |
| `~/.config/naver-mail/account.<이름>.json` | 계정마다 아이디와 비밀번호 (권한 600) |
| `~/.config/naver-mail/config.json` | 기본 계정 이름 (`default` 칸) |
| `~/.config/naver-mail/account.json` | 0.4.0 전의 기본 계정. 처음 쓸 때 `account.<아이디>.json`으로 옮깁니다 |
| `~/.config/naver-mail/update.json` | 마지막 업데이트 확인 시각과 최신 버전 |

`XDG_CONFIG_HOME`이 있으면 그 아래 `naver-mail/`을 씁니다. `naver-mail auth --logout`은 그 계정의 파일만 지웁니다.

## 개발

```sh
npm test
```

테스트는 가짜 IMAP 서버(`test/fake-server.js`)로 돌아서 네트워크와 계정이 필요 없습니다.

```
bin/naver-mail.js   인자 해석, 명령 분기
src/commands.js     명령 구현, 출력
src/since.js        --since 값 해석 (cli/shared 복사본)
src/terminal.js     출력 전에 터미널 제어 문자 거르기 (cli/shared 복사본)
src/imap.js         읽기 전용 IMAP 클라이언트 (TLS, literal, 메일함 이름 인코딩)
src/mime.js         메일 원문 해석 (헤더 인코딩, charset, multipart, 첨부, HTML을 글자로)
src/auth.js         아이디와 비밀번호 읽기, 저장
src/update.js       새 버전 확인과 자동 업데이트 (cli/shared 복사본)
```
