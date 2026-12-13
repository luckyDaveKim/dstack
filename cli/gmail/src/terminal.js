// 메일 제목, 보낸 사람, 본문, 공유받은 Drive 파일 이름, 미리 알림 제목처럼 바깥 사람이 정한 글자를 터미널에 찍기 전에 거른다.
// ESC 같은 제어 문자를 그대로 찍으면 보낸 사람이 화면을 지우거나 글자를 숨기고 줄을 꾸며 넣을 수 있고,
// 터미널에 따라 클립보드도 쓴다(OSC 52).
// 원본은 cli/shared/terminal.js 이고 각 CLI 의 src/terminal.js 는 그 복사본이다. 고칠 때는 원본을 고치고 `node cli/shared/sync.mjs` 로 복사한다.

// 탭(\x09)과 줄바꿈(\x0a)을 뺀 C0, DEL, C1 제어 문자.
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;
const hex = (ch) => `\\x${ch.charCodeAt(0).toString(16).padStart(2, '0')}`;

/** 사람이 읽을 출력. CRLF 는 줄바꿈 하나로, 남은 제어 문자는 보이는 표기(ESC 는 \x1b)로 바꾼다. */
export const safeText = (s) => String(s).replace(/\r\n/g, '\n').replace(CONTROL, hex);

/**
 * 프로그램이 읽을 JSON 출력. JSON.stringify 는 C0 를 \u00NN 으로 쓰지만 DEL, C1 은 날것으로 둔다.
 * 그것도 \u00NN 으로 쓴다. JSON.parse 결과는 원래 값 그대로라 읽는 쪽은 바뀌는 것이 없고,
 * 사람이 --json 출력을 터미널에 그대로 띄워도 제어 문자가 터미널에 닿지 않는다.
 * 날것의 DEL, C1 은 JSON 문자열 안에만 있을 수 있으므로 글자 전체에서 바꿔도 된다.
 */
export const safeJson = (s) => s.replace(/[\x7f-\x9f]/g, (ch) => `\\u00${ch.charCodeAt(0).toString(16)}`);
