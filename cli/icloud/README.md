# icloud

iCloud Drive를 터미널에서 읽고 폴더 하나를 로컬 폴더로 미러링하며, 미리 알림을 읽는 CLI. icloud.com이 쓰는 Apple 웹 API에 내 Apple ID로 로그인합니다. Node 20 이상만 있으면 되고 외부 패키지는 쓰지 않습니다. 브라우저가 없는 Linux 서버에서 SSH 터미널로 로그인할 수 있습니다.

읽기만 합니다. iCloud의 파일과 미리 알림을 만들거나 옮기거나 바꾸거나 지우지 않습니다. Drive에는 목록(`retrieveItemDetailsInFolders`, `retrieveAppLibraries`)과 내려받기(`download/by_id`) 요청만, 미리 알림에는 CloudKit `changes/zone` 요청만 보냅니다. 업그레이드된 미리 알림(iOS 13 이후)은 CalDAV로 읽을 수 없어 CloudKit을 씁니다.

- Apple이 문서로 내지 않은 API입니다. Apple이 바꾸면 멈출 수 있습니다. 요청 모양과 출처는 [docs/protocol.md](docs/protocol.md)에 있습니다.
- 비밀번호는 저장하지 않습니다. 세션은 몇 주에서 몇 달 뒤 끝나고, 그때 `icloud auth`를 다시 실행합니다 ([세션이 끝날 때](#세션이-끝날-때)).
- 고급 데이터 보호(Advanced Data Protection)를 켠 계정은 쓸 수 없습니다.

## 설치

```sh
npm install -g @dstack-cli/icloud
```

소스에서 바로 쓰려면 `cli/icloud`에서 `npm link`를 실행합니다.

## 처음 설정

```sh
icloud auth
```

1. Apple ID와 비밀번호를 묻습니다. 비밀번호는 화면에 찍히지 않습니다.
2. 2단계 인증 코드를 묻습니다. 신뢰하는 기기(iPhone, iPad, Mac)에 뜬 6자리 코드를 넣습니다.
   - 기기에 뜨지 않으면 그 기기에서 코드를 만듭니다. iPhone은 **설정 > 내 이름 > 로그인 및 보안 > 확인 코드 받기**, Mac은 **시스템 설정 > 내 이름 > 로그인 및 보안 > 이중 인증 > 확인 코드 받기**(Sign-In & Security > Get Verification Code).
   - SMS로 받으려면 코드 대신 번호 앞에 찍힌 글자(`a`, `b` …)를 넣고, 문자로 받은 코드를 넣습니다.
3. `~/.config/icloud/session.<이름>.json`(권한 600)에 세션을 저장합니다. 계정 이름은 Apple ID의 `@` 앞부분이고(`me@icloud.com`이면 `me`), 처음 로그인한 계정이 기본 계정입니다.

```
Apple ID: me@icloud.com
비밀번호:
2단계 인증 코드가 필요합니다. 신뢰하는 기기(iPhone, iPad, Mac)에 뜬 6자리 코드를 넣으세요.
...
SMS 로 받으려면 번호 앞 글자를 넣으세요:
  a: (•••) •••-••12
코드 6자리 또는 글자: 123456
me 계정으로 로그인했습니다 (me@icloud.com). 기본 계정입니다.
```

`--user <Apple ID>`로 Apple ID를 주면 묻지 않습니다. 터미널이 아니면(파이프) stdin에서 Apple ID, 비밀번호, 코드를 한 줄씩 읽습니다.

iCloud Drive를 켜지 않은 계정도 로그인됩니다. 그 계정에서는 Drive 명령(`ls`, `get`, `sync`)만 끝 코드 1로 멈추고, 미리 알림은 읽습니다.

## 사용법

```sh
icloud ls                          # iCloud Drive 맨 위
icloud ls Documents                # 폴더 안
icloud ls --apps                   # 앱 보관함 (Obsidian, Pages 같은 앱의 iCloud 폴더)
icloud ls Obsidian                 # Obsidian 앱 보관함 안 = 볼트 목록
icloud ls Obsidian/MyVault --json

icloud get Documents/report.pdf               # 현재 폴더에 report.pdf
icloud get Documents/report.pdf -o ~/Downloads
icloud get Obsidian/MyVault/Note.md -o -       # stdout

icloud sync Obsidian/MyVault ~/vault --dry-run # 무엇을 받고 지울지 보기만
icloud sync Obsidian/MyVault ~/vault

icloud reminders lists                        # 미리 알림 목록과 안 끝난 수
icloud reminders list                         # 안 끝난 미리 알림 전부
icloud reminders list --all                   # 끝난 것까지
icloud reminders list --due today             # 기한이 오늘인 것
icloud reminders list --due overdue --json
icloud reminders list --list 장보기
```

### 경로

- `/`는 iCloud Drive 맨 위입니다. 이름을 `/`로 잇고, 파일은 확장자까지 씁니다(`Documents/report.pdf`).
- 첫 조각이 맨 위에 없으면 앱 보관함에서 찾습니다. 앱 보관함은 이름(`Obsidian`)이나 컨테이너(`iCloud.md.obsidian`)로 씁니다. 목록은 `icloud ls --apps`로 봅니다.
- 이름은 대소문자까지 같아야 합니다.

### ls 출력

```
Daily/
Keynote/ (앱 보관함 com.apple.Keynote)
Note.md (12KB, 2026-12-01 18:00)
```

폴더가 먼저, 이름순입니다. 시각은 로컬 시각입니다. `--json`은 항목마다 `name`, `type`(`folder`, `file`, `app_library`), `size`(바이트), `modified`(UTC ISO, 폴더는 `null`), `etag`, `zone`, `id`, `drivewsid`를 줍니다.

### get

- `-o`를 안 주면 현재 폴더에 같은 이름으로, 폴더를 주면 그 안에, `-`면 stdout으로 씁니다.
- 같은 이름의 파일이 있으면 덮어쓰지 않고 오류로 멈춥니다.
- 받은 파일의 수정 시각을 iCloud의 수정 시각으로 맞춥니다.
- 폴더는 `get`으로 받지 않습니다. `sync`를 씁니다.

### sync

`icloud sync <원격 폴더> <로컬 폴더>`는 원격 폴더 아래 전부를 로컬 폴더로 한 방향 미러링합니다.

- 로컬 폴더에 `.icloud-sync.json`(목록 파일)을 두고 sync가 받은 파일마다 경로, `etag`, 크기, 수정 시각을 적습니다.
- 다음 sync는 `etag`나 크기가 바뀐 파일, 로컬에서 없어진 파일만 다시 받습니다.
- 원격에서 없어진 파일은 목록 파일에 있는 것만 지우고, 그래서 빈 폴더가 되면 그 폴더도 지웁니다(원격에 있는 폴더는 둡니다).
- 목록 파일에 없는 로컬 파일은 지우지도 덮어쓰지도 않습니다. 원격 파일과 같은 경로에 그런 파일이 있으면 받지 않고 `!`로 알립니다. 그 파일을 옮기면 다음 sync가 받습니다.
- 파일은 같은 폴더의 임시 파일(`.icloud-tmp-…`)에 받은 뒤 옮깁니다. 받기 전에 받을 경로를 목록 파일에 먼저 적으므로, 중간에 멈춰도 다음 sync가 이어서 받습니다.
- 한 로컬 폴더에는 원격 폴더 하나만 받습니다. 다른 원격 폴더를 주면 멈춥니다.
- `--dry-run`(`-n`)은 아무것도 쓰지 않고 할 일만 찍습니다.
- 같은 로컬 폴더에 sync 두 개를 함께 돌리지 마세요.

```
+ Daily/2026-12-02.md
~ Note.md
- Old.md
! theirs.md: 로컬에 sync 가 만들지 않은 파일이 있어 건너뜁니다
새 파일 1, 바뀐 파일 1, 지운 파일 1, 그대로 120, 건너뜀 1
```

`+`는 새로 받은 파일, `~`는 다시 받은 파일, `-`는 지운 파일입니다. `!`와 `x`(받지 못한 파일)는 stderr로 찍습니다.

`--json`은 한 줄로 `remote`, `local`(절대 경로), `dryRun`, `added`, `changed`, `removed`, `unchanged`(개수), `conflicts`, `skipped`(로컬 파일 이름으로 쓸 수 없어 건너뛴 원격 이름), `failed`(`[{ path, error }]`)를 줍니다.

### reminders

`icloud reminders lists`는 미리 알림 목록을 이름순으로, 목록마다 안 끝난 미리 알림 수를 붙여 찍습니다.

```
장보기 (1)
할 일 (2)
```

`--json`은 목록마다 `id`, `name`, `open`(안 끝난 미리 알림 수)을 줍니다. 목록 그룹(폴더)은 `lists`에 나오지 않고 `--list`로 고를 수 없습니다.

`icloud reminders list`는 미리 알림을 한 줄에 하나씩 찍습니다. 아래는 `--all`을 준 예입니다.

```
[ ] 세금 (할 일, 2026-12-01)
[ ] 우유 (장보기, 2026-12-10)
[ ] !!! 보고서 (할 일, 2026-12-10 15:00, 깃발)
[x] 끝난 일 (할 일)
```

- `[ ]`는 안 끝난 것, `[x]`는 끝난 것입니다. 제목 앞의 `!!!`, `!!`, `!`는 우선순위 높음, 중간, 낮음입니다.
- 괄호 안은 목록 이름, 기한, `깃발`(깃발을 단 것) 차례이고, 없는 것은 뺍니다. 하루 종일 기한은 날짜만, 시각이 있는 기한은 로컬 시각으로 찍습니다.
- 기한이 빠른 순이고, 기한이 없는 것은 맨 뒤입니다. 하루 종일 기한은 그 날 로컬 0시로 쳐서 같은 날 시각이 있는 기한보다 앞에 옵니다. 기한이 같으면 목록 이름, 제목 순입니다.
- 하위 항목은 부모 바로 아래에 두 칸 들여써 찍습니다. 부모가 나오지 않으면(끝났거나 `--due`, `--list`로 걸러짐) 들여쓰지 않고 위 차례대로 찍습니다.

```
[ ] 우유 (장보기, 2026-12-10)
  [ ] 저지방 (장보기)
```

기한은 Apple 기기와 같게 읽습니다.

- 하루 종일 기한은 날짜만 있고, 시간대와 상관없이 그 날짜입니다.
- 시간대가 붙은 기한(`--json`의 `timeZone`)은 그 순간입니다.
- 시간대가 없는 기한(floating)은 CloudKit 값을 UTC로 푼 날짜와 시:분을 이 컴퓨터의 로컬 시각으로 봅니다. 9:00인 기한은 어느 시간대에서 돌려도 9:00입니다.

찍는 시각, floating 기한, `--due`의 오늘과 날짜는 로컬 시간대를 씁니다. 서버의 시간대가 UTC면 `TZ=Asia/Seoul`처럼 `TZ`를 줍니다.

기본은 안 끝난 것만 찍습니다. 옵션은 함께 줄 수 있고, 모두 맞는 것만 찍습니다.

| 옵션 | 뜻 |
| --- | --- |
| `--all` | 끝난 것도 |
| `--list <이름>` | 이 목록의 것만. 이름은 대소문자까지 같아야 합니다. 같은 이름의 목록이 여럿이면 모두입니다. 없는 이름이면 있는 목록 이름을 알리고 끝 코드 1로 끝납니다 |
| `--due today` | 기한이 오늘인 것 |
| `--due overdue` | 기한이 지난 것. 시각이 있는 기한은 지금보다 이르면, 하루 종일 기한은 오늘보다 앞 날짜면 지난 것입니다. 오늘이 기한인 하루 종일 미리 알림은 들지 않습니다 |
| `--due <YYYY-MM-DD>` | 기한이 그 날짜인 것 |

- 시각이 있는 기한은 로컬 시각의 날짜로 `--due`에 맞춥니다. 시간대가 붙은 `2026-12-10T16:00Z` 기한은 서울에서 12월 11일입니다.
- `--due`를 주면 기한이 없는 미리 알림은 나오지 않습니다. `--due overdue`도 기본은 안 끝난 것만이고, `--all`을 함께 주면 기한이 지난 끝난 것도 나옵니다.
- `--due`에 다른 값(`tomorrow`, `2026-02-30`처럼 없는 날짜)을 주면 끝 코드 1로 끝납니다.

최근 삭제된 항목에 있는 미리 알림과 지운 목록의 미리 알림은 `lists`의 수에도, `list`에도(`--all`이어도) 나오지 않습니다.

`list --json`은 글자 출력과 같은 차례(하위 항목은 부모 바로 뒤)로 미리 알림마다 아래 칸을 JSON 배열 한 줄로 줍니다. 부모는 `parentId`로 봅니다.

| 칸 | 뜻 |
| --- | --- |
| `id` | 미리 알림 id (CloudKit `recordName`) |
| `title` | 제목. 풀지 못하면 `null` |
| `notes` | 메모. 없거나 풀지 못하면 `null` |
| `list` | 목록 이름. 목록을 찾지 못하면 `null` |
| `listId` | 목록 id (`reminders lists --json`의 `id`) |
| `completed` | 끝났으면 `true` |
| `completedAt` | 끝낸 시각 (UTC ISO). 없으면 `null` |
| `due` | 기한. 하루 종일이면 `YYYY-MM-DD`, 아니면 UTC ISO. floating 기한은 로컬 시간대로 만든 시각이라 `TZ`에 따라 값이 달라집니다. 없으면 `null` |
| `allDay` | 하루 종일 기한이면 `true` |
| `timeZone` | 기한의 시간대 (IANA 이름, 예: `Asia/Seoul`). 하루 종일이거나 floating이거나 기한이 없으면 `null` |
| `priority` | `high`, `medium`, `low`. 없으면 `null` |
| `flagged` | 깃발을 달았으면 `true` |
| `parentId` | 하위 항목이면 부모 미리 알림의 `id`, 아니면 `null` |
| `created`, `modified` | 만든 시각, 바꾼 시각 (UTC ISO) |

제목을 풀지 못한 미리 알림은 글자 출력에 `(제목을 풀지 못함)`으로 찍히고, stderr에 `icloud: 미리 알림 <n>개의 제목을 풀지 못했습니다.`를 찍습니다. CloudKit이 레코드 하나에 오류를 주면 그 레코드를 빼고 stderr에 `icloud: 레코드 <n>개를 받지 못해 뺐습니다 (<오류 코드>).`를 찍습니다. `--json`일 때도 stderr 알림은 같고, 끝 코드는 0입니다.

명령마다 미리 알림 zone 전체(끝난 것과 최근 삭제된 것까지)를 처음부터 받은 뒤 거릅니다. 실행 사이에 받은 것을 저장하지 않으므로 끝난 미리 알림이 많으면 느릴 수 있습니다.

CloudKit이 인증 오류(`AUTHENTICATION_FAILED`, `AUTHENTICATION_REQUIRED`)를 주면 세션이 끝난 것으로 보고 끝 코드 2와 다시 로그인할 명령을 찍습니다.

0.1.0에서 로그인한 세션도 다시 로그인하지 않고 씁니다. 세션을 이어 쓸 때 Apple이 주는 미리 알림(CloudKit) 주소를 세션 파일에 저장합니다. Apple이 이 주소를 주지 않으면 다시 로그인할 명령을 알리고 끝 코드 1로 끝납니다.

### 끝 코드

| 코드 | 뜻 |
| --- | --- |
| 0 | 성공. sync가 건너뛴 파일이 있어도 0입니다 |
| 2 | 로그인한 적이 없거나 세션이 끝났습니다. stderr에 다시 로그인할 명령(`icloud auth -a <이름> --user <Apple ID>`)을 찍습니다 |
| 1 | 그 밖의 오류. sync에서 받지 못한 파일이 있을 때도 1입니다 |

### 다른 프로그램이 주기적으로 받을 때

```sh
icloud sync Obsidian/MyVault ~/vault --json
icloud reminders list --json
```

끝 코드가 2면 사람이 SSH로 들어가 찍힌 `icloud auth …` 명령을 실행하게 알립니다. 1이면 다음 주기에 다시 돌리면 됩니다.

### 세션이 끝날 때

명령마다 저장한 쿠키로 세션을 확인하고(`validate`), 안 되면 저장한 세션 토큰과 신뢰 토큰으로 다시 엽니다(`accountLogin`). 이때는 비밀번호와 코드를 묻지 않습니다. 이것도 안 되면 끝 코드 2로 끝납니다.

다시 `icloud auth`를 실행하면 비밀번호를 묻습니다. 2단계 인증 신뢰가 아직 살아 있으면 코드는 묻지 않습니다. Apple이 세션과 신뢰를 언제 끝내는지는 Apple이 정합니다(보통 몇 주에서 몇 달).

### 여러 계정

```sh
icloud auth                          # 계정 추가. 이름은 Apple ID 의 @ 앞부분
icloud auth --name work              # 이름을 직접 정해 추가
icloud accounts                      # 계정 목록 (* 표시가 기본 계정)
icloud accounts --set-default work   # 기본 계정 바꾸기
icloud -a work ls                    # work 계정으로 실행 (-a 는 명령 앞뒤 어디든)
export ICLOUD_ACCOUNT=work           # 이 셸에서 -a 없이 쓸 계정
icloud -a work auth --logout         # work 계정의 세션 파일만 지우기
```

- 같은 Apple ID로 다시 로그인하면 그 계정의 세션 파일을 고칩니다.
- 그 이름을 다른 Apple ID가 쓰거나, `-a <이름>`과 넣은 Apple ID가 다르면 비밀번호를 묻기 전에 멈춥니다. 그때는 `--name <이름>`으로 이름을 줍니다. 전화번호 Apple ID처럼 이름을 만들 수 없을 때도 `--name`을 씁니다.
- `-a default`와 `ICLOUD_ACCOUNT=default`는 기본 계정입니다. `default`는 계정 이름으로 쓸 수 없습니다.
- `icloud accounts --json`은 계정마다 `name`, `appleId`, `default`를 줍니다.
- `auth --logout`은 이 컴퓨터의 세션 파일만 지웁니다. 기본 계정이었으면 기본 표시도 지웁니다.

### 안 되는 것

- 고급 데이터 보호를 켠 계정. `icloud auth`가 알립니다.
- 보안 키(FIDO2)로 2단계 인증을 하는 Apple ID.
- 중국 본토 계정(icloud.com.cn).
- Pages, Keynote 같은 패키지 문서는 docws가 주는 `package_token` 주소의 내용을 파일 하나로 받습니다.
- 한 폴더의 항목 목록이 잘려 오면(`numberOfItems`가 받은 수보다 큼) 그 폴더에서 멈춥니다.
- 다른 사람이 공유해 준 미리 알림 목록. 개인 데이터베이스의 `Reminders` zone만 읽습니다.
- 미리 알림 만들기, 끝내기, 고치기.
- 업그레이드하지 않은 미리 알림. `Reminders` zone이 없으면 기기에서 미리 알림을 켰는지, 업그레이드했는지 보라고 알리고 멈춥니다.

### 업데이트

icloud는 하루에 한 번 npm에서 새 버전을 확인합니다. 확인은 백그라운드에서 하므로 명령이 느려지지 않습니다.

| `ICLOUD_AUTO_UPDATE` | 동작 |
| --- | --- |
| `1` | 새 버전을 백그라운드에서 설치하고, 다음 실행 때 알려 줍니다 |
| 설정 안 함, `0` | 새 버전이 있다고 알리기만 합니다 |

메이저 버전이 바뀌는 업데이트는 `1`이어도 알리기만 합니다. `npm link`로 소스에서 실행할 때는 확인하지 않습니다. 알림은 터미널에서 실행할 때만 stderr로 찍힙니다. `icloud --version`으로 지금 버전을 봅니다.

## 파일

| 경로 | 내용 |
| --- | --- |
| `~/.config/icloud/session.<이름>.json` | 계정마다 Apple ID, client id, dsid, 세션 토큰, 신뢰 토큰, Drive 주소, 미리 알림(CloudKit) 주소, 쿠키 (권한 600) |
| `~/.config/icloud/config.json` | 기본 계정 이름 (`default` 칸) |
| `~/.config/icloud/update.json` | 마지막 업데이트 확인 시각과 최신 버전 |
| `<로컬 폴더>/.icloud-sync.json` | sync가 받은 파일 목록 |

`XDG_CONFIG_HOME`이 있으면 그 아래 `icloud/`를 씁니다. 세션 파일이 새면 그 파일로 내 iCloud에 들어갈 수 있습니다. 권한 600을 바꾸지 마세요.

## 개발

```sh
npm test
```

시험은 가짜 Apple 서버(`test/fake-apple.js`)로 돌아서 네트워크와 계정이 필요 없습니다. 가짜 서버는 SRP를 서버 쪽 식으로 확인하고, 2단계 인증, 신뢰 토큰, 세션 쿠키, Drive 목록과 내려받기, 미리 알림의 CloudKit `changes/zone`을 흉내 냅니다. `test/cli.test.js`는 `icloud` 명령을 실제로 띄워 로그인부터 sync, 미리 알림, 세션 만료까지 돌립니다. `test/reminders.test.js`는 포트를 열지 않고 가짜 http 객체로 미리 알림 받기, 레코드 해석, 거르기를 시험합니다. 환경변수 `ICLOUD_IDMSA_URL`, `ICLOUD_SETUP_URL`로 Apple 주소를 가짜 서버로 바꿉니다.

```
bin/icloud.js        인자 해석, 명령 분기, 끝 코드
src/commands.js      명령 구현, 입력, 출력
src/signin.js        Apple ID 로그인, 2단계 인증, 세션 이어 쓰기
src/srp.js           SRP-6a와 비밀번호 키 (s2k, s2k_fo)
src/http.js          fetch와 쿠키 저장소
src/drive.js         Drive 목록, 앱 보관함, 경로 찾기, 내려받기
src/sync.js          sync 계획과 실행, 목록 파일
src/reminders.js     미리 알림 받기(CloudKit changes/zone), 레코드 해석, 거르기와 정렬
src/crdt.js          미리 알림 제목과 메모 칸(압축한 CRDT protobuf)을 글자로 풀기
src/auth.js          계정 이름, 기본 계정, 세션 파일
src/update.js        새 버전 확인과 자동 업데이트 (cli/shared 복사본)
docs/protocol.md     Apple 웹 API 메모와 출처
docs/srp_vector.py   SRP 시험 벡터를 만드는 Python 스크립트
```
