# Changelog

## [Unreleased]

### Changed

- Swagger의 번호 확인 요청 예시에 개발용 테스트 코드 `"020718"`을 표시한다.

- Swagger의 Authorize 창에서 자동 설정되는 가입 쿠키의 수동 입력칸을 제거했다.

- 로컬 Swagger와 개발자 키로 인증한 공용 dev Swagger에서 번호 확인·가입 시 브라우저 쿠키가 자동 설정되고 로그아웃 시 삭제된다. 응답 본문에도 기존 토큰이 반환된다.

- 로컬과 공용 dev에서 010 번호로 실제 문자를 발송한다. 공용 dev의 000 테스트 계정은 인증과 세션 사용 시 검증된 개발자 키가 필요하다.

### Added

- 시니어는 현재 약관 동의를 조회하고, 로그인 회원은 마케팅 동의를 변경하거나 본인의 동의·프로필 공개 이력을 조회할 수 있다.

- 공통 `SessionAuthGuard`를 통과한 API는 `req.user`에서 로그인 회원 ID와 역할을 읽을 수 있다.

- Swagger에 인증 API 7개와 MySQL 헬스체크의 요청·응답, 가입·로그인 쿠키 사용법을 추가했다.

- 로컬 Swagger UI(`/docs`)에서 `GET /api/health`를 호출할 수 있다. PR에서는 추가·수정한 API의 문서 누락을 검사한다.
- `GET /api/health/db`로 MySQL 연결 상태를 확인할 수 있다(성공 200, DB 미설정·연결 실패 503). DB 스키마와 기준 데이터는 Drizzle 마이그레이션(`pnpm db:migrate`, Dev는 BE 배포 때 자동)으로 만든다.
- 공용 dev에서는 Swagger 문서를 공개하고 API 호출에 `X-Dev-Api-Key`를 사용한다. 세션 인증이 필요한 경로는 사용자 쿠키도 함께 사용한다.
