# 개인정보처리방침 / Privacy Policy

[한국어](#한국어) | [English](#english)

시행일 / Effective date: 2026-12-10

---

## 한국어

dstack-cli(이하 "앱")는 Google 서비스를 터미널에서 쓰는 명령줄 도구 gcal, gtask, gmail, gsheet, gdoc, gdrive입니다. 이 문서는 앱이 Google 계정 데이터를 어떻게 다루는지 설명합니다.

### 요약

- 앱은 사용자 기기에서만 돕니다. 개발자가 운영하는 서버는 없고, 사용자 데이터를 개발자나 제3자에게 보내지 않습니다.
- 데이터는 사용자 기기와 Google API 사이에서만 오갑니다.
- 로그인 정보는 사용자 기기의 `~/.config/<CLI 이름>/` 에만 저장합니다.
- 앱은 사용자가 실행한 명령에 필요한 범위에서만 Google 데이터를 씁니다. 광고, 분석, 학습에 쓰지 않습니다.

### 앱이 요청하는 Google 권한(OAuth scope)

| CLI | scope | 쓰는 곳 |
| --- | --- | --- |
| gcal | `https://www.googleapis.com/auth/calendar`, `openid`, `email` | 일정 읽기, 만들기, 고치기, 지우기 |
| gtask | `https://www.googleapis.com/auth/tasks`, `openid`, `email` | 할 일 읽기, 만들기, 고치기, 지우기. `openid`와 `email`은 로그인한 계정의 이메일을 알아내는 데 씁니다 |
| gmail | `https://www.googleapis.com/auth/gmail.modify`, `openid`, `email` | 메일 읽기, 보내기, 임시 보관함, 라벨, 읽음 표시, 보관, 휴지통. 영구 삭제는 하지 않습니다 |
| gsheet | `https://www.googleapis.com/auth/spreadsheets`, `https://www.googleapis.com/auth/drive.metadata.readonly`, `openid`, `email` | 셀 읽기, 행 더하기, 값 쓰기. Drive 권한은 스프레드시트 목록과 정보를 찾는 데만 씁니다 |
| gdoc | `https://www.googleapis.com/auth/documents`, `https://www.googleapis.com/auth/drive.metadata.readonly`, `openid`, `email` | 문서 읽기, 새 문서 만들기, 끝에 붙이기. Drive 권한은 문서 목록과 정보를 찾는 데만 씁니다 |
| gdrive | `https://www.googleapis.com/auth/drive`, `openid`, `email` | 파일 찾기, 정보 보기, 내려받기, 올리기, 폴더 만들기 |

권한은 CLI마다 따로 요청합니다. 쓰지 않는 CLI의 권한은 요청하지 않습니다.

### 앱이 접근하는 데이터

- 위 표의 권한으로 사용자가 명령을 실행했을 때 읽거나 쓰는 Google 데이터(일정, 할 일, 메일, 스프레드시트, 문서, Drive 파일)
- 로그인한 계정의 이메일 주소. 계정 이름(이메일의 `@` 앞부분)을 정하고 계정 목록에 보여 주는 데 씁니다.

### 데이터 저장

- 앱은 Google 데이터(메일, 일정, 파일 내용 등)를 디스크에 따로 저장하지 않습니다. 명령의 결과는 터미널에 출력됩니다. 사용자가 내려받기나 파일로 저장을 요청한 경우에만 사용자가 정한 경로에 파일이 생깁니다.
- 아래 파일만 사용자 기기의 `~/.config/<CLI 이름>/` (`XDG_CONFIG_HOME`을 설정했으면 `$XDG_CONFIG_HOME/<CLI 이름>/`)에 저장합니다. 폴더 권한은 700, 토큰과 클라이언트 파일 권한은 600입니다.

| 파일 | 내용 |
| --- | --- |
| `credentials.json` | 사용자가 만든 OAuth 클라이언트의 client ID와 client secret |
| `token.<계정 이름>.json` (예전 기본 계정은 `token.json`) | access token, refresh token, 만료 시각, 로그인한 계정의 이메일, 받은 권한 목록 |
| `config.json` | 기본 계정 이름 |
| `update.json` | 마지막 업데이트 확인 시각과 npm에 있는 최신 버전 |

### 다른 서버로 보내는지

사용자 데이터를 개발자나 제3자의 서버로 보내지 않습니다. 앱이 네트워크로 접속하는 곳은 아래뿐입니다.

| 접속처 | 보내는 것 | 이유 |
| --- | --- | --- |
| Google (`accounts.google.com`, `oauth2.googleapis.com`, 각 서비스의 `*.googleapis.com`) | OAuth 로그인 요청, 토큰, 사용자가 실행한 명령의 API 요청 | 로그인과 명령 실행 |
| npm registry (`registry.npmjs.org`) | 패키지 이름(`@dstack-cli/<CLI 이름>`)으로 최신 버전을 묻는 요청. Google 데이터와 계정 정보는 들어 있지 않습니다 | 새 버전 확인. 설치한 CLI가 하루에 한 번까지 백그라운드에서 합니다. 소스 폴더에서 `npm link`로 돌릴 때는 하지 않습니다 |
| `127.0.0.1` (사용자 기기 안) | 로그인 뒤 Google이 돌려보내는 인증 코드 | 로그인 때만 임시로 열어 Google의 리디렉트를 받습니다 |

환경 변수 `<CLI 이름 대문자>_AUTO_UPDATE=1`을 설정한 경우에만 앱이 새 버전을 `npm install -g`로 직접 설치합니다. 설정하지 않으면 새 버전이 있다고 알리기만 합니다.

앱에는 사용 통계, 오류 보고, 광고 같은 추적 기능이 없습니다.

### 데이터 공유

사용자 데이터를 판매, 공유, 이전하지 않습니다. 개발자에게 전달되는 경로도 없습니다.

Google API 서비스 사용자 데이터 정책(Limited Use 요구사항 포함)을 따릅니다. 앱이 Google 사용자 데이터를 쓰는 범위는 사용자가 실행한 명령을 수행하는 일뿐이며, 그 데이터를 광고, 사람의 열람, 일반 AI 모델 학습에 쓰지 않습니다.

### 삭제와 권한 철회

- 기기에 저장된 로그인 정보 지우기: `<CLI 이름> auth --logout --account <계정 이름>`. 설정 폴더 `~/.config/<CLI 이름>/`을 통째로 지워도 됩니다.
- Google 쪽 권한 철회: [Google 계정의 서드 파티 연결](https://myaccount.google.com/connections)에서 앱 접근을 제거합니다.

개발자는 사용자 데이터를 받지 않으므로 개발자 쪽에서 지울 데이터가 없습니다.

### 변경

이 문서를 바꾸면 이 파일의 시행일과 내용을 고치고, 변경 이력은 저장소의 Git 기록에 남습니다.

### 문의

lucky.dave.k@gmail.com

---

## English

dstack-cli (the "app") is a set of command-line tools for using Google services from a terminal: gcal, gtask, gmail, gsheet, gdoc and gdrive. This document explains how the app handles Google account data.

### Summary

- The app runs only on your device. The developer operates no server, and the app does not send your data to the developer or to any third party.
- Data moves only between your device and Google APIs.
- Sign-in information is stored only on your device, in `~/.config/<CLI name>/`.
- The app uses Google data only to carry out the commands you run. It does not use it for advertising, analytics or training.

### Google permissions (OAuth scopes) the app requests

| CLI | Scopes | Used for |
| --- | --- | --- |
| gcal | `https://www.googleapis.com/auth/calendar`, `openid`, `email` | Read, create, edit and delete events |
| gtask | `https://www.googleapis.com/auth/tasks`, `openid`, `email` | Read, create, edit and delete tasks. `openid` and `email` identify the signed-in account's email address |
| gmail | `https://www.googleapis.com/auth/gmail.modify`, `openid`, `email` | Read and send mail, drafts, labels, read marks, archive, trash. The app does not permanently delete mail |
| gsheet | `https://www.googleapis.com/auth/spreadsheets`, `https://www.googleapis.com/auth/drive.metadata.readonly`, `openid`, `email` | Read cells, append rows, write values. The Drive scope is used only to find spreadsheets and their metadata |
| gdoc | `https://www.googleapis.com/auth/documents`, `https://www.googleapis.com/auth/drive.metadata.readonly`, `openid`, `email` | Read documents, create new ones, append text. The Drive scope is used only to find documents and their metadata |
| gdrive | `https://www.googleapis.com/auth/drive`, `openid`, `email` | Search files, show metadata, download, upload, create folders |

Each CLI requests its own scopes. Scopes for CLIs you do not use are not requested.

### Data the app accesses

- Google data (events, tasks, mail, spreadsheets, documents, Drive files) that is read or written when you run a command with the scopes above.
- The email address of the signed-in account. The app uses it to name the account (the part before `@`) and to show it in the account list.

### Storage

- The app does not save Google data (mail, events, file contents and so on) to disk by itself. Command results are printed to your terminal. A file is created at a path you choose only when you ask for a download or to save to a file.
- Only the files below are stored on your device in `~/.config/<CLI name>/` (or `$XDG_CONFIG_HOME/<CLI name>/` if `XDG_CONFIG_HOME` is set). The folder mode is 700, and token and client files are mode 600.

| File | Contents |
| --- | --- |
| `credentials.json` | Client ID and client secret of the OAuth client you created |
| `token.<account name>.json` (`token.json` for a legacy default account) | Access token, refresh token, expiry time, the signed-in account's email, the list of granted scopes |
| `config.json` | The default account name |
| `update.json` | Time of the last update check and the latest version on npm |

### Whether data is sent to other servers

The app does not send your data to the developer or to any third-party server. These are the only network destinations:

| Destination | What is sent | Why |
| --- | --- | --- |
| Google (`accounts.google.com`, `oauth2.googleapis.com`, and each service's `*.googleapis.com`) | OAuth sign-in requests, tokens, and API requests for the commands you run | Sign-in and running commands |
| npm registry (`registry.npmjs.org`) | A request for the latest version by package name (`@dstack-cli/<CLI name>`). It contains no Google data or account information | Update check. An installed CLI does it in the background at most once a day. It is skipped when running from a source folder through `npm link` |
| `127.0.0.1` (inside your device) | The authorization code Google redirects back after sign-in | Opened temporarily during sign-in to receive Google's redirect |

The app installs a new version itself with `npm install -g` only if you set the environment variable `<CLI NAME IN UPPERCASE>_AUTO_UPDATE=1`. Otherwise it only tells you that a new version exists.

The app has no usage statistics, error reporting, advertising or other tracking.

### Sharing

The app does not sell, share or transfer your data. There is no path by which it reaches the developer.

The app's use of information received from Google APIs adheres to the [Google API Services User Data Policy](https://developers.google.com/terms/api-services-user-data-policy), including the Limited Use requirements. The app uses Google user data only to carry out the commands you run. It does not use that data for advertising, for human reading, or to train general AI models.

### Deletion and revoking access

- Remove sign-in information stored on your device: `<CLI name> auth --logout --account <account name>`. You can also delete the whole `~/.config/<CLI name>/` folder.
- Revoke access on Google's side: remove the app at [Third-party connections of your Google Account](https://myaccount.google.com/connections).

The developer receives no user data, so there is no developer-side data to delete.

### Changes

When this document changes, the effective date and content of this file are updated, and the history stays in the repository's Git log.

### Contact

lucky.dave.k@gmail.com
