# iCloud 웹 API 메모

icloud CLI 가 따르는 Apple 비공개 웹 API 의 요청 모양과 그 출처입니다. Apple 이 문서로 내지 않은 API 라서 아래 저장소의 코드를 기준으로 삼았습니다. 줄 번호는 아래 커밋 기준입니다.

| 저장소 | 커밋 | 무엇에 썼나 |
| --- | --- | --- |
| [timlaing/pyicloud](https://github.com/timlaing/pyicloud) | `4d89ae6439294d0224f08641c9f9e84036769aed` | 로그인 순서, 머리글, SRP 비밀번호 키, 2단계 인증 확인, 신뢰, accountLogin, 세션 이어 쓰기, Drive, 미리 알림(CloudKit) |
| [icloud-photos-downloader/icloud_photos_downloader](https://github.com/icloud-photos-downloader/icloud_photos_downloader) (icloudpd) | `175fbf76aeaebe3031f5077c192ba7495be1792f` | 기기로 코드 보내기(PUT), SMS, 신뢰하는 전화번호 찾기, -900007 다시 보내기, 412 repair, 실제 응답 모양(vcr 카세트) |
| [cocagne/pysrp](https://github.com/cocagne/pysrp) | `2f0211d7965290664af1537a0164dbb82a7270ff` | pyicloud 가 쓰는 SRP-6a 식 |

pyicloud 경로는 `pyicloud/` 아래, icloudpd 경로는 `src/` 아래입니다.

## 주소

| 이름 | 주소 | 출처 |
| --- | --- | --- |
| 로그인 | `https://idmsa.apple.com/appleauth/auth` | pyicloud `base.py:301` `_setup_endpoints` |
| 세션 | `https://setup.icloud.com/setup/ws/1` | 같은 곳 |
| 웹 출처 | `https://www.icloud.com` (`Origin`, `Referer: https://www.icloud.com/`) | pyicloud `base.py:383` |
| Drive 목록 | accountLogin 응답의 `webservices.drivews.url` | pyicloud `base.py:1964` |
| Drive 내려받기 | accountLogin 응답의 `webservices.docws.url` | pyicloud `base.py:1965` |
| 미리 알림 (CloudKit) | accountLogin, validate 응답의 `webservices.ckdatabasews.url` | pyicloud `services/reminders/_reads.py:72` |

중국 본토 계정(`.cn`)은 다루지 않습니다. accountLogin 이 `domainToUse` 를 주면 멈춥니다 (icloudpd `pyicloud_ipd/base.py:394`).

## 머리글

모든 요청에 `User-Agent`(Safari 18.3.1 문자열), `Origin`, `Referer` 를 붙입니다 (pyicloud `base.py:131`).

idmsa 요청에는 아래를 더 붙입니다 (pyicloud `base.py:138` `_AUTH_HEADERS_JSON`, `_auth_protocol.py:16` `build_auth_headers`).

| 머리글 | 값 |
| --- | --- |
| `Accept` | `application/json, text/javascript` |
| `Content-Type` | `application/json` |
| `X-Apple-OAuth-Client-Id`, `X-Apple-Widget-Key` | `d39ba9916b7251055b22c7f910e2ea796ee65e98b2ddecea8f5dde8d9d1a815d` (`base.py:141`, `base.py:150`) |
| `X-Apple-OAuth-Client-Type` | `firstPartyAuth` |
| `X-Apple-OAuth-Redirect-URI` | `https://www.icloud.com` |
| `X-Apple-OAuth-Require-Grant-Code` | `true` |
| `X-Apple-OAuth-Response-Mode` | `web_message` |
| `X-Apple-OAuth-Response-Type` | `code` |
| `X-Apple-OAuth-State`, `X-Apple-Frame-Id` | client id. 처음 로그인할 때 만든 UUID 를 세션에 두고 계속 씁니다 (`base.py:375`) |
| `X-Apple-FD-Client-Info` | `{"U":<User-Agent>,"L":"en-US","Z":"GMT+00:00","V":"1.1","F":""}` |
| `Referer` | `https://idmsa.apple.com` |
| `scnt`, `X-Apple-ID-Session-Id`, `X-Apple-Auth-Attributes` | 앞 응답이 준 값 |

응답 머리글은 아래 칸으로 받아 둡니다 (pyicloud `const.py:10` `HEADER_DATA`, `session.py:228`).

| 응답 머리글 | 칸 | 저장 |
| --- | --- | --- |
| `scnt` | 다음 idmsa 요청에 그대로 | 저장 안 함 |
| `X-Apple-ID-Session-Id` | 다음 idmsa 요청에 그대로 | 저장 안 함 |
| `X-Apple-Auth-Attributes` | 다음 idmsa 요청에 그대로 | 저장 안 함 |
| `X-Apple-ID-Account-Country` | accountLogin 의 `accountCountryCode` | `accountCountry` |
| `X-Apple-Session-Token` | accountLogin 의 `dsWebAuthToken` | `sessionToken` |
| `X-Apple-TwoSV-Trust-Token` | signin/complete 의 `trustTokens`, accountLogin 의 `trustToken` | `trustToken` |

쿠키는 브라우저처럼 Domain, Path, Secure, Expires, Max-Age 를 지켜 저장하고 보냅니다. setup.icloud.com 이 `Domain=.icloud.com` 으로 주는 `X-APPLE-WEBAUTH-*`, `X-APPLE-DS-WEB-SESSION-TOKEN` 쿠키가 drivews, docws 요청을 통과시킵니다 (icloudpd `tests/vcr_cassettes/2fa_flow_valid_code.yml:107`). 만료 시각이 없는 쿠키도 저장합니다 (pyicloud `cookie_jar.py:47` `ignore_discard=True`).

## 로그인 순서 (`icloud auth`)

| # | 요청 | 보내는 것 | 받는 것 | 출처 |
| --- | --- | --- | --- | --- |
| 1 | `GET /appleauth/auth/authorize/signin` | query `frame_id`, `iframeid`, `state` = client id, `client_id` = widget key, `skVersion=7`, `response_type=code`, `redirect_uri`, `response_mode=web_message`, `authVersion=latest` | `scnt`, 쿠키 | pyicloud `base.py:700` |
| 2 | `POST /appleauth/auth/signin/init` | `{"a": base64(A), "accountName": Apple ID, "protocols": ["s2k","s2k_fo"]}` | `{"salt","b","c","iteration","protocol"}`. 본문은 JSON 인데 `Content-Type` 이 `text/html` 일 수 있습니다 | pyicloud `base.py:733`, `base.py:752`; icloudpd vcr `2fa_flow_valid_code.yml:30` |
| 2a | 2 가 400 이고 `serviceErrors[].code == "-900007"` 이면 새 a 로 한 번 더 보냅니다 | | | icloudpd `pyicloud_ipd/base.py:70`, `:442` |
| 3 | `POST /appleauth/auth/signin/complete?isRememberMeEnabled=true` | `{"accountName","c","m1","m2","rememberMe":true,"trustTokens":[저장한 신뢰 토큰]}` | 200 (2단계 인증 없이 됨), 409 (2단계 인증 필요), 401 (비밀번호 틀림), 412 (아래) | pyicloud `base.py:770`, `base.py:779` |
| 3a | 3 이 412 면 `POST /appleauth/auth/repair/complete` `{}` | | | icloudpd `pyicloud_ipd/base.py:524`, `:544` |
| 4 | 3 이 200 이면 accountLogin (아래). `hsaTrustedBrowser` 가 true 면 끝, 아니면 5 로 | | | pyicloud `base.py:835`, `base.py:968` |
| 5 | 2단계 인증 (아래) | | | |
| 6 | `GET /appleauth/auth/2sv/trust` | | 응답 머리글 `X-Apple-TwoSV-Trust-Token`, `X-Apple-Session-Token` | pyicloud `base.py:1673`; icloudpd vcr `2fa_flow_valid_code.yml:334` |
| 7 | accountLogin. `hsaTrustedBrowser` 가 true 여야 합니다 | | | pyicloud `base.py:1665` `trust_session` |
| 8 | `POST /setup/ws/1/requestWebAccessState` (알림만) | | `isICDRSDisabled` 가 true 면 고급 데이터 보호가 켜진 계정 | pyicloud `base.py:1428`, `base.py:1436` |

accountLogin (pyicloud `base.py:835` `_authenticate_with_token`, `base.py:850`):

```
POST https://setup.icloud.com/setup/ws/1/accountLogin
{"accountCountryCode": <accountCountry>, "dsWebAuthToken": <sessionToken>, "extended_login": true, "trustToken": <trustToken 또는 "">}
```

응답에서 `dsInfo.dsid`, `webservices.drivews.url`, `webservices.docws.url`, `webservices.ckdatabasews.url`, `hsaTrustedBrowser` 를 씁니다. 세 주소 중 있는 것만 저장하고, 없는 주소는 그 주소를 쓰는 명령이 알립니다 (Drive 주소가 없으면 `ls`, `get`, `sync` 만 멈춥니다) (pyicloud `base.py:547` `_update_state`). `termsUpdateNeeded` 가 true 면 약관 동의가 필요하다고 알리고 멈춥니다. pyicloud 는 `--accept-terms` 로 동의까지 보내지만 (`base.py:513`) 이 CLI 는 Apple 에 아무것도 바꾸지 않으므로 보내지 않습니다.

## 2단계 인증

| # | 요청 | 내용 | 출처 |
| --- | --- | --- | --- |
| 1 | `GET /appleauth/auth` (`Accept: text/html`) | HTML 의 `<script type="application/json" class="boot_args">` JSON 에서 `direct.twoSV.phoneNumberVerification.trustedPhoneNumbers` 나 `direct.twoSV.bridgeInitiateData.phoneNumberVerification.trustedPhoneNumbers` 를 읽습니다. 번호마다 `id`, `obfuscatedNumber` | icloudpd `pyicloud_ipd/sms.py:63`, `:73`; pyicloud `base.py:1010` |
| 2 | `PUT /appleauth/auth/verify/trusteddevice/securitycode` (본문 없음) | 신뢰하는 기기로 코드를 보내 달라고 합니다. 실패해도 계속합니다 | icloudpd `pyicloud_ipd/base.py:732`, `:754`, `icloudpd/authentication.py:207` |
| 3 | `POST /appleauth/auth/verify/trusteddevice/securitycode` | `{"securityCode":{"code":"123456"}}`. 2xx 면 맞음. 409 라도 본문 `securityCode.valid` 가 true 면 맞음. 틀리면 400 과 `service_errors[].code == "-21669"` | pyicloud `base.py:1595`, `_auth_protocol.py:43`; icloudpd `pyicloud_ipd/base.py:879`, vcr `2fa_flow_invalid_code.yml` |
| 4 | SMS: `PUT /appleauth/auth/verify/phone` | `{"phoneNumber":{"id":<id>},"mode":"sms"}` | icloudpd `pyicloud_ipd/sms.py:174` |
| 5 | SMS: `POST /appleauth/auth/verify/phone/securitycode` | `{"phoneNumber":{"id":<id>},"securityCode":{"code":"..."},"mode":"sms"}`. 2xx 는 `valid` 가 false 가 아니면 맞음, 2xx 가 아니면 `valid` 가 true 일 때만 맞음, `tooManyCodesValidated`, `securityCodeLocked` 는 잠김. 412 와 `X-Apple-Repair-Session-Token` 머리글도 맞음 | icloudpd `pyicloud_ipd/sms.py:195`, `pyicloud_ipd/base.py:863`; pyicloud `base.py:1629`, `_auth_protocol.py:57` |

기기에 코드가 뜨지 않으면 그 기기에서 직접 만든 코드를 3 으로 보냅니다 (설정 > 내 이름 > 로그인 및 보안 > 확인 코드 받기). pyicloud CLI 도 코드 보내기에 실패하면 같은 확인 요청으로 기기에 뜬 코드를 받습니다 (`cli/context.py:478` `use_existing_trusted_device_code`).

하지 않는 것:

- pyicloud 의 trusted-device bridge (`hsa2_bridge.py`, `websocket.push.apple.com` 웹소켓과 EC 서명으로 기기에 알림을 띄우는 길). icloudpd 처럼 2 의 PUT 만 보냅니다.
- 보안 키(FIDO2) 계정 (pyicloud `base.py:1318` `confirm_security_key`).
- 예전 2단계 확인(2SA, `listDevices`, `sendVerificationCode`).

## 세션 이어 쓰기 (`ls`, `get`, `sync`)

pyicloud `base.py:466` `_try_reuse_cached_session`, `base.py:907` `_validate_token` 순서입니다.

1. 쿠키에 `X-APPLE-WEBAUTH-TOKEN` 이 있으면 `POST /setup/ws/1/validate` 에 본문 `null` 을 보냅니다 (`base.py:916`). 2xx 이고 `hsaTrustedBrowser` 가 true 면 그대로 씁니다. 응답이 `webservices` 를 주면 바꿔 둡니다. 0.1.0 이 저장한 세션(`drivews`, `docws` 만)은 여기서 `ckdatabasews` 를 받아 명령이 끝날 때 저장합니다.
2. 아니면 accountLogin 에 저장한 세션 토큰과 신뢰 토큰을 보냅니다 (`base.py:835`). 2xx 이고 `hsaTrustedBrowser` 가 true 면 새 쿠키로 이어 씁니다. 2단계 인증을 묻지 않습니다.
3. 2 가 4xx 거나 신뢰하지 않는 세션이면 세션이 끝난 것입니다. 끝 코드 2 와 `icloud auth -a <이름> --user <Apple ID>` 를 찍습니다.

5xx 와 연결 실패는 세션이 끝났다는 뜻이 아니므로 끝 코드 1 입니다 (pyicloud `base.py:478` 주석). 쿠키가 끝난 `validate` 는 421 을 줍니다 (icloudpd vcr `auth_invalid_session_421.yml`). Node 의 fetch 는 421 을 받으면 같은 요청을 한 번 더 보냅니다.

비밀번호를 저장하지 않으므로 pyicloud 처럼 SRP 를 다시 하지는 못합니다. 세션 토큰이 끝나면 `icloud auth` 를 다시 실행합니다. 그때 신뢰 토큰이 살아 있으면 비밀번호만 묻고 2단계 인증은 건너뜁니다 (signin/complete 의 `trustTokens`).

## SRP

pyicloud 는 pysrp 를 `srp.rfc5054_enable()`, `srp.no_username_in_x()`, `hash_alg=srp.SHA256`, `ng_type=srp.NG_2048` 로 씁니다 (pyicloud `base.py:716`, `:717`, `:722`). 사용자 이름 I 는 Apple ID 입니다.

비밀번호 키 P (pyicloud `srp_password.py:33`, icloudpd `pyicloud_ipd/base.py:411`):

```
d = SHA256(utf8(password))            # s2k
d = ascii(hex(SHA256(utf8(password)))) # s2k_fo (소문자 16진 64글자)
P = PBKDF2-HMAC-SHA256(d, salt, iteration, 32)
```

`salt`, `iteration`, `protocol` 은 signin/init 응답의 값입니다 (pyicloud `base.py:752`, 키 길이 32 는 `base.py:757`).

SRP-6a (pysrp `srp/_pysrp.py`). `bytes(n)` 은 앞의 0 이 없는 big-endian, `PAD(x)` 는 256바이트로 앞을 0 으로 채운 것, `|` 는 이어 붙이기입니다.

| 값 | 식 | 출처 |
| --- | --- | --- |
| N, g | RFC 5054 2048-bit 군, g = 2 | `_pysrp.py:61` |
| a | 256바이트 난수, 맨 윗비트를 켬 | `_pysrp.py:165` `get_random_of_length` |
| A | g^a mod N | `_pysrp.py:350` `User.__init__` |
| k | H(N \| PAD(g)) | `_pysrp.py:358`, `_pysrp.py:181` (width 가 있으면 PAD) |
| u | H(PAD(A) \| PAD(B)) | `_pysrp.py:420` |
| x | H(salt \| H(":" \| P)). no_username_in_x 라 ":" 앞에 이름이 없습니다 | `_pysrp.py:214` |
| S | (B - k*g^x)^(a + u*x) mod N | `_pysrp.py:430` |
| K | H(bytes(S)) | `_pysrp.py:432` |
| M1 | H(H(bytes(N)) xor H(PAD(g)) \| H(I) \| salt \| bytes(A) \| bytes(B) \| K) | `_pysrp.py:201` `HNxorg`, `_pysrp.py:236` `calculate_M` |
| M2 | H(bytes(A) \| M1 \| K) | `_pysrp.py:250` `calculate_H_AMK` |

B mod N 이 0 이거나 u 가 0 이면 멈춥니다 (`_pysrp.py:405` `process_challenge`). signin/complete 에는 `m1` = base64(M1), `m2` = base64(M2) 를 보냅니다.

### 시험 벡터

[srp_vector.py](srp_vector.py) 는 위 식을 hashlib 과 pow 만으로 옮겨 정한 a, b, salt 로 A, B, P, M1, M2 를 찍고, 서버 쪽 식 (A*v^u)^b 로 구한 S 가 클라이언트 S 와 같은지 확인합니다. `test/srp.test.js` 가 그 값을 씁니다.

```sh
python3 -I docs/srp_vector.py
```

## Drive

drivews, docws, ckdatabasews 요청에는 query `clientBuildNumber=2534Project66`, `clientMasteringNumber=2534B22`, `clientId`, `dsid` 를 붙입니다 (pyicloud `base.py:165` `_PARAMS`, `base.py:547`).

| 일 | 요청 | 출처 |
| --- | --- | --- |
| 폴더 목록 | `POST {drivews}/retrieveItemDetailsInFolders` 본문 `[{"drivewsid": <id>, "partialData": false}]`. 응답 배열의 첫 칸에 `items`, `numberOfItems`. 읽지 못하면 `status` (`ID_INVALID` 등) | pyicloud `services/drive.py:63`, `:70`, `:76` |
| Drive 맨 위 | drivewsid `FOLDER::com.apple.CloudDocs::root` | `services/drive.py:28` |
| 앱 보관함 | `GET {drivews}/retrieveAppLibraries` → `items` 에 `type: "APP_LIBRARY"` 항목. drivewsid 는 `FOLDER::<컨테이너>::documents` (Obsidian 이면 `FOLDER::iCloud.md.obsidian::documents`), `zone` 은 컨테이너 | `services/drive.py:122`, `:125`; pyicloud `tests/const/const_drive.py` |
| 내려받을 주소 | `GET {docws}/ws/<zone>/download/by_id?document_id=<docwsid>` → `data_token.url` (없으면 `package_token.url`) | `services/drive.py:84`, `:97`, `:113` |
| 내용 | 위 주소를 GET. pyicloud 처럼 같은 query 를 붙입니다 | `services/drive.py:115` |
| 0바이트 파일 | docws 가 400 을 주므로 묻지 않고 빈 파일을 만듭니다 | `services/drive.py:581` |

항목 모양 (pyicloud `tests/const/const_drive.py`): `drivewsid`, `docwsid`, `zone`, `name`, `extension`(있으면 이름 뒤에 `.확장자`, `services/drive.py:469`), `type`(`FOLDER`, `FILE`, `APP_LIBRARY`), `size`, `dateModified`, `etag`(파일은 `2k::2j` 같은 모양). CLI 는 이것을 `DriveNode` `{ id(docwsid), drivewsid, zone, type(folder|file|app_library), name, size, modified, etag }` 로 바꿉니다 (`src/drive.js`). 모르는 type 이나 `/`, `..` 처럼 로컬 경로로 쓸 수 없는 이름은 버리고 알립니다.

`numberOfItems` 가 받은 `items` 보다 크면 목록이 잘린 것으로 보고 멈춥니다. sync 가 없는 파일로 보고 지우지 않게 하려는 것입니다.

Drive 에 쓰는 요청(`upload/web`, `update/documents`, `createFolders`, `deleteItems`, `renameItems`, `moveItems`, pyicloud `services/drive.py:131` 이후)은 쓰지 않습니다.

## 고급 데이터 보호

고급 데이터 보호를 켠 계정은 웹 접근에 PCS 동의(`enableDeviceConsentForPCS`, `requestPCS`)가 필요합니다 (pyicloud `base.py:1428`). 이 CLI 는 그 요청을 보내지 않고, `icloud auth` 가 `requestWebAccessState` 의 `isICDRSDisabled` 로 알리기만 합니다.

## 미리 알림

업그레이드된 미리 알림(iOS 13 이후)은 CloudKit 컨테이너 `com.apple.reminders` 의 개인 데이터베이스, zone `Reminders` 에 있습니다. CalDAV 와 `webservices.reminders` 의 `/rd/` 끝점(pyicloud 의 예전 미리 알림 서비스)은 업그레이드된 미리 알림을 보지 못합니다. 아래 줄 번호는 pyicloud 의 `services/reminders/`(`R/`)와 `common/cloudkit/`(`CK/`) 입니다.

### 받기 (`icloud reminders lists`, `list`)

| 일 | 요청 | 출처 |
| --- | --- | --- |
| 바뀐 레코드 받기 | `POST {ckdatabasews}/database/1/com.apple.reminders/production/private/changes/zone`. query 는 Drive 와 같고, 본문은 JSON 이지만 `Content-Type: text/plain` 으로 보냅니다. 본문 `{"zones":[{"zoneID":{"zoneName":"Reminders"},"syncToken":<앞 응답의 syncToken>}],"resultsLimit":200}`. 처음에는 `syncToken` 을 넣지 않습니다 | `R/_reads.py:72`, `:242`; `CK/models.py:1055`, `:1077` |
| 응답 | `zones[0]` 의 `records`, `syncToken`, `moreComing`. `moreComing` 이 true 면 받은 `syncToken` 으로 다시 보냅니다. null 은 false 로 봅니다 | `CK/models.py:1029` |
| 지운 레코드 | `records` 안의 `{"recordName", "deleted": true}` (`recordType`, `fields` 없음). 앞서 받은 같은 이름의 레코드를 뺍니다 | `CK/models.py:754`, `R/_reads.py:267` |
| 레코드 오류 | `records` 안의 `{"recordName", "serverErrorCode", "reason"}`. 건너뜁니다 | `CK/models.py:740`, `R/_reads.py:275` |
| zone 오류 | HTTP 200 이고 `zones[0]` 이 `{"serverErrorCode", "reason"}`. HTTP 오류 본문에 올 때도 있습니다. `ZONE_NOT_FOUND` 는 미리 알림 zone 이 없는 계정, `AUTHENTICATION_FAILED`, `AUTHENTICATION_REQUIRED` 는 세션이 끝난 것(끝 코드 2)으로 봅니다 | `CK/client.py:436`, `:505`, `:524` |

`syncToken` 은 한 번 실행하는 동안만 씁니다. 실행 사이에 레코드나 `syncToken` 을 저장하지 않으므로 매번 zone 전체를 처음부터 받습니다. 같은 `syncToken` 으로 `moreComing` 이 이어지면 멈춥니다.

pyicloud 는 `zoneID` 에 `zoneType`, zone 항목에 `desiredKeys`, `desiredRecordTypes` 도 넣습니다 (`CK/models.py:1055`, `R/_constants.py:5`). 이 CLI 는 넣지 않고 `List`, `Reminder` 가 아닌 레코드(`Alarm`, `Hashtag`, `ListSection` 등)는 버립니다.

### 칸

칸 값은 `{"type", "value"}` 입니다. `TIMESTAMP` 는 epoch 밀리초, `REFERENCE` 는 `{"recordName", "action", "zoneID"}` 입니다. 0001년 같은 아주 이른 `TIMESTAMP` 는 빈 날짜라서 1900년 전 값은 없는 것으로 봅니다 (`CK/models.py:35`, `:42`).

`List` 레코드 (`R/_mappers.py:155`):

| 칸 | 타입 | 쓰는 곳 |
| --- | --- | --- |
| `Name` | `STRING` | 목록 이름 |
| `Deleted` | `INT64` 0/1 | 1 이면 지운 목록. 목록과 그 안의 미리 알림을 뺍니다 (`R/_mappers.py:174`) |
| `IsGroup` | `INT64` 0/1 | 1 이면 목록 그룹(폴더). 목록으로 보지 않습니다 (`R/_mappers.py:173`) |

`Reminder` 레코드 (`R/_mappers.py:213`, `R/_writes.py:570`):

| 칸 | 타입 | 쓰는 곳 |
| --- | --- | --- |
| `TitleDocument`, `NotesDocument` | `ENCRYPTED_BYTES` (base64) | 제목, 메모. 아래 [문서 칸](#문서-칸) |
| `List` | `REFERENCE` | 목록. `recordName` 은 `List/` 로 시작할 수 있어, 한쪽에만 붙어 있어도 같은 목록으로 봅니다 (`R/_writes.py:584`) |
| `ParentReminder` | `REFERENCE` | 하위 항목의 부모 (`R/_mappers.py:295`) |
| `Completed`, `CompletionDate` | `INT64` 0/1, `TIMESTAMP` | 끝났는지와 끝낸 시각 |
| `DueDate`, `AllDay`, `TimeZone` | `TIMESTAMP`, `INT64` 0/1, `STRING`(IANA) | 기한. 아래 표 |
| `Priority` | `INT64` | 0 없음, 1 높음, 5 중간, 9 낮음 (`docs/services/reminders.md:102`). CLI 는 1~4 를 높음, 6~9 를 낮음으로 봅니다 |
| `Flagged` | `INT64` 0/1 | 깃발 |
| `Deleted` | `INT64` 0/1 | 1 이면 최근 삭제된 항목. 뺍니다 (`R/_writes.py:850`) |
| `CreationDate`, `LastModifiedDate` | `TIMESTAMP` | 없으면 레코드의 `created.timestamp`, `modified.timestamp` (`R/_mappers.py:213`, `:217`) |

기한 (`R/_writes.py:74`, `:594`, `docs/services/reminders.md:278`):

| 꼴 | 칸 | CLI 가 읽는 법 |
| --- | --- | --- |
| 시각과 시간대 | `TimeZone` 이 있음 | `DueDate` 가 그 순간입니다 |
| floating 시각 | `TimeZone` 이 없고 `AllDay` 0 | Apple 기기는 `DueDate` 를 UTC 로 푼 날짜와 시:분을 그 기기의 로컬 시각으로 보여 줍니다. CLI 도 그 날짜와 시:분을 이 컴퓨터의 로컬 시각으로 봅니다 |
| 하루 종일 | `AllDay` 1, `TimeZone` 없음 | `DueDate` 는 그 날 UTC 0시입니다. UTC 날짜(`YYYY-MM-DD`)로 읽습니다. pyicloud 가 이렇게 쓰고 실제 계정에서 그대로 돌아오는 것을 확인합니다 (`examples/example_reminders.py:640`, `:710`) |

### 문서 칸

`TitleDocument`, `NotesDocument` 는 base64 를 풀면 zlib(`78 9c`) 이나 gzip 으로 압축한 protobuf 입니다 (`R/_protocol.py:365`, 압축은 `:525`). 구조는 Apple Notes 와 같은 CRDT 문서입니다 (`R/protobuf/reminders.proto`, `R/protobuf/typedef.py:3`).

| 메시지 | 필드 |
| --- | --- |
| `versioned_document.Document` | 1 `serializationVersion`, 2 `version` (여럿, `Version`) |
| `versioned_document.Version` | 1 `serializationVersion`, 2 `minimumSupportedVersion`, 3 `data` (bytes, `topotext.String`) |
| `topotext.String` | 2 `string`, 3 `substring` (여럿), 4 `timestamp`, 5 `attributeRun` (여럿), 6 `attachment` (여럿) |

글자는 `data` 가 있는 첫 `Version` 의 `String.string` 입니다. pyicloud 도 `version[0]` 만 씁니다 (`R/_protocol.py:393`). `string` 에는 지운 글자가 빠져 있습니다 (`R/_protocol.py:457`). `attributeRun` 은 엄격하게 풀면 실패하는 실제 문서가 있어 (`R/_protocol.py:422`) CLI 는 `String` 의 맨 위 필드만 읽고 `attributeRun` 안은 풀지 않습니다 (`src/crdt.js`). 첨부 자리 글자 U+FFFC 는 뺍니다.

### 쓰지 않는 요청

미리 알림을 만들고 고치고 지우는 요청(`records/modify`, pyicloud `R/_writes.py`)과 목록 하나를 묻는 `records/query`(`R/_reads.py:409`)는 쓰지 않습니다.
