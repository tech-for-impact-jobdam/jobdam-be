<p align="center">
  <a href="http://nestjs.com/" target="blank"><img src="https://nestjs.com/img/logo-small.svg" width="120" alt="Nest Logo" /></a>
</p>

[circleci-image]: https://img.shields.io/circleci/build/github/nestjs/nest/master?token=abc123def456
[circleci-url]: https://circleci.com/gh/nestjs/nest

  <p align="center">A progressive <a href="http://nodejs.org" target="_blank">Node.js</a> framework for building efficient and scalable server-side applications.</p>
    <p align="center">
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/v/@nestjs/core.svg" alt="NPM Version" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/l/@nestjs/core.svg" alt="Package License" /></a>
<a href="https://www.npmjs.com/~nestjscore" target="_blank"><img src="https://img.shields.io/npm/dm/@nestjs/common.svg" alt="NPM Downloads" /></a>
<a href="https://circleci.com/gh/nestjs/nest" target="_blank"><img src="https://img.shields.io/circleci/build/github/nestjs/nest/master" alt="CircleCI" /></a>
<a href="https://discord.gg/G7Qnnhy" target="_blank"><img src="https://img.shields.io/badge/discord-online-brightgreen.svg" alt="Discord"/></a>
<a href="https://opencollective.com/nest#backer" target="_blank"><img src="https://opencollective.com/nest/backers/badge.svg" alt="Backers on Open Collective" /></a>
<a href="https://opencollective.com/nest#sponsor" target="_blank"><img src="https://opencollective.com/nest/sponsors/badge.svg" alt="Sponsors on Open Collective" /></a>
  <a href="https://paypal.me/kamilmysliwiec" target="_blank"><img src="https://img.shields.io/badge/Donate-PayPal-ff3f59.svg" alt="Donate us"/></a>
    <a href="https://opencollective.com/nest#sponsor"  target="_blank"><img src="https://img.shields.io/badge/Support%20us-Open%20Collective-41B883.svg" alt="Support us"></a>
  <a href="https://twitter.com/nestframework" target="_blank"><img src="https://img.shields.io/twitter/follow/nestframework.svg?style=social&label=Follow" alt="Follow us on Twitter"></a>
