# iCloud 웹 API 메모

icloud CLI 가 따르는 Apple 비공개 웹 API 의 요청 모양과 그 출처입니다. Apple 이 문서로 내지 않은 API 라서 아래 저장소의 코드를 기준으로 삼았습니다. 줄 번호는 아래 커밋 기준입니다.

| 저장소 | 커밋 | 무엇에 썼나 |
| --- | --- | --- |
| [timlaing/pyicloud](https://github.com/timlaing/pyicloud) | `4d89ae6439294d0224f08641c9f9e84036769aed` | 로그인 순서, 머리글, SRP 비밀번호 키, 2단계 인증 확인, 신뢰, accountLogin, 세션 이어 쓰기, Drive |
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

응답에서 `dsInfo.dsid`, `webservices.drivews.url`, `webservices.docws.url`, `hsaTrustedBrowser` 를 씁니다 (pyicloud `base.py:547` `_update_state`). `termsUpdateNeeded` 가 true 면 약관 동의가 필요하다고 알리고 멈춥니다. pyicloud 는 `--accept-terms` 로 동의까지 보내지만 (`base.py:513`) 이 CLI 는 Apple 에 아무것도 바꾸지 않으므로 보내지 않습니다.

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

1. 쿠키에 `X-APPLE-WEBAUTH-TOKEN` 이 있으면 `POST /setup/ws/1/validate` 에 본문 `null` 을 보냅니다 (`base.py:916`). 2xx 이고 `hsaTrustedBrowser` 가 true 면 그대로 씁니다. 응답이 `webservices` 를 주면 바꿔 둡니다.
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

drivews, docws 요청에는 query `clientBuildNumber=2534Project66`, `clientMasteringNumber=2534B22`, `clientId`, `dsid` 를 붙입니다 (pyicloud `base.py:165` `_PARAMS`, `base.py:547`).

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
