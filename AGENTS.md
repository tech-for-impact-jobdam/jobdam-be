# AGENTS.md

## Production data: NestJS Observe

This app reports its traces, errors, logs and metrics to [NestJS Observe](https://observe.nestjs.com) through `ObserveModule` in `src/app.module.ts`. Its key pair comes from `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` in `.env`, which `npx @nestjs/observe link` writes.

When a task depends on how the app behaves in production - an error users hit, a slow endpoint, a failing job, whether a release made things worse - work from that data, not from the code alone:

- The Observe MCP server answers those questions directly: errors with their traces and logs, slow operations, jobs, and what a release changed (`find_regressions`, `diff_release`). It is included on the Pro plan and above. In Claude Code: `claude mcp add observe --transport http https://observe-api.nestjs.com/mcp`, and the client opens a browser to approve. Other clients: https://www.observe.nestjs.com/documentation/mcp
- Without it, the user can open the request or error in the Observe dashboard and click **Copy agent prompt**, which hands over that page's trace, stack and logs as text.

## 팀 개발 지침

작업은 필요한 범위로 작게 나누고 구현은 단순하게 유지한다. `main`은 항상 빌드와 테스트를 통과하고 실행할 수 있는 상태로 유지한다.

### 브랜치와 커밋

- 최신 `origin/main`에서 작업별 브랜치를 만든다. `main`에는 PR로 병합하고 병합한 브랜치는 삭제한다.
- 브랜치 이름은 `type/short-description` 형식으로 쓴다. 영문 소문자를 사용하고 단어는 하이픈으로 잇는다. 예시는 `feat/job-search`, `fix/health-timeout`, `docs/readme-setup`이다.

```powershell
git checkout main
git pull --ff-only
git checkout -b feat/qr-decode
```

- 한 커밋에는 하나의 논리적 변경을 담는다. 제목은 `type: what you did` 형식으로 50자 안팎으로 쓰고 끝에 마침표를 붙이지 않는다. 타입은 `feat`, `fix`, `docs`, `refactor`, `chore`, `test` 중에서 고른다.

```text
feat: add QR decode function
fix: handle denied camera permission
docs: add setup steps to README
```

- 하루 작업을 마치기 전에 작업 브랜치를 원격에 푸시한다. `.env`, API 키, `venv/`, `node_modules/`, 빌드 결과물, 대용량 데이터 파일은 커밋에서 제외한다. 키를 푸시했다면 즉시 팀에 알리고 해당 키를 폐기한다.

### 코드와 검증

- 코드 식별자는 영어로 짓고 주석은 한국어로 써도 된다. URL과 임곗값은 환경 변수나 설정 파일에서 읽고, 비밀 키는 환경 변수로 주입한다.
- TypeScript를 수정하면 커밋 전에 `pnpm run format`을 실행한다. 이 명령은 `src/`와 `test/` 전체에 적용되므로 커밋할 때 작업과 무관한 포맷 변경이 섞였는지 확인한다.
- API를 변경하면 `pnpm run lint`, `pnpm run build`, `pnpm run test`, `pnpm run test:e2e`로 검증한다. e2e 테스트에서는 합의한 성공·오류 예시의 HTTP 상태 코드와 응답 본문을 확인한다.

### 로그인 세션과 접근 권한

- 로그인이 필요한 **모든 API**에 `@UseGuards(SessionAuthGuard)`와 Swagger용 `@ApiCookieAuth()`를 적용한다. 기능 모듈은 `AuthModule`을 import한다. 컨트롤러의 모든 경로가 회원 전용이면 클래스에, 공개 경로가 섞여 있으면 보호할 핸들러에 붙인다.
- OTP 발송·번호 확인은 로그인 전에 호출한다. 가입 완료는 가입 전용 쿠키로 검증한다. 이 경로와 공개 API에는 로그인 가드를 적용하지 않는다.
- 가드를 통과한 핸들러는 `@Req() req: AuthenticatedRequest`의 `req.user.memberId`와 `req.user.role`을 사용한다. 가드와 요청 타입은 `src/auth/session-auth.guard.ts`에서 가져온다. 세션 쿠키와 공용 dev 테스트 계정의 개발자 키 검증은 가드가 담당한다.
- 역할·기관 소속·리소스 소유권은 API 계약에 따라 추가로 검사한다. 예를 들어 기관 일자리 수정은 로그인 회원의 역할을 확인하고, 해당 회원이 속한 기관의 일자리로 수정 범위를 제한한다.

### API 문서

- 공용 dev 문서와 예시는 공개된다. 실제 사용자 데이터나 키를 예시에 넣지 않는다. dev 키는 Nginx에서 검사한다.

- HTTP API를 추가하거나 수정하면 같은 PR에서 핸들러에 `@ApiIncludeEndpoint()`를 붙이고 `@ApiOperation`에 용도를 적는다. 성공 응답 데코레이터에 실제 상태 코드, 설명, 본문 스키마와 예시를 명시한다. 본문이 없는 응답은 상태 코드와 설명만 적는다.
- 경로·쿼리 파라미터, 요청 본문, 인증 조건과 오류 응답은 구현에 맞춰 적는다. DTO나 서비스만 수정해도 외부에 보이는 응답이 달라지면 해당 API 문서와 e2e 테스트를 함께 갱신한다.
- e2e 테스트에서 실제 응답의 상태 코드와 본문을 생성된 OpenAPI 문서와 대조한다. 고정 응답은 예시와 정확히 비교하고, ID나 시각처럼 달라지는 값은 필드와 타입을 검사한다.
- PR 검사는 컨트롤러 데코레이터와 핸들러 변경을 기준으로 문서 누락을 찾는다. 로컬에서는 `pnpm build` 후 `node scripts/check-swagger.mjs origin/main`으로 같은 검사를 실행한다.

### PR과 작업 기록

- PR 제목은 커밋 제목과 같은 형식으로 쓴다. 본문에는 무엇을 바꿨는지, 왜 필요한지, 어떻게 검증했는지 적는다. 검증은 실행한 명령과 결과를 쓰고, 생략한 항목이 있으면 이유를 남긴다.
- 사용자가 확인할 수 있는 동작이 달라지면 `CHANGELOG.md`의 `[Unreleased]` 아래 `Added`, `Changed`, `Fixed`, `Removed` 중 해당 항목에 한 줄을 추가한다.
- 작업한 날에는 `docs/worklog/YYYY-MM-DD-name.md`에 한 일, 막힌 점, 다음 할 일을 세 줄로 남긴다.
- 설치 방법, 환경 변수, 실행 절차가 바뀌면 같은 PR에서 `README.md`를 갱신한다. 새로 클론한 팀원이 안내를 따라 실행할 수 있는지 확인한다.
