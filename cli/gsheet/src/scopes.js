// gsheet 가 Google에 달라고 하는 권한(scope)은 이 파일에서만 정한다.
// 모두 꼭 필요한 권한이다. 하나라도 빠지면 `gsheet auth` 는 로그인 토큰을 저장하지 않는다.
// 값은 Google 권한 화면에 뜨는 이름이다. 화면 문구는 짐작이라 scope 이름을 함께 쓴다.
const G = 'https://www.googleapis.com/auth/';

export const SCOPES = {
  // show, read, append, write
  [`${G}spreadsheets`]: "'Google Sheets 스프레드시트 모두 보기, 수정, 생성, 삭제'(spreadsheets)",
  // list: Sheets API 에는 목록이 없어 Drive API 로 찾는다.
  [`${G}drive.metadata.readonly`]: "'Google Drive 파일의 정보 보기'(drive.metadata.readonly)",
};
