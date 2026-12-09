# icloud

iCloud Drive를 터미널에서 읽고, 폴더 하나를 로컬 폴더로 미러링하는 CLI. icloud.com이 쓰는 Apple 웹 API에 내 Apple ID로 로그인합니다. Node 20 이상만 있으면 되고 외부 패키지는 쓰지 않습니다. 브라우저가 없는 Linux 서버에서 SSH 터미널로 로그인할 수 있습니다.

읽기만 합니다. iCloud의 파일을 만들거나 옮기거나 지우지 않습니다. Drive에는 목록(`retrieveItemDetailsInFolders`, `retrieveAppLibraries`)과 내려받기(`download/by_id`) 요청만 보냅니다.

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

### 끝 코드

| 코드 | 뜻 |
| --- | --- |
| 0 | 성공. sync가 건너뛴 파일이 있어도 0입니다 |
| 2 | 로그인한 적이 없거나 세션이 끝났습니다. stderr에 다시 로그인할 명령(`icloud auth -a <이름> --user <Apple ID>`)을 찍습니다 |
| 1 | 그 밖의 오류. sync에서 받지 못한 파일이 있을 때도 1입니다 |

### 다른 프로그램이 주기적으로 받을 때

```sh
icloud sync Obsidian/MyVault ~/vault --json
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
| `~/.config/icloud/session.<이름>.json` | 계정마다 Apple ID, client id, dsid, 세션 토큰, 신뢰 토큰, Drive 주소, 쿠키 (권한 600) |
| `~/.config/icloud/config.json` | 기본 계정 이름 (`default` 칸) |
| `~/.config/icloud/update.json` | 마지막 업데이트 확인 시각과 최신 버전 |
| `<로컬 폴더>/.icloud-sync.json` | sync가 받은 파일 목록 |

`XDG_CONFIG_HOME`이 있으면 그 아래 `icloud/`를 씁니다. 세션 파일이 새면 그 파일로 내 iCloud에 들어갈 수 있습니다. 권한 600을 바꾸지 마세요.

## 개발

```sh
npm test
```

시험은 가짜 Apple 서버(`test/fake-apple.js`)로 돌아서 네트워크와 계정이 필요 없습니다. 가짜 서버는 SRP를 서버 쪽 식으로 확인하고, 2단계 인증, 신뢰 토큰, 세션 쿠키, Drive 목록과 내려받기를 흉내 냅니다. `test/cli.test.js`는 `icloud` 명령을 실제로 띄워 로그인부터 sync, 세션 만료까지 돌립니다. 환경변수 `ICLOUD_IDMSA_URL`, `ICLOUD_SETUP_URL`로 Apple 주소를 가짜 서버로 바꿉니다.

```
bin/icloud.js        인자 해석, 명령 분기, 끝 코드
src/commands.js      명령 구현, 입력, 출력
src/signin.js        Apple ID 로그인, 2단계 인증, 세션 이어 쓰기
src/srp.js           SRP-6a와 비밀번호 키 (s2k, s2k_fo)
src/http.js          fetch와 쿠키 저장소
src/drive.js         Drive 목록, 앱 보관함, 경로 찾기, 내려받기
src/sync.js          sync 계획과 실행, 목록 파일
src/auth.js          계정 이름, 기본 계정, 세션 파일
src/update.js        새 버전 확인과 자동 업데이트
docs/protocol.md     Apple 웹 API 메모와 출처
docs/srp_vector.py   SRP 시험 벡터를 만드는 Python 스크립트
```
