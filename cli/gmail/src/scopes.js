// gmail 가 Google에 달라고 하는 권한(scope)은 이 파일에서만 정한다.
// 모두 꼭 필요한 권한이다. 하나라도 빠지면 `gmail auth` 는 로그인 토큰을 저장하지 않는다.
// 값은 Google 권한 화면에 뜨는 이름이다. 화면 문구는 짐작이라 scope 이름을 함께 쓴다.
const G = 'https://www.googleapis.com/auth/';
// gmail.modify 는 읽기, 라벨, 읽음 표시, 보관, 휴지통, 임시 보관함, 보내기를 모두 할 수 있다 (영구 삭제는 못 한다).
export const MODIFY_SCOPE = `${G}gmail.modify`;

export const SCOPES = {
  [MODIFY_SCOPE]: "'Gmail 이메일 읽기, 작성, 보내기'(gmail.modify)",
};
