// gcal 가 Google에 달라고 하는 권한(scope)은 이 파일에서만 정한다.
// 모두 꼭 필요한 권한이다. 하나라도 빠지면 `gcal auth` 는 로그인 토큰을 저장하지 않는다.
// 값은 Google 권한 화면에 뜨는 이름이다. 화면 문구는 짐작이라 scope 이름을 함께 쓴다.
const G = 'https://www.googleapis.com/auth/';

export const SCOPES = {
  [`${G}calendar`]: "'Google Calendar를 사용하여 액세스할 수 있는 모든 캘린더 보기, 수정, 공유, 영구 삭제'(calendar)",
};
