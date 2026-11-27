# Changelog

## [Unreleased]

### Added

- 로컬 Swagger UI(`/docs`)에서 `GET /api/health`를 호출할 수 있다. PR에서는 추가·수정한 API의 문서 누락을 검사한다.
- `GET /api/health/db`로 MySQL 연결 상태를 확인할 수 있다(성공 200, DB 미설정·연결 실패 503). DB 스키마와 기준 데이터는 Drizzle 마이그레이션(`pnpm db:migrate`, Dev는 BE 배포 때 자동)으로 만든다.
- 공용 dev에서는 Swagger 문서를 공개하고 API 호출에 `X-Dev-Api-Key`를 사용한다. 세션 인증이 필요한 경로는 사용자 쿠키도 함께 사용한다.