</p>
  <!--[![Backers on Open Collective](https://opencollective.com/nest/backers/badge.svg)](https://opencollective.com/nest#backer)
  [![Sponsors on Open Collective](https://opencollective.com/nest/sponsors/badge.svg)](https://opencollective.com/nest#sponsor)-->

## Description

[Nest](https://github.com/nestjs/nest) framework TypeScript starter repository.

## Project setup

증빙 사진 업로드(`POST /v1/seniors/me/evidence-files`)는 사진을 `EVIDENCE_STORAGE_DIR`(기본 `./storage/evidence`)에 저장하고 CLOVA OCR로 글자를 인식합니다. 글자 인식을 쓰려면 `.env`에 `CLOVA_OCR_INVOKE_URL`과 `CLOVA_OCR_SECRET`을 넣으세요. 값이 없어도 업로드는 되고 `ocr.status`만 `FAILED`가 됩니다.

프로필 인터뷰의 추가 질문·경력 추출·음성 인식 API(`POST /v1/seniors/me/interview/follow-up`, `POST /v1/seniors/me/interviews/extract`, `POST /v1/seniors/me/interview/transcribe`)는 OpenAI를 부릅니다. `.env`에 `OPENAI_API_KEY`를 넣고, 모델을 바꿀 때만 `OPENAI_MODEL`(기본 `gpt-5-mini`)을 지정하세요. 음성 인식 모델은 `OPENAI_STT_MODEL`(선택, 기본 `gpt-4o-mini-transcribe`)로 바꿉니다. 키가 없으면 세 API만 `502 UPSTREAM_ERROR`를 반환합니다.

recommendation 연결과 로컬 환경변수는 [recommendation 안내](docs/recommendation.md)를 참고하세요. `GET /api/health/recommendation`으로 BE → recommendation 통신을 확인합니다.

DB는 MySQL 8.0 + Drizzle ORM입니다. 로컬 설정은 [로컬 DB 안내](docs/local-mysql.md), 도구·계정·마이그레이션 규칙은 [DB 결정 기록](docs/database.md)을 참고하세요. 로컬 작업은 공용 Dev DB에 영향을 주지 않습니다.

```powershell
./scripts/setup-local-mysql.ps1   # 최초 1회
pnpm db:up
./scripts/setup-local-db.ps1      # 앱 DB·계정·.env DB 변수
pnpm db:migrate
pnpm start:dev
Invoke-RestMethod http://localhost:4000/api/health/db
```

```bash
$ pnpm install
```

## Compile and run the project

### 로컬에서 Swagger로 API 호출하기

저장소 루트에서 PowerShell로 실행합니다. 헬스체크에는 DB나 API 키가 필요하지 않습니다.

```powershell
pnpm install --frozen-lockfile
if (!(Test-Path .env)) { Copy-Item .env.example .env }
pnpm start:dev
```

1. 브라우저에서 [Swagger UI](http://localhost:4000/docs)를 엽니다. `PORT`를 설정했다면 주소의 포트를 바꿉니다.
2. `GET /api/health`를 펼치고 **Try it out** → **Execute**를 누릅니다.
3. **Server response**에서 상태 코드 `200`과 다음 JSON을 확인합니다.

```json
{ "status": "ok", "service": "jobdam-be" }
```

`pnpm start:dev`는 로컬 루프백에서 키 없이 Swagger를 사용할 수 있습니다.

### 기관 문의를 Swagger에서 확인하기

로컬 DB 설정을 마친 뒤 PowerShell에서 `$env:JOBDAM_DEPLOY_ENV='local'`, `pnpm db:migrate`, `pnpm start:dev`를 차례로 실행하세요. 시드는 슬롯마다 일반 문의 1건과 지정 문의 3건을 만듭니다. 이미 만든 문의의 상태와 메모는 보존합니다.

1. `POST /v1/auth/otp-challenges`에 역할 `ORG_STAFF`, `authType: "LOGIN"`, 기관 번호 `00000002000`을 보냅니다. 응답의 `phoneVerificationId`와 테스트 코드 `020718`로 `POST /v1/auth/otp-verifications`를 호출합니다. 팀원의 배정 슬롯이 1~9라면 전화번호 마지막 숫자를 바꾸세요.
2. `GET /v1/org/inquiries?limit=100`에서 `items[].id`를 고릅니다. 새 DB의 한 기관에는 전체 13건(일반 10건, 지정 3건)이 보입니다. 신규는 11건이고 그중 1건은 이미 읽은 지정 문의입니다.
3. 상세에서 `organizationId: null`이고 본인 슬롯인 일반 문의의 ID를 확인합니다. `PUT /v1/org/inquiries/{inquiryId}/read` 후 다른 기관 계정으로 같은 요청을 보내면 둘 다 204입니다. 두 상세의 `readAt`과 `readBy`는 같고 상태는 `RECEIVED`입니다. 첫 번째 기관의 지정 문의 ID는 두 번째 기관에서 404입니다.
4. 본인 슬롯 문의에 `PATCH`로 `{"memo":"오후 회신"}`을 보내고 `{"memo":null}`로 지워 보세요. `POST /v1/org/inquiries/{inquiryId}/transitions`에서 `{"status":"IN_PROGRESS"}`를 보낸 다음 `{"status":"COMPLETED"}`를 보낼 수 있습니다.
5. `GET /v1/org/inquiries?status=DONE&limit=1`에서 `nextCursor`를 다음 요청에 넣습니다. 각 행과 상세에는 `COMPLETED` 또는 `CLOSED`가 표시됩니다. 완료 탭 건수는 `counts.completed + counts.closed`입니다.

DB E2E는 마이그레이션을 적용한 별도 MySQL DB `jobdam_org_inquiries_qa`에서 `$env:ORG_INQUIRIES_MYSQL_TEST='1'`을 설정한 뒤 `pnpm run test:e2e`로 실행합니다.

### 공용 dev에서 Swagger로 API 호출하기

1. [dev Swagger UI](https://jobdam-api-dev.duckdns.org/docs)를 엽니다. 문서와 예시는 로그인 없이 볼 수 있습니다.
2. **Authorize → devApiKey**에 기존 dev API 키를 입력하고 **Authorize**를 누릅니다. 페이지를 새로 열면 키를 다시 입력합니다.
3. `GET /api/health`의 **Try it out → Execute**를 누릅니다. 올바른 키로 호출하면 `200`, 키가 없거나 틀리면 `401`입니다.

개인 로그인이 필요한 API에서는 같은 API 도메인에서 로그인해 발급받은 세션 쿠키도 필요합니다. 브라우저가 해당 쿠키를 요청에 함께 보냅니다. dev 키는 Nginx에서 확인하고, 개인 로그인과 권한은 BE에서 확인합니다.

공용 dev의 Compose에서만 `SWAGGER_ENABLED=true`를 지정합니다. 배포 이미지의 기본 설정에서는 문서 경로가 닫혀 있습니다.

### 로컬·dev 인증 테스트

로컬 BE의 `.env`에 `JOBDAM_DEPLOY_ENV=local`을 설정하고 로컬 DB 준비 후 `pnpm db:migrate`를 실행하세요. 스키마 적용 후 로그인 계정 30개를 준비하고, 다시 실행하면 빠진 계정만 채웁니다. 공용 dev는 `backend`와 `migrate`에 `JOBDAM_DEPLOY_ENV=dev`를 설정합니다.

정상 `010` 번호는 로컬·dev·운영 모두 SOLAPI로 무작위 인증번호를 발송합니다. 로컬에서 실제 문자를 받으려면 SOLAPI 키·시크릿·등록 발신번호를 설정하세요. 아래 `000` 번호는 로컬 BE에서는 바로 사용할 수 있고, 공용 dev에서는 각 요청에 유효한 `X-Dev-Api-Key`가 필요합니다. 키가 없는 배포 FE는 테스트 계정으로 가입 미리보기·로그인·세션 사용을 할 수 없습니다. 운영과 환경 미설정 상태에서도 테스트 번호를 거절합니다.

| 역할 | 로그인 번호 | 가입 화면 테스트 번호 |
|---|---|---|
| 시니어 | 000-0000-100X | 000-0000-110X |
| 기관 | 000-0000-200X | 000-0000-210X |
| 수요처 | 000-0000-300X | 000-0000-310X |

`AUTH_OTP_KEY`와 `AUTH_REPLAY_KEY`를 설정하고 `pnpm start:dev`로 BE를 시작하세요. 팀원별로 끝자리 X를 0~9 중 하나 골라 사용합니다. 로컬과 dev에서는 위 번호로 발송을 요청한 뒤 인증번호 `020718`을 입력하세요. 실제 문자 발송은 생략하고 만료·재전송 제한은 그대로 적용합니다.

가입 화면 테스트 번호를 확인하면 `REGISTRATION_REQUIRED`와 가입 증명을 받습니다. 정상 가입 본문·쿠키·멱등 키를 제출하면 HTTP 409와 `code: "DEV_SIGNUP_PREVIEW"`가 반환됩니다. FE는 이 코드를 받으면 입력 확인 안내를 표시합니다. 계정·프로필·동의·세션은 생성되지 않습니다.

Swagger UI의 **인증**에서 `POST /v1/auth/otp-challenges`를 실행한 뒤 응답의 `phoneVerificationId`를 `POST /v1/auth/otp-verifications`의 같은 필드에 복사하고 `code`에 문자열 `"020718"`을 입력하세요. 시니어 로그인은 `sessionId`만 반환하고, 기관·수요처 로그인은 `result: "SIGNED_IN"`도 반환합니다.

로컬 Swagger 또는 [공용 dev Swagger](https://jobdam-api-dev.duckdns.org/docs)에서 번호 확인·가입에 성공하면 응답 본문과 브라우저 쿠키에 토큰이 함께 설정됩니다. 공용 dev에서는 먼저 **Authorize → devApiKey**에 개발자 키를 입력하세요. 같은 Swagger 탭에서 `signupToken`을 받으면 역할별 가입 API를, `sessionId`를 받으면 `GET /v1/auth/session`을 바로 실행하세요. 가입이 완료되면 브라우저가 가입 쿠키를 지우고 로그인 쿠키를 저장합니다. 세션 확인은 `204`, 로그아웃 후 다시 확인하면 `401`입니다. 개발자 키 없이 내부 BE를 호출하는 배포 FE 서버는 응답 본문으로 쿠키를 설정합니다.

가입 요청은 `__Host-jobdam_signup` 쿠키에 번호 확인 응답의 `signupToken`을 담고 `Idempotency-Key` 헤더를 함께 보냅니다. 같은 가입 요청을 재시도할 때는 키와 본문을 그대로 사용하세요.

### 시니어 홈과 제안 응답 시연

로컬과 공용 dev에서는 마이그레이션을 실행할 때 아래 테스트 계정의 초기 프로필에 제안 샘플이 자동으로 연결됩니다. 로컬에서는 DB와 OTP 키를 설정한 뒤 PowerShell에서 실행하세요.

```powershell
$env:JOBDAM_DEPLOY_ENV = 'local'
pnpm db:migrate
pnpm start:dev
```

| 시니어 로그인 번호 | 첫 홈 상태 | 확인할 동작 |
| --- | --- | --- |
| `000-0000-1000` | `PROFILE` | 작성 중인 프로필 |
| `000-0000-1001` | `OFFERED` | 수락 후 `CONFIRMED`, 잔여 1자리 유지 |
| `000-0000-1002` | `OFFERED` | 거절 후 `PROFILE`, 잔여 1자리에서 2자리로 증가 |
| `000-0000-1003` | `PROFILE` | 기관 승인 대기 중이라 제안이 보이지 않음 |

Swagger에서 시니어로 로그인한 뒤 `GET /v1/seniors/me/summary`의 `offer.id`로 `GET /v1/seniors/me/offers/{offerId}`를 여세요. 응답의 `jobId`로 `GET /v1/jobs/{jobId}`의 `remaining`을 확인할 수 있습니다. `PUT /v1/seniors/me/offers/{offerId}/response`에 새 `Idempotency-Key`와 수락 또는 거절 예시를 보내고 홈과 잔여 정원을 다시 조회하세요. 같은 요청을 재시도할 때는 키와 본문을 그대로 사용합니다. 시드를 다시 실행해도 이미 처리한 제안은 보존됩니다.

### 시니어 일자리와 관심 시연

위 설정으로 `pnpm db:migrate`를 실행하면 팀원별 기관 슬롯 X에 `[예시 X] 복지관 안내`와 `[예시 X] 모집 종료 안내`가 생성됩니다. 같은 번호 슬롯의 시니어만 처음부터 안내 일자리에 관심이 있습니다. 시드를 재실행해도 직접 해제한 관심이나 바꾼 모집 상태를 복구하지 않습니다.

1. 비로그인으로 `GET /v1/jobs`에서 안내 일자리를 찾아 `items[].id`를 복사합니다. `GET /v1/jobs/{jobId}`에서 `remaining=1`, `pending=1`, `confirmed=3`, `interested=false`를 확인합니다. 종료 일자리는 기관 계정의 `GET /v1/org/jobs`에서 ID를 확인할 수 있고 공개 상세는 404입니다.
2. 위 OTP 절차로 `000-0000-1000`에 로그인합니다. 슬롯 0 안내 일자리는 `interested=true`이며 `GET /v1/jobs?interestOnly=true`에 나타납니다. 다른 브라우저 세션에서 `000-0000-1001`로 같은 일자리를 조회하면 `false`입니다.
3. 두 번째 계정으로 `/v1/seniors/me/interests/{jobId}`에 PUT을 두 번 보내면 두 요청 모두 200과 `interested=true`를 반환합니다. 이어서 DELETE를 두 번 보내면 두 요청 모두 본문 없는 204입니다. 첫 계정의 관심과 두 계정이 조회하는 정원은 유지됩니다.

### 실행 명령

기관 인력풀을 확인할 때는 로컬 DB를 설정한 뒤 PowerShell에서 다음 명령을 실행하세요.

```powershell
$env:JOBDAM_DEPLOY_ENV = 'local'
pnpm db:migrate
pnpm start:dev
```

기관 로그인 번호는 `000-0000-200X`입니다. 팀원별 슬롯마다 시연 시니어 4명이 생깁니다. 재실행하면 이미 생성한 시니어와 선발 상태는 그대로 유지됩니다.

1. Swagger에서 기관 계정으로 로그인하고 `GET /v1/org/me`로 클럽을 확인하세요.
2. `GET /v1/org/seniors`에 `q=한봄결`을 보내면 이름이, `q=방문객 안내`를 보내면 문가람의 경력이 일치합니다. 문가람의 유형은 `TYPE_2`, 서하늘은 미분류입니다.
3. 목록의 `seniorId`로 상세 `ADMIN` 탭을 조회하고 `PATCH /v1/org/seniors/{seniorId}/selection`에 `{"applicationStatus":"SELECTED"}`를 보내세요. 다른 슬롯으로 로그인해서 같은 ID로 조회하거나 수정하면 `404`입니다.
4. `GET /v1/org/dashboard`에서 같은 기관의 모집 중 일자리와 접수된 문의를 확인하세요. 문의를 열어 읽어도 상태가 `RECEIVED`라면 신규 건수는 유지됩니다.

```bash
# development
$ pnpm run start

# watch mode
$ pnpm run start:dev

# production mode
$ pnpm run start:prod
```

## Run tests

```bash
# unit tests
$ pnpm run test

# e2e tests
$ pnpm run test:e2e

# test coverage
$ pnpm run test:cov
```

## Deployment

When you're ready to deploy your NestJS application to production, there are some key steps you can take to ensure it runs as efficiently as possible. Check out the [deployment documentation](https://docs.nestjs.com/deployment) for more information.

If you are looking for a cloud-based platform to deploy your NestJS application, check out [Mau](https://mau.nestjs.com), our official platform for deploying NestJS applications on AWS. Mau makes deployment straightforward and fast, requiring just a few simple steps:

```bash
$ pnpm install -g @nestjs/mau
$ mau deploy
```

With Mau, you can deploy your application in just a few clicks, allowing you to focus on building features rather than managing infrastructure.

## Observability

In production applications, observability is essential for understanding how your system behaves, detecting issues early, and maintaining reliable performance.

[NestJS Observe](https://observe.nestjs.com) automatically instruments your NestJS application, giving you deep visibility into your system with minimal setup:

- **Distributed tracing:** Follow requests across services and understand how they flow through your system.
- **Waterfall analysis:** Visualize request execution and identify slow operations, bottlenecks, and unexpected delays.
- **Performance analysis:** Analyze application performance in real time and quickly pinpoint areas that need optimization.
- **Metrics:** Track key application and infrastructure metrics to understand system health and performance trends.
- **Logging:** Centralize and correlate logs with traces and other telemetry to make debugging easier.
- **Error tracking:** Detect errors quickly and investigate their root causes with the surrounding context.
- **SLA monitoring:** Track service-level objectives and identify when your application is approaching or exceeding defined thresholds.
- **Alarms and alerts:** Set up alerts for critical errors, performance degradation, SLA violations, and other anomalies so your team can react quickly.

This project is already instrumented. To connect it, run this and approve the code it prints at [observe.nestjs.com/link](https://observe.nestjs.com/link) - signing up for free if you have no account:

```bash
$ npx @nestjs/observe link
```

It writes the app key and secret into `.env` and makes every `nest start` script (`start`, `start:dev`, `start:debug`) load it. In production, set `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` in the environment instead.

Or do it by hand: create an application and an API key at [observe.nestjs.com](https://observe.nestjs.com), and set the pair as `OBSERVE_APP_KEY` and `OBSERVE_APP_SECRET` in the environment the app runs in.

The free plan needs no payment details and covers 300,000 events a month. You can also browse the [live demo](https://www.observe-demo.nestjs.com/dashboard) first - the whole dashboard over a busy service's data, with nothing to install.

## Resources

Check out a few resources that may come in handy when working with NestJS:

- Visit the [NestJS Documentation](https://docs.nestjs.com) to learn more about the framework.
- For questions and support, please visit our [Discord channel](https://discord.gg/G7Qnnhy).
- To dive deeper and get more hands-on experience, check out our official video [courses](https://courses.nestjs.com/).
- Deploy your application to AWS with the help of [NestJS Mau](https://mau.nestjs.com) in just a few clicks.
- Auto-instrument your application with [NestJS Observe](https://observe.nestjs.com). Distributed tracing, metrics, and logging made easy. Error tracking and performance monitoring for your NestJS applications.
- Visualize your application graph and interact with the NestJS application in real-time using [NestJS Devtools](https://devtools.nestjs.com).
- Need help with your project (part-time to full-time)? Check out our official [enterprise support](https://enterprise.nestjs.com).
- To stay in the loop and get updates, follow us on [X](https://x.com/nestframework) and [LinkedIn](https://linkedin.com/company/nestjs).
- Looking for a job, or have a job to offer? Check out our official [Jobs board](https://jobs.nestjs.com).

## Support

Nest is an MIT-licensed open source project. It can grow thanks to the sponsors and support by the amazing backers. If you'd like to join them, please [read more here](https://docs.nestjs.com/support).

## Stay in touch

- Author - [Kamil Myśliwiec](https://twitter.com/kammysliwiec)
- Website - [https://nestjs.com](https://nestjs.com/)
- Twitter - [@nestframework](https://twitter.com/nestframework)

## License

Nest is [MIT licensed](https://github.com/nestjs/nest/blob/master/LICENSE).
